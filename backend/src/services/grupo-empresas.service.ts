import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AppError } from "../lib/errors.js";
import { gravarEmpregador, travarEmpresa } from "../lib/afd-registro.js";
import { somenteDigitos, textoBruto } from "../lib/cadastro-texto.js";
import { cnpjTravado, empregadorMudou, fichaDaEmpresa, validarNovaEmpresa, type LinhaDaEmpresa, type NovaEmpresa } from "../lib/grupo-empresas.js";
import {
  SEDE_DNA, USA_ASAAS, acharOuCriarGrupo, empresaPorCnpj, gravarAssinaturasEmpresa, gravarEmpresaNaTriagem, localDaEmpresa, localizar, semAcento,
  type Ponto,
} from "../lib/empresa-interno.js";

type Localizar = typeof localizar;

const JA_EXISTE = "Este CNPJ já está cadastrado na DNA Work. Para ligar essa empresa ao seu acesso, fale com a DNA Work.";
const JA_NO_GRUPO = "Esta empresa já está no seu grupo. Use “Completar cadastro” ou “Editar” na lista de empresas.";
const DE_OUTRA_DO_GRUPO = "Este CNPJ já é de outra empresa do seu grupo.";

/**
 * Cadastro antigo de filial que aparece para o login da matriz: só ativo e sem acesso próprio (nenhum login em
 * usuario_empresa nem vínculo). Filial que já tem login é outra conta: juntar as duas é com a DNA Work, senão o login da
 * matriz passaria a ver colaboradores, faturas e ponto dela e poderia mudar o cadastro.
 */
const ANTIGA_SEM_ACESSO = `coalesce(e.status, 1) = 1
  and not exists (select 1 from dna_work.usuario_empresa u where u.empresa_u = e.id_empresa)
  and not exists (select 1 from dna_work.vinculo_empresa_usuario v where v.id_empresa = e.id_empresa)`;

type Antes = {
  ponto: number | null; cnpj: string | null; razao_social: string | null; nome_fantasia: string | null; cep: string | null; logradouro: string | null;
  numero: string | null; bairro: string | null; cidade: string | null; uf: string | null; ligada: boolean;
};

/**
 * Grupo de empresas no portal: as empresas ligadas ao login (empresa_u + dna_work.vinculo_empresa_usuario), os cadastros
 * antigos de filial (dna_work.empresa com matriz numa delas), que aparecem como empresa com cadastro incompleto, o cadastro
 * de uma empresa nova e o "completar cadastro". Toda empresa completa entra no mesmo grupo do interno (public.grupo) da
 * empresa ativa e fica ligada ao login, que passa a ver tudo dela junto com as outras.
 */
export class GrupoEmpresasService {
  constructor(private readonly db: Pool, private readonly googleKey: string, private readonly geocode: Localizar = localizar) {}

  async listar(ids: string[], ativa: string) {
    if (!ids.length) return [];
    const linhas = await this.db.query<LinhaDaEmpresa & { id_empresa: string; ponto: number | null; no_interno: boolean }>(`
      select e.id_empresa, e.razao_social, e.nome_fantasia, e.cnpj, e.email, e.telefone, e.responsavel, e.cep, e.logradouro, e.numero,
             e.complemento, e.bairro, e.cidade, e.uf, e.ponto,
             exists (select 1 from public.empresa p where p.id::text = e.id_empresa) as no_interno
      from dna_work.empresa e
      where e.id_empresa = any($1::varchar[])
         or (e.matriz = any($1::varchar[]) and e.id_empresa <> all($1::varchar[]) and ${ANTIGA_SEM_ACESSO})
    `, [ids]);
    return linhas.rows
      .map((linha) => {
        const ficha = fichaDaEmpresa(linha);
        const ligada = ids.includes(linha.id_empresa);
        return {
          id: linha.id_empresa,
          nome: ficha.dados.fantasia || ficha.dados.razao || "Empresa sem nome",
          cnpj: ficha.dados.cnpj,
          cidade: [ficha.dados.cidade, ficha.dados.uf].filter(Boolean).join("/"),
          pontoAtivo: Number(linha.ponto) === 1,
          ativa: linha.id_empresa === ativa,
          // Cadastro antigo (ainda não ligado ao login) ou com campo faltando: a tela oferece "Completar cadastro".
          incompleta: !ligada || ficha.faltando.length > 0,
          faltando: ficha.faltando,
          erros: ficha.erros,
          dados: ficha.dados,
        };
      })
      .sort((a, b) => Number(a.incompleta) - Number(b.incompleta) || a.nome.localeCompare(b.nome, "pt-BR"));
  }

  async cadastrar(usuarioId: string, empresaAtiva: string, ids: string[], body: unknown) {
    const dados = this.validar(body);
    const existente = await empresaPorCnpj(this.db, dados.cnpjDigitos);
    if (existente) throw await this.conflito(ids, existente.id, JA_NO_GRUPO);
    const ponto = await this.localizar(dados);
    const id = randomUUID();
    await this.transacao(dados.cnpjDigitos, async (client) => {
      const corrida = await empresaPorCnpj(client, dados.cnpjDigitos);
      if (corrida) throw await this.conflito(ids, corrida.id, JA_NO_GRUPO);
      await client.query(`
        insert into dna_work.empresa (
          id_empresa, razao_social, nome_fantasia, cnpj, email, telefone, cep,
          logradouro, numero, complemento, bairro, cidade, uf, status, responsavel,
          tipo_empresa, recrutamento, ponto, data_adicao,
          sede, usa_asaas, matriz, usa_agente, lat, lng, razao_sem_acento, fantasia_sem_acento
        ) values (
          $1,$2,$3,$4,$5,$6,$7,
          $8,$9,$10,$11,$12,$13,1,$14,
          1,1,0, now(),
          $15,$16,$1,1,$17,$18,$19,$20
        )
      `, [
        id, dados.razao, dados.fantasia, dados.cnpj, dados.email || null, dados.telefone || null, dados.cep,
        dados.logradouro, dados.numero || null, dados.complemento || null, dados.bairro, dados.cidade, dados.uf, dados.responsavel || null,
        SEDE_DNA, USA_ASAAS, ponto ? String(ponto.lat) : null, ponto ? String(ponto.lng) : null, semAcento(dados.razao), semAcento(dados.fantasia),
      ]);
      await this.ligar(client, usuarioId, empresaAtiva, id, dados, ponto);
    });
    return { id, nome: dados.fantasia, semLocal: !ponto };
  }

  /**
   * Completa o cadastro de uma empresa do login ou de um cadastro antigo de filial (matriz numa empresa do login): grava
   * os dados conferidos, manda para o interno no grupo da empresa ativa e liga ao login. Cobrança e matriz não mudam.
   */
  async completar(usuarioId: string, empresaAtiva: string, ids: string[], id: string, body: unknown) {
    // Do login, ou cadastro antigo de filial de uma empresa do login que ainda não tem acesso próprio (ANTIGA_SEM_ACESSO).
    const alvo = await this.db.query<{ id_empresa: string; matriz: string | null; sem_acesso: boolean }>(
      `select e.id_empresa, e.matriz, (${ANTIGA_SEM_ACESSO}) as sem_acesso from dna_work.empresa e where e.id_empresa = $1`, [id]);
    const linha = alvo.rows[0];
    if (!linha || (!ids.includes(linha.id_empresa) && !(ids.includes(linha.matriz ?? "") && linha.sem_acesso))) {
      throw new AppError(404, "EMPRESA_NAO_ENCONTRADA", "Empresa não encontrada no seu grupo.");
    }
    const dados = this.validar(body);
    const outra = await empresaPorCnpj(this.db, dados.cnpjDigitos);
    if (outra && outra.id !== id) throw await this.conflito(ids, outra.id, DE_OUTRA_DO_GRUPO);
    const ponto = await this.localizar(dados);
    await this.transacao(dados.cnpjDigitos, async (client) => {
      // Trava a linha e só depois lê (outra consulta): dois envios ao mesmo tempo esperam um pelo outro, e o segundo vê a
      // empresa já ligada (CNPJ fixo) e o que o primeiro gravou. Numa consulta só, o "já ligada" sairia da foto de antes.
      await client.query("select 1 from dna_work.empresa where id_empresa = $1 for update", [id]);
      const antes = (await client.query<Antes>(`
        select e.ponto, e.cnpj, e.razao_social, e.nome_fantasia, e.cep, e.logradouro, e.numero, e.bairro, e.cidade, e.uf,
               (exists (select 1 from dna_work.vinculo_empresa_usuario v where v.id_usuario = $2::varchar and v.id_empresa = e.id_empresa)
                or exists (select 1 from dna_work.usuario_empresa u where u.id_u = $2::varchar and u.empresa_u = e.id_empresa)) as ligada
        from dna_work.empresa e where e.id_empresa = $1
      `, [id, usuarioId])).rows[0];
      if (!antes) throw new AppError(404, "EMPRESA_NAO_ENCONTRADA", "Empresa não encontrada no seu grupo.");
      if (cnpjTravado({ cnpjAtual: antes.cnpj, cnpjNovo: dados.cnpjDigitos, ligada: antes.ligada || ids.includes(id) })) {
        throw new AppError(422, "CNPJ_FIXO", "O CNPJ desta empresa não muda por aqui. Se estiver errado, fale com a DNA Work.", { cnpj: "O CNPJ não muda por aqui." });
      }
      const corrida = await empresaPorCnpj(client, dados.cnpjDigitos);
      if (corrida && corrida.id !== id) throw await this.conflito(ids, corrida.id, DE_OUTRA_DO_GRUPO);
      // Endereço novo que o Google não achou: a localização antiga não vale mais (seria do endereço velho). Fica vazia.
      const enderecoMudou = somenteDigitos(antes.cep ?? "") !== somenteDigitos(dados.cep)
        || textoBruto(antes.logradouro) !== dados.logradouro || textoBruto(antes.numero) !== dados.numero;
      const manterLocal = !ponto && !enderecoMudou;
      await client.query(`
        update dna_work.empresa set
          razao_social = $2, nome_fantasia = $3, cnpj = $4, email = $5, telefone = $6, cep = $7, logradouro = $8, numero = $9,
          complemento = $10, bairro = $11, cidade = $12, uf = $13, responsavel = $14,
          lat = case when $19 then lat else $15 end, lng = case when $19 then lng else $16 end, razao_sem_acento = $17, fantasia_sem_acento = $18
        where id_empresa = $1
      `, [
        id, dados.razao, dados.fantasia, dados.cnpj, dados.email || null, dados.telefone || null, dados.cep, dados.logradouro,
        dados.numero || null, dados.complemento || null, dados.bairro, dados.cidade, dados.uf, dados.responsavel || null,
        ponto ? String(ponto.lat) : null, ponto ? String(ponto.lng) : null, semAcento(dados.razao), semAcento(dados.fantasia), manterLocal,
      ]);
      await this.ligar(client, usuarioId, empresaAtiva, id, dados, ponto);
      // Ponto ligado e razão social ou local mudou: o AFD ganha um registro tipo 2 novo (alteração do empregador,
      // Portaria 671). O que já foi gravado no AFD não se altera.
      const depois = { razao_social: dados.razao, nome_fantasia: dados.fantasia, logradouro: dados.logradouro, numero: dados.numero, bairro: dados.bairro, cidade: dados.cidade, uf: dados.uf };
      if (antes && Number(antes.ponto) === 1 && empregadorMudou(antes, depois)) {
        await travarEmpresa(client, id);
        await gravarEmpregador(client, id);
      }
    });
    return { id, nome: dados.fantasia, semLocal: !ponto };
  }

  private validar(body: unknown): NovaEmpresa {
    const { dados, erros } = validarNovaEmpresa(body);
    if (!dados) throw new AppError(422, "VALIDACAO", Object.values(erros)[0] ?? "Revise os campos destacados.", erros);
    return dados;
  }

  /** Fora da transação (chamada de rede). Sem localização a empresa entra mesmo assim, só sem a ficha da triagem. */
  private async localizar(dados: NovaEmpresa): Promise<Ponto | null> {
    const local = await this.geocode(this.googleKey, {
      logradouro: dados.logradouro, numero: dados.numero, bairro: dados.bairro, cidade: dados.cidade, uf: dados.uf, cep: dados.cep,
    });
    return local.ponto;
  }

  private async transacao(cnpjDigitos: string, fazer: (client: PoolClient) => Promise<void>) {
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      await client.query("select pg_advisory_xact_lock(hashtext($1))", [`cadastro-cnpj-${cnpjDigitos}`]);
      await fazer(client);
      await client.query("COMMIT");
    } catch (erro) {
      await client.query("ROLLBACK");
      throw erro;
    } finally {
      client.release();
    }
  }

  /** Interno (grupo da empresa ativa), assinaturas e vínculo com o login. Cada passo pula se já estiver feito. */
  private async ligar(client: PoolClient, usuarioId: string, empresaAtiva: string, id: string, dados: NovaEmpresa, ponto: Ponto | null) {
    const noInterno = await client.query("select 1 from public.empresa where id::text = $1", [id]);
    if (noInterno.rowCount) {
      await client.query(`
        update public.empresa set cnpj = $2, razao_social = $3, nome_fantasia = $4, email = $5, telefone = $6
        where id::text = $1
      `, [id, dados.cnpjDigitos, dados.razao, dados.fantasia, dados.email || null, dados.telefone || null]);
      // Endereço e localização só com o Google achando o endereço novo. Sem isso o interno fica com o endereço anterior
      // (e a localização dele, que combinam): a rotina do interno vê a ficha diferente e tenta localizar de novo.
      if (ponto) {
        await client.query(`
          update public.empresa set cep = $2, logradouro = $3, numero = $4, complemento = $5, latitude = $6, longitude = $7, local = $8
          where id::text = $1
        `, [
          id, dados.cep, dados.logradouro, dados.numero || null, dados.complemento || null, ponto.lat, ponto.lng,
          localDaEmpresa(dados.bairro, dados.cidade, dados.uf),
        ]);
      }
      // Vagas do interno que seguem o endereço da empresa (sem endereço próprio, mesma regra do interno em
      // lib/empresa-endereco.ts vagaSegueEmpresaSql): CEP e localização novos, para a triagem medir a distância certa.
      if (ponto) {
        await client.query(`
          update public.vaga v set cep = $2::text, latitude = $3, longitude = $4
          where v.empresa_id::text = $1
            and not exists (
              select 1 from dna_work.vaga dv_end
              join dna_work.vaga_endereco en_end on en_end.comparador = dv_end.comparador
              where dv_end.id_vaga = v.id::text
                and length(regexp_replace(coalesce(en_end.cep, ''), '\\D', '', 'g')) = 8
                and regexp_replace(coalesce(en_end.cep, ''), '\\D', '', 'g') <> regexp_replace(coalesce($2::text, ''), '\\D', '', 'g')
            )
        `, [id, dados.cep, ponto.lat, ponto.lng]);
      }
    } else if (ponto) {
      await gravarEmpresaNaTriagem(client, {
        id, grupoId: await this.grupoDa(client, empresaAtiva, dados), cnpjDigitos: dados.cnpjDigitos, razao: dados.razao, fantasia: dados.fantasia,
        email: dados.email || null, telefone: dados.telefone || null, cep: dados.cep, logradouro: dados.logradouro, numero: dados.numero || null,
        complemento: dados.complemento || null, bairro: dados.bairro, cidade: dados.cidade, uf: dados.uf, ponto,
      });
    }
    await gravarAssinaturasEmpresa(client, id);
    // Tipos explícitos: sem eles o Postgres deduz text no select e varchar na comparação e recusa ($1 inconsistente).
    await client.query(`
      insert into dna_work.vinculo_empresa_usuario (id_usuario, id_empresa)
      select $1::varchar, $2::varchar where not exists (
        select 1 from dna_work.vinculo_empresa_usuario where id_usuario = $1::varchar and id_empresa = $2::varchar
        union select 1 from dna_work.usuario_empresa where id_u = $1::varchar and empresa_u = $2::varchar
      )
    `, [usuarioId, id]);
  }

  /**
   * CNPJ já cadastrado. Se é de uma empresa que o login já vê (dele ou cadastro antigo da lista), diz isso; de fora do
   * grupo, a mensagem de sempre (falar com a DNA Work). Vai também no campo CNPJ, para a tela mostrar ao lado dele.
   */
  private async conflito(ids: string[], outraId: string, doGrupo: string) {
    const linha = (await this.db.query<{ matriz: string | null; sem_acesso: boolean }>(
      `select e.matriz, (${ANTIGA_SEM_ACESSO}) as sem_acesso from dna_work.empresa e where e.id_empresa = $1`, [outraId])).rows[0];
    const noGrupo = ids.includes(outraId) || Boolean(linha && ids.includes(linha.matriz ?? "") && linha.sem_acesso);
    const mensagem = noGrupo ? doGrupo : JA_EXISTE;
    return new AppError(409, "EMPRESA_EXISTENTE", mensagem, { cnpj: mensagem });
  }

  /** Mesmo grupo do interno da empresa ativa; se ela ainda não tem, acha ou cria pelo e-mail e telefone dela. */
  private async grupoDa(client: PoolClient, empresaAtiva: string, dados: NovaEmpresa) {
    const doGrupo = await client.query<{ grupo_id: string }>("select grupo_id::text as grupo_id from public.empresa where id::text = $1", [empresaAtiva]);
    if (doGrupo.rows[0]?.grupo_id) return doGrupo.rows[0].grupo_id;
    const ativa = await client.query<{ nome: string | null; email: string | null; telefone: string | null }>(
      "select coalesce(nome_fantasia, razao_social) as nome, email, telefone from dna_work.empresa where id_empresa = $1", [empresaAtiva]);
    const base = ativa.rows[0];
    return (await acharOuCriarGrupo(client, { nome: base?.nome ?? dados.fantasia, email: base?.email ?? dados.email, telefone: base?.telefone ?? dados.telefone })).id;
  }
}
