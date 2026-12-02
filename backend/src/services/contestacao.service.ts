import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { AppError } from "../lib/errors.js";

/**
 * Contestação do valor de uma fatura (cobrança do Asaas): a empresa aponta as linhas do relatório que não concordam
 * e explica o motivo; a DNA Work responde pelo interno (em análise, aceita ou recusada). A tabela é a mesma nos dois
 * sistemas (dna_work.fatura_contestacao).
 */
export type SituacaoContestacao = "aberta" | "em_analise" | "aceita" | "recusada";
export const SITUACOES_ABERTAS: SituacaoContestacao[] = ["aberta", "em_analise"];

export async function criarTabelaContestacao(db: Pool) {
  await db.query(`
    create table if not exists dna_work.fatura_contestacao (
      id uuid primary key,
      id_cobranca uuid not null,
      id_empresa varchar(40) not null,
      id_usuario varchar(40),
      itens jsonb not null default '[]'::jsonb,
      motivo text not null,
      valor_esperado numeric(12,2),
      situacao varchar(20) not null default 'aberta',
      resposta text,
      respondido_por varchar(255),
      criado_em timestamptz not null default now(),
      atualizado_em timestamptz not null default now(),
      respondido_em timestamptz
    )
  `);
  // Valor que a DNA Work aceitou no fim (o boleto passa a ter esse valor).
  await db.query("alter table dna_work.fatura_contestacao add column if not exists valor_aceito numeric(12,2)");
  await db.query("create index if not exists fatura_contestacao_cobranca on dna_work.fatura_contestacao (id_cobranca)");
  await db.query("create index if not exists fatura_contestacao_empresa on dna_work.fatura_contestacao (id_empresa, criado_em desc)");
}

type ItemRelatorio = { nome?: string | null; cargo?: string | null; modalidade?: string | null; inicio?: string | null; valor?: number | string | null; unidade?: string | null };
/**
 * Linha contestada: `indice` é a posição no relatório da cobrança, `valorSugerido` o valor que a empresa acha certo
 * (opcional) e `valorAceito` o valor que a DNA Work aceitou ao responder (pode ser diferente do sugerido).
 */
type LinhaContestada = { indice?: number; nome: string; cargo: string; modalidade: string; valor: number; comentario: string; valorSugerido?: number | null; valorAceito?: number | null };

const texto = (valor: unknown, tamanho: number) => String(valor ?? "").replace(/\s+/g, " ").trim().slice(0, tamanho);

export class ContestacaoService {
  constructor(private readonly db: Pool) {}

  private async cobranca(empresaId: string, idCobranca: string) {
    if (!/^[0-9a-f-]{36}$/i.test(idCobranca)) throw new AppError(404, "FATURA_NAO_ENCONTRADA", "Fatura não encontrada.");
    type Alvo = { id: string; descricao: string | null; valor: string; vencimento: string | null; situacao: string; itens: ItemRelatorio[] | null; conferencia: boolean };
    const linha = (await this.db.query<Alvo>(`
      select id::text, descricao, valor::text, vencimento::text, situacao, itens, false as conferencia
      from dna_work.cobranca_asaas where id::text = $1 and id_empresa = $2
    `, [idCobranca, empresaId])).rows[0] ?? await this.conferencia(empresaId, idCobranca);
    if (!linha) throw new AppError(404, "FATURA_NAO_ENCONTRADA", "Fatura não encontrada.");
    return linha;
  }

  /** Relatório em conferência (enviado antes do boleto): a empresa também pode contestar. */
  private async conferencia(empresaId: string, id: string) {
    const existe = (await this.db.query<{ ok: string | null }>("select to_regclass('dna_work.faturamento_conferencia')::text as ok")).rows[0]?.ok;
    if (!existe) return undefined;
    return (await this.db.query<{ id: string; descricao: string | null; valor: string; vencimento: string | null; situacao: string; itens: ItemRelatorio[] | null; conferencia: boolean }>(`
      select id::text, 'Faturamento ' || mes || '/' || ano as descricao, valor::text, null::text as vencimento,
             case when situacao = 'aguardando' then 'aberta' else 'cancelada' end as situacao, itens, true as conferencia
      from dna_work.faturamento_conferencia where id::text = $1 and id_empresa = $2
    `, [id, empresaId])).rows[0];
  }

  private formatar(linha: Record<string, unknown>) {
    return {
      id: linha.id,
      idCobranca: linha.id_cobranca,
      fatura: linha.descricao ?? null,
      valorFatura: linha.valor_fatura == null ? null : Number(linha.valor_fatura),
      itens: (linha.itens as LinhaContestada[] | null) ?? [],
      motivo: linha.motivo,
      valorEsperado: linha.valor_esperado == null ? null : Number(linha.valor_esperado),
      valorAceito: linha.valor_aceito == null ? null : Number(linha.valor_aceito),
      situacao: linha.situacao as SituacaoContestacao,
      resposta: linha.resposta ?? null,
      criadoEm: linha.criado_em,
      respondidoEm: linha.respondido_em ?? null,
    };
  }

  private async listar(empresaId: string, idCobranca?: string) {
    const conferencia = Boolean((await this.db.query<{ ok: string | null }>("select to_regclass('dna_work.faturamento_conferencia')::text as ok")).rows[0]?.ok);
    const rows = (await this.db.query(`
      select fc.id::text, fc.id_cobranca::text, fc.itens, fc.motivo, fc.valor_esperado::text, fc.valor_aceito::text, fc.situacao, fc.resposta,
             fc.criado_em::text, fc.respondido_em::text,
             ${conferencia ? "coalesce(c.descricao, 'Faturamento ' || cf.mes || '/' || cf.ano)" : "c.descricao"} as descricao,
             ${conferencia ? "coalesce(c.valor, cf.valor)" : "c.valor"}::text as valor_fatura
      from dna_work.fatura_contestacao fc
      left join dna_work.cobranca_asaas c on c.id = fc.id_cobranca
      ${conferencia ? "left join dna_work.faturamento_conferencia cf on cf.id = fc.id_cobranca" : ""}
      where fc.id_empresa = $1 ${idCobranca ? "and fc.id_cobranca::text = $2" : ""}
      order by fc.criado_em desc
    `, idCobranca ? [empresaId, idCobranca] : [empresaId])).rows;
    return rows.map((linha) => this.formatar(linha));
  }

  /** Contestações de uma fatura e as linhas do relatório que podem ser apontadas. */
  async daFatura(empresaId: string, idCobranca: string) {
    const cobranca = await this.cobranca(empresaId, idCobranca);
    const contestacoes = await this.listar(empresaId, idCobranca);
    const aberta = contestacoes.find((item) => SITUACOES_ABERTAS.includes(item.situacao));
    return {
      podeContestar: cobranca.situacao !== "cancelada" && !aberta,
      // Relatório em conferência (ainda sem boleto): sem contestação esperando resposta, a empresa pode aprovar e gerar o boleto.
      emConferencia: cobranca.conferencia,
      podeAprovar: cobranca.conferencia && cobranca.situacao === "aberta" && !aberta,
      valorFatura: Number(cobranca.valor),
      linhas: (cobranca.itens ?? []).map((item, indice) => ({
        indice, nome: item.nome ?? "", cargo: item.cargo ?? "", modalidade: item.modalidade ?? "", valor: Number(item.valor ?? 0),
      })),
      contestacoes,
    };
  }

  /** Todas as contestações da empresa (para acompanhar). */
  doEmpresa(empresaId: string) {
    return this.listar(empresaId);
  }

  async criar(empresaId: string, usuarioId: string, idCobranca: string, body: { motivo?: string; valorEsperado?: number | null; linhas?: Array<{ indice: number; comentario?: string; valorSugerido?: number | null }> }) {
    const cobranca = await this.cobranca(empresaId, idCobranca);
    if (cobranca.situacao === "cancelada") throw new AppError(409, "FATURA_CANCELADA", "Esta fatura foi cancelada e não pode ser contestada.");
    const motivo = texto(body.motivo, 2000);
    const campos: Record<string, string> = {};
    const itens = cobranca.itens ?? [];
    const linhas: LinhaContestada[] = [];
    for (const linha of body.linhas ?? []) {
      const item = itens[linha.indice];
      if (!item || linhas.some((atual) => atual.indice === linha.indice)) continue;
      const sugerido = linha.valorSugerido == null ? null : Math.round(Number(linha.valorSugerido) * 100) / 100;
      if (sugerido !== null && (!Number.isFinite(sugerido) || sugerido < 0 || sugerido > 1_000_000)) {
        campos.linhas = `Valor inválido na linha de ${item.nome ?? "colaborador"}.`;
        continue;
      }
      linhas.push({
        indice: linha.indice, nome: item.nome ?? "", cargo: item.cargo ?? "", modalidade: item.modalidade ?? "",
        valor: Number(item.valor ?? 0), comentario: texto(linha.comentario, 500), valorSugerido: sugerido,
      });
    }
    // O motivo geral só é obrigatório quando as linhas não explicam a contestação sozinhas: sem motivo, toda linha
    // marcada precisa dizer o que está errado (para a empresa não escrever a mesma coisa duas vezes).
    if (!motivo) {
      if (!linhas.length) campos.motivo = "Marque as linhas que você contesta ou explique o motivo da contestação.";
      else if (linhas.some((linha) => linha.comentario.length < 3 && linha.valorSugerido == null)) campos.linhas ??= "Diga o que está errado em cada linha marcada (ou o valor certo), ou explique no motivo.";
    } else if (motivo.length < 10 && !linhas.some((linha) => linha.comentario.length >= 3 || linha.valorSugerido != null)) {
      campos.motivo = "Explique um pouco mais o motivo da contestação (pelo menos 10 caracteres).";
    }
    // Sem um total informado, o total esperado sai das linhas com valor sugerido (o resto da fatura fica como está).
    const comSugestao = linhas.filter((linha) => linha.valorSugerido != null);
    const valorEsperado = body.valorEsperado != null ? Number(body.valorEsperado)
      : comSugestao.length ? Math.round((Number(cobranca.valor) - comSugestao.reduce((soma, linha) => soma + linha.valor - (linha.valorSugerido ?? 0), 0)) * 100) / 100 : null;
    if (valorEsperado !== null && (!Number.isFinite(valorEsperado) || valorEsperado < 0)) campos.valorEsperado = "Informe um valor válido.";
    const primeiro = Object.values(campos)[0];
    if (primeiro) throw new AppError(422, "VALIDACAO", primeiro, campos);
    const client = await this.db.connect();
    try {
      await client.query("begin");
      // Uma contestação por vez em cada fatura (dois cliques não abrem duas).
      await client.query("select pg_advisory_xact_lock(hashtext($1))", [`contestacao-${idCobranca}`]);
      const aberta = await client.query("select 1 from dna_work.fatura_contestacao where id_cobranca::text = $1 and situacao = any($2)", [idCobranca, SITUACOES_ABERTAS]);
      if (aberta.rowCount) throw new AppError(409, "CONTESTACAO_ABERTA", "Esta fatura já tem uma contestação em andamento.");
      const id = randomUUID();
      await client.query(`
        insert into dna_work.fatura_contestacao (id, id_cobranca, id_empresa, id_usuario, itens, motivo, valor_esperado)
        values ($1,$2,$3,$4,$5::jsonb,$6,$7)
      `, [id, idCobranca, empresaId, usuarioId, JSON.stringify(linhas), motivo, valorEsperado]);
      await client.query("commit");
      return { id };
    } catch (erro) {
      await client.query("rollback");
      throw erro;
    } finally {
      client.release();
    }
  }
}
