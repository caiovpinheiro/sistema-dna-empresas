import type { Pool, PoolClient } from "pg";
import { alfa, crc16Kermit, dataHoraAfd, num } from "./afd.js";
import { agoraOficial } from "./hora-legal.js";

/**
 * Gravação dos registros do AFD no momento do evento (Portaria MTP 671/2021, Anexo IX, item 6). O NSR é um só por
 * empresa e cresce de 1 em 1 em todos os tipos; por isso quem grava precisa estar dentro da trava da empresa
 * (travarEmpresa), a mesma que a batida usa.
 */
export async function travarEmpresa(client: PoolClient, idEmpresa: string) {
  await client.query("select pg_advisory_xact_lock(hashtext($1))", [`ponto-${idEmpresa}`]);
}

export async function proximoNsr(client: PoolClient, idEmpresa: string, dataIso: string) {
  const atualizado = await client.query<{ nsr: number }>(`
    update dna_work.ponto_nsr set nsr = coalesce(nsr, 0) + 1
    where id_empresa = $1
    returning nsr
  `, [idEmpresa]);
  if (atualizado.rows[0]) return atualizado.rows[0].nsr;
  // Sem contador, mas com registros antigos (o sistema anterior gravou sem contador): continua depois do maior NSR.
  const maior = (await client.query<{ nsr: number | null }>("select max(nsr) as nsr from dna_work.ponto_afd where id_empresa = $1", [idEmpresa])).rows[0]?.nsr ?? 0;
  const nsr = Number(maior) + 1;
  await client.query("insert into dna_work.ponto_nsr (id_empresa, nsr, data_inicial) values ($1, $2, $3)", [idEmpresa, nsr, dataIso]);
  return nsr;
}

/** Data de hoje em Brasília, "AAAA-MM-DD" (a coluna data de ponto_afd). */
function hojeSp(quando: Date) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(quando);
}

/**
 * Registro tipo 5: inclusão ("I"), alteração ("A") ou exclusão ("E") de empregado no REP. O responsável é o CPF do
 * responsável cadastrado na empresa (o login da empresa é único), como o sistema antigo já fazia.
 */
export async function gravarEmpregado(
  client: PoolClient,
  dados: { idEmpresa: string; idColaborador: string; operacao: "I" | "A" | "E"; cpf: string; nome: string },
  quando = agoraOficial(),
) {
  const responsavel = (await client.query<{ cpf: string | null }>(
    "select cpf_responsavel as cpf from dna_work.empresa where id_empresa = $1",
    [dados.idEmpresa],
  )).rows[0]?.cpf ?? "";
  const dia = hojeSp(quando);
  const nsr = await proximoNsr(client, dados.idEmpresa, dia);
  const campos = [
    num(nsr, 9),
    "5",
    dataHoraAfd(quando),
    dados.operacao,
    num(dados.cpf, 12),
    alfa(dados.nome.normalize("NFC"), 52),
    alfa("", 4),
    num(responsavel || "0", 11),
  ].join("");
  const crc = crc16Kermit(campos);
  await client.query(
    "insert into dna_work.ponto_afd (nsr, id_empresa, id_colaborador, tipo, data, linha, rash) values ($1,$2,$3,5,$4,$5,$6)",
    [nsr, dados.idEmpresa, dados.idColaborador, dia, campos + crc, crc],
  );
  return nsr;
}

/** Executa a gravação em cada empresa com o ponto ligado, cada uma na sua transação e na sua trava. */
export async function emCadaEmpresaComPonto(db: Pool, gravar: (client: PoolClient, idEmpresa: string) => Promise<void>) {
  const empresas = (await db.query<{ id_empresa: string }>("select id_empresa from dna_work.empresa where ponto::text = '1'")).rows;
  for (const { id_empresa: idEmpresa } of empresas) {
    const client = await db.connect();
    try {
      await client.query("begin");
      await travarEmpresa(client, idEmpresa);
      await gravar(client, idEmpresa);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  return empresas.length;
}

async function inserir(client: PoolClient, idEmpresa: string, tipo: number, quando: Date, campos: string, comCrc: boolean) {
  const crc = comCrc ? crc16Kermit(campos) : null;
  const linha = campos + (crc ?? "");
  await client.query(
    "insert into dna_work.ponto_afd (nsr, id_empresa, id_colaborador, tipo, data, linha, rash) values ($1,$2,null,$3,$4,$5,$6)",
    [Number(campos.slice(0, 9)), idEmpresa, tipo, hojeSp(quando), linha, crc],
  );
}

/**
 * Registro tipo 4: ajuste do relógio (Hora Legal). Antes e depois com segundos "00" (regra do leiaute); o ajuste é
 * automático, então o CPF do responsável vai zerado.
 */
export async function gravarAjusteRelogio(client: PoolClient, idEmpresa: string, antes: Date, depois: Date) {
  const nsr = await proximoNsr(client, idEmpresa, hojeSp(depois));
  await inserir(client, idEmpresa, 4, depois, [num(nsr, 9), "4", dataHoraAfd(antes), dataHoraAfd(depois), num("0", 11)].join(""), true);
}

/** Registro tipo 6, eventos sensíveis do REP-P: "07" serviço disponível, "08" serviço indisponível. Sem CRC. */
export async function gravarEvento(client: PoolClient, idEmpresa: string, codigo: "07" | "08", quando: Date) {
  const nsr = await proximoNsr(client, idEmpresa, hojeSp(quando));
  await inserir(client, idEmpresa, 6, quando, [num(nsr, 9), "6", dataHoraAfd(quando), codigo].join(""), false);
}

/**
 * Registro tipo 2: inclusão ou alteração da identificação do empregador (CNPJ, razão social, local de prestação do
 * serviço). Responsável: o CPF do responsável cadastrado na empresa, como no tipo 5.
 */
export async function gravarEmpregador(client: PoolClient, idEmpresa: string, quando = agoraOficial()) {
  const empresa = (await client.query<{ cnpj: string | null; razao_social: string | null; nome_fantasia: string | null; cpf_responsavel: string | null; logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null }>(
    "select cnpj, razao_social, nome_fantasia, cpf_responsavel, logradouro, numero, bairro, cidade, uf from dna_work.empresa where id_empresa = $1",
    [idEmpresa],
  )).rows[0];
  if (!empresa) return;
  const documento = (empresa.cnpj ?? "").replace(/\D/g, "");
  const local = [[empresa.logradouro, empresa.numero].filter(Boolean).join(" "), empresa.bairro, empresa.cidade, empresa.uf]
    .map((parte) => (parte ?? "").trim()).filter(Boolean).join(" ");
  const nsr = await proximoNsr(client, idEmpresa, hojeSp(quando));
  await inserir(client, idEmpresa, 2, quando, [
    num(nsr, 9), "2", dataHoraAfd(quando), num(empresa.cpf_responsavel || "0", 14),
    documento.length === 11 ? "2" : "1", alfa(documento, 14), alfa("", 14),
    alfa((empresa.razao_social || empresa.nome_fantasia || "").normalize("NFC"), 150), alfa(local.normalize("NFC"), 100),
  ].join(""), true);
}
