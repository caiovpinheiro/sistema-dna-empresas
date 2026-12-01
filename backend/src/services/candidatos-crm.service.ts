import { randomUUID, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import { cpfValido, dataIsoValida } from "../lib/validacao.js";

/**
 * Candidatos que o CRM (pelo n8n) manda para a empresa quando agenda uma entrevista. Cada pedido grava ou atualiza um
 * candidato por `id_externo` (o id do atendimento no CRM): mandar de novo com a mesma chave remarca, cancela ou muda a
 * situação, sem duplicar. A empresa vê esses candidatos junto com os encaminhamentos do interno.
 */
export async function criarTabelaCandidatosCrm(db: Pool) {
  await db.query(`
    create table if not exists dna_work.encaminhamento_crm (
      id uuid primary key,
      id_externo varchar(120) not null unique,
      id_empresa varchar(40) not null,
      id_vaga varchar(40),
      cargo varchar(255),
      nome varchar(255) not null,
      cpf varchar(11),
      email varchar(255),
      celular varchar(30),
      data_nascimento date,
      cidade varchar(120),
      uf varchar(2),
      resumo text,
      experiencias jsonb not null default '[]'::jsonb,
      formacao jsonb not null default '[]'::jsonb,
      habilidades jsonb not null default '[]'::jsonb,
      curriculo_url text,
      data_entrevista date,
      hora varchar(5),
      local text,
      link text,
      observacoes text,
      situacao varchar(20) not null default 'Agendada',
      recebido_em timestamptz not null default now(),
      atualizado_em timestamptz not null default now()
    )
  `);
  await db.query("create index if not exists encaminhamento_crm__empresa on dna_work.encaminhamento_crm (id_empresa, data_entrevista desc)");
}

/** Token do n8n: no cabeçalho `x-api-key` ou `Authorization: Bearer …`. Comparação em tempo constante. */
export function tokenDoN8n(headers: Record<string, string | string[] | undefined>, esperado: string): boolean {
  if (!esperado) return false;
  const primeiro = (valor: string | string[] | undefined) => (Array.isArray(valor) ? valor[0] : valor) ?? "";
  const bearer = primeiro(headers.authorization).replace(/^Bearer\s+/i, "");
  const recebido = primeiro(headers["x-api-key"]) || bearer;
  const a = Buffer.from(recebido);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

const SITUACOES = {
  agendada: "Agendada",
  remarcada: "Remarcada",
  cancelada: "Cancelada",
  compareceu: "Compareceu",
  faltou: "Faltou",
  aprovado: "Aprovado",
  reprovado: "Reprovado",
} as const;

const texto = (max: number) => z.string().trim().max(max).optional().nullable().transform((valor) => valor || null);
const lista = <T extends z.ZodTypeAny>(item: T) => z.union([z.array(item).max(50), z.string().trim().max(20000)]).optional().nullable();

/** "2026-12-05", "05/12/2026" ou "2026-12-05T14:30:00…" viram "2026-12-05". */
function dataIso(valor: string): string | undefined {
  const br = valor.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return dataIsoValida(`${br[3]}-${br[2]}-${br[1]}`);
  return dataIsoValida(valor.slice(0, 10));
}

const data = z.string().trim().max(40).optional().nullable().superRefine((valor, ctx) => {
  if (valor && !dataIso(valor)) ctx.addIssue({ code: "custom", message: "Use AAAA-MM-DD ou DD/MM/AAAA." });
}).transform((valor) => (valor ? dataIso(valor)! : null));

const experiencia = z.object({
  empresa: texto(255),
  cargo: texto(255),
  inicio: texto(40),
  fim: texto(40),
  atual: z.boolean().optional().nullable(),
  descricao: texto(4000),
});

const formacao = z.object({
  instituicao: texto(255),
  curso: texto(255),
  nivel: texto(120),
  situacao: texto(120),
  conclusao: texto(40),
});

export const candidatoCrmSchema = z.object({
  id_externo: z.union([z.string(), z.number()]).transform((valor) => String(valor).trim()).pipe(z.string().min(1).max(120)),
  empresa: z.object({
    id: texto(40),
    cnpj: texto(20),
  }).refine((empresa) => empresa.id || empresa.cnpj, { message: "Informe empresa.id ou empresa.cnpj." }),
  vaga: z.object({
    id: texto(40),
    codigo: texto(60),
    cargo: texto(255),
  }).optional().nullable(),
  candidato: z.object({
    nome: z.string().trim().min(2).max(255),
    cpf: z.string().trim().max(20).optional().nullable()
      .transform((valor) => valor?.replace(/\D/g, "") || null)
      .refine((valor) => !valor || cpfValido(valor), { message: "CPF inválido." }),
    email: z.string().trim().max(255).email().optional().nullable().or(z.literal("")).transform((valor) => valor || null),
    celular: texto(30),
    data_nascimento: data,
    cidade: texto(120),
    uf: z.string().trim().max(2).optional().nullable().transform((valor) => valor?.toUpperCase() || null),
    resumo: texto(10000),
    curriculo_url: z.string().trim().max(2000).url().refine((url) => /^https?:\/\//i.test(url), { message: "Use http(s)." })
      .optional().nullable().or(z.literal("")).transform((valor) => valor || null),
    experiencias: lista(experiencia),
    formacao: lista(formacao),
    habilidades: lista(z.string().trim().max(120)),
  }),
  entrevista: z.object({
    data,
    hora: z.string().trim().optional().nullable()
      .refine((valor) => !valor || /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(valor), { message: "Use HH:MM." })
      .transform((valor) => valor?.slice(0, 5) || null),
    local: texto(1000),
    link: texto(2000),
    observacoes: texto(4000),
  }).optional().nullable(),
  situacao: z.string().trim().toLowerCase().optional().nullable()
    .refine((valor) => !valor || valor in SITUACOES, { message: `Use: ${Object.keys(SITUACOES).join(", ")}.` })
    .transform((valor) => SITUACOES[(valor || "agendada") as keyof typeof SITUACOES]),
});

export type CandidatoCrm = z.infer<typeof candidatoCrmSchema>;

type LinhaCrm = {
  id: string; nome: string; cargo: string | null; vaga_cargo: string | null; cpf: string | null; email: string | null; celular: string | null;
  data_nascimento: string | null; cidade: string | null; uf: string | null; resumo: string | null;
  experiencias: unknown; formacao: unknown; habilidades: unknown; curriculo_url: string | null;
  data_entrevista: string | null; hora: string | null; local: string | null; link: string | null; observacoes: string | null;
  situacao: string; recebido_em: string; atualizado_em: string;
};

export const PREFIXO_CRM = "crm-";

export class CandidatosCrmService {
  constructor(private readonly db: Pool) {}

  /** Lê o corpo do n8n e devolve os erros por campo (caminho do JSON → mensagem), para o fluxo mostrar o que corrigir. */
  ler(body: unknown): CandidatoCrm {
    const parsed = candidatoCrmSchema.safeParse(body);
    if (parsed.success) return parsed.data;
    const campos = Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join(".") || "corpo", issue.message]));
    throw new AppError(422, "VALIDACAO", "Dados inválidos.", campos);
  }

  async receber(dados: CandidatoCrm) {
    const empresa = await this.empresa(dados.empresa);
    const vaga = dados.vaga ? await this.vaga(empresa, dados.vaga) : null;
    const c = dados.candidato;
    const e = dados.entrevista;
    const json = (valor: unknown) => JSON.stringify(valor ?? []);
    const linha = await this.db.query<{ id: string; novo: boolean }>(`
      insert into dna_work.encaminhamento_crm as t (
        id, id_externo, id_empresa, id_vaga, cargo, nome, cpf, email, celular, data_nascimento, cidade, uf, resumo,
        experiencias, formacao, habilidades, curriculo_url, data_entrevista, hora, local, link, observacoes, situacao
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16::jsonb,$17,$18,$19,$20,$21,$22,$23)
      on conflict (id_externo) do update set
        id_empresa = excluded.id_empresa, id_vaga = excluded.id_vaga, cargo = excluded.cargo, nome = excluded.nome,
        cpf = excluded.cpf, email = excluded.email, celular = excluded.celular, data_nascimento = excluded.data_nascimento,
        cidade = excluded.cidade, uf = excluded.uf, resumo = excluded.resumo, experiencias = excluded.experiencias,
        formacao = excluded.formacao, habilidades = excluded.habilidades, curriculo_url = excluded.curriculo_url,
        data_entrevista = excluded.data_entrevista, hora = excluded.hora, local = excluded.local, link = excluded.link,
        observacoes = excluded.observacoes, situacao = excluded.situacao, atualizado_em = now()
      returning t.id, (xmax = 0) as novo
    `, [
      randomUUID(), dados.id_externo, empresa, vaga?.id ?? null, dados.vaga?.cargo ?? vaga?.cargo ?? null,
      c.nome, c.cpf, c.email, c.celular, c.data_nascimento, c.cidade, c.uf, c.resumo,
      json(c.experiencias), json(c.formacao), json(c.habilidades), c.curriculo_url,
      e?.data ?? null, e?.hora ?? null, e?.local ?? null, e?.link ?? null, e?.observacoes ?? null, dados.situacao,
    ]);
    const { id, novo } = linha.rows[0];
    return { id: `${PREFIXO_CRM}${id}`, id_externo: dados.id_externo, id_empresa: empresa, id_vaga: vaga?.id ?? null, situacao: dados.situacao, novo, caminho: `/relatorios/encaminhamentos/${PREFIXO_CRM}${id}` };
  }

  private async empresa(empresa: CandidatoCrm["empresa"]): Promise<string> {
    if (empresa.id) {
      const achou = await this.db.query<{ id: string }>("select id_empresa as id from dna_work.empresa where id_empresa = $1", [empresa.id]);
      if (achou.rows[0]) return achou.rows[0].id;
      throw new AppError(404, "EMPRESA_NAO_ENCONTRADA", "Empresa não encontrada.", { "empresa.id": "Não existe empresa com este id." });
    }
    const cnpj = (empresa.cnpj ?? "").replace(/\D/g, "");
    const achou = await this.db.query<{ id: string }>(
      "select id_empresa as id from dna_work.empresa where regexp_replace(coalesce(cnpj, ''), '\\D', '', 'g') = $1 limit 2",
      [cnpj],
    );
    if (achou.rowCount === 1) return achou.rows[0].id;
    if (!achou.rowCount) throw new AppError(404, "EMPRESA_NAO_ENCONTRADA", "Empresa não encontrada.", { "empresa.cnpj": "Nenhuma empresa com este CNPJ." });
    throw new AppError(409, "EMPRESA_AMBIGUA", "Mais de uma empresa com este CNPJ.", { "empresa.cnpj": "Mais de uma empresa com este CNPJ: mande empresa.id." });
  }

  /** Vaga pelo id ou pelo código, sempre desta empresa. Só com o cargo, fica sem vaga ligada. */
  private async vaga(empresaId: string, vaga: NonNullable<CandidatoCrm["vaga"]>) {
    if (!vaga.id && !vaga.codigo) return null;
    const achou = await this.db.query<{ id: string; cargo: string | null }>(`
      select id_vaga as id, cargo from dna_work.vaga
      where id_empresa = $1 and (id_vaga = $2 or ($3 <> '' and (codigo::text = $3 or comparador = $3)))
      order by (id_vaga = $2) desc, dataabertura desc nulls last
      limit 1
    `, [empresaId, vaga.id ?? "", vaga.codigo ?? ""]);
    if (achou.rows[0]) return achou.rows[0];
    throw new AppError(404, "VAGA_NAO_ENCONTRADA", "Vaga não encontrada nesta empresa.", { [vaga.id ? "vaga.id" : "vaga.codigo"]: "Esta vaga não é da empresa informada." });
  }

  /** Linhas para a lista "Candidatos encaminhados" (mesmas colunas dos encaminhamentos do interno). */
  async daEmpresa(empresaId: string) {
    const rows = await this.db.query<{ id: string; nome: string; cargo: string | null; data: string; data_entrevista: string | null; hora: string | null; situacao: string }>(`
      select '${PREFIXO_CRM}' || t.id as id, t.nome, coalesce(v.cargo, t.cargo) as cargo,
             to_char(t.recebido_em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as data,
             to_char(t.data_entrevista, 'YYYY-MM-DD') as data_entrevista, t.hora, t.situacao
      from dna_work.encaminhamento_crm t
      left join dna_work.vaga v on v.id_vaga = t.id_vaga
      where t.id_empresa = $1
      order by t.data_entrevista desc nulls last, t.recebido_em desc
      limit 200
    `, [empresaId]);
    return rows.rows;
  }

  async ficha(empresaId: string, id: string) {
    const uuid = id.slice(PREFIXO_CRM.length);
    if (!/^[0-9a-f-]{36}$/i.test(uuid)) return null;
    const rows = await this.db.query<LinhaCrm>(`
      select t.id, t.nome, t.cargo, v.cargo as vaga_cargo, t.cpf, t.email, t.celular, to_char(t.data_nascimento, 'YYYY-MM-DD') as data_nascimento,
             t.cidade, t.uf, t.resumo, t.experiencias, t.formacao, t.habilidades, t.curriculo_url,
             to_char(t.data_entrevista, 'YYYY-MM-DD') as data_entrevista, t.hora, t.local, t.link, t.observacoes, t.situacao,
             to_char(t.recebido_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI') as recebido_em,
             to_char(t.atualizado_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI') as atualizado_em
      from dna_work.encaminhamento_crm t
      left join dna_work.vaga v on v.id_vaga = t.id_vaga
      where t.id = $1::uuid and t.id_empresa = $2
    `, [uuid, empresaId]);
    const l = rows.rows[0];
    if (!l) return null;
    const cargo = l.vaga_cargo || l.cargo;
    const cidade = [l.cidade, l.uf].filter(Boolean).join(" / ");
    return {
      titulo: l.nome,
      subtitulo: cargo ?? "",
      campos: ([
        ["Candidato", l.nome], ["Vaga", cargo], ["Situação", l.situacao],
        ["Entrevista", l.data_entrevista], ["Hora", l.hora], ["Local", l.local], ["Link da entrevista", l.link],
        ["CPF", formatarCpf(l.cpf)], ["Idade", idade(l.data_nascimento)], ["E-mail", l.email], ["Celular", l.celular], ["Cidade", cidade],
        ["Currículo", l.curriculo_url], ["Habilidades", Array.isArray(l.habilidades) ? l.habilidades.map(String).filter(Boolean).join(", ") : l.habilidades],
        ["Resumo do currículo", l.resumo], ["Experiências", textoDaLista(l.experiencias, textoExperiencia)],
        ["Formação", textoDaLista(l.formacao, textoFormacao)], ["Observações", l.observacoes],
        ["Recebido do CRM", l.recebido_em],
        ...(l.atualizado_em !== l.recebido_em ? [["Atualizado", l.atualizado_em]] : []),
      ] as Array<[string, unknown]>).map(([rotulo, valor]) => ({
        rotulo,
        valor: valor === null || valor === undefined || String(valor).trim() === "" ? "—" : String(valor),
      })),
    };
  }
}

function formatarCpf(cpf: string | null) {
  return cpf && cpf.length === 11 ? cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : cpf;
}

function idade(nascimento: string | null) {
  if (!nascimento) return null;
  const [ano, mes, dia] = nascimento.split("-").map(Number);
  const hoje = new Date();
  let anos = hoje.getFullYear() - ano;
  if (hoje.getMonth() + 1 < mes || (hoje.getMonth() + 1 === mes && hoje.getDate() < dia)) anos -= 1;
  return anos >= 0 && anos < 130 ? `${anos} anos` : null;
}

/** Lista gravada como array (um item por linha) ou como texto livre (vai como veio). */
function textoDaLista(valor: unknown, formatar: (item: Record<string, unknown>) => string): string {
  if (typeof valor === "string") return valor;
  if (!Array.isArray(valor)) return "";
  return valor.map((item) => formatar(item as Record<string, unknown>)).filter(Boolean).join("\n\n");
}

const s = (valor: unknown) => (valor === null || valor === undefined ? "" : String(valor).trim());

function periodo(inicio: unknown, fim: unknown, atual?: unknown) {
  const de = s(inicio);
  const ate = atual ? "atual" : s(fim);
  return de || ate ? `${de || "?"} – ${ate || "?"}` : "";
}

function textoExperiencia(item: Record<string, unknown>) {
  const titulo = [s(item.cargo), s(item.empresa)].filter(Boolean).join(" · ");
  const quando = periodo(item.inicio, item.fim, item.atual);
  return [[titulo, quando && `(${quando})`].filter(Boolean).join(" "), s(item.descricao)].filter(Boolean).join("\n");
}

function textoFormacao(item: Record<string, unknown>) {
  const titulo = [s(item.curso), s(item.nivel) && `(${s(item.nivel)})`].filter(Boolean).join(" ");
  return [[titulo, s(item.instituicao)].filter(Boolean).join(" · "), [s(item.situacao), s(item.conclusao)].filter(Boolean).join(", ")].filter(Boolean).join("\n");
}
