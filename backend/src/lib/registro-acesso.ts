import { isIP } from "node:net";
import type { FastifyRequest } from "fastify";
import type { Pool } from "pg";

/**
 * Registro de acesso (Marco Civil da Internet, Lei 12.965/2014, art. 15): data e hora de uso a partir de um IP,
 * guardado por 6 meses e apagado depois (LGPD: não guardar além do necessário).
 * sistema "portal" = login da empresa; "ponto" = app do ponto (usuario = id_colaborador).
 */
export type Sistema = "portal" | "ponto";
export type Evento = "login" | "logout";

export const MESES_GUARDADOS = 6;

export async function criarTabelaAcesso(db: Pool): Promise<void> {
  await db.query(`
    create table if not exists dna_work.registro_acesso (
      id bigserial primary key,
      sistema varchar(10) not null,
      evento varchar(10) not null,
      id_usuario varchar(40) not null,
      id_empresa varchar(40),
      ip varchar(64) not null,
      navegador varchar(512),
      criado_em timestamptz not null default now()
    )
  `);
  await db.query("create index if not exists registro_acesso_criado_em on dna_work.registro_acesso (criado_em)");
  await db.query("create index if not exists registro_acesso_usuario on dna_work.registro_acesso (sistema, id_usuario)");
}

/** Apaga o que passou dos 6 meses. Devolve quantas linhas saíram. */
export async function limparAcessosAntigos(db: Pool): Promise<number> {
  const r = await db.query(
    `delete from dna_work.registro_acesso where criado_em < now() - make_interval(months => $1)`,
    [MESES_GUARDADOS],
  );
  return r.rowCount ?? 0;
}

/**
 * IP do pedido: o que o proxy informou, se for um IP de verdade; senão, o da conexão. Um X-Forwarded-For com texto
 * qualquer (acesso direto, sem proxy) não vira o IP gravado nem burla o limite de pedidos.
 */
export function ipDoPedido(request: FastifyRequest) {
  const informado = String(request.ip ?? "").trim();
  if (isIP(informado)) return informado;
  return String(request.socket?.remoteAddress ?? "").slice(0, 64) || "desconhecido";
}

/** Grava um acesso. Falha aqui não pode derrubar o login nem o sair: só vira aviso no log. */
export async function registrarAcesso(
  db: Pool,
  request: FastifyRequest,
  dados: { sistema: Sistema; evento: Evento; usuario: string; empresa?: string | null },
): Promise<void> {
  try {
    const navegador = String(request.headers["user-agent"] ?? "").slice(0, 512) || null;
    await db.query(
      `insert into dna_work.registro_acesso (sistema, evento, id_usuario, id_empresa, ip, navegador)
       values ($1, $2, $3, $4, $5, $6)`,
      [dados.sistema, dados.evento, dados.usuario, dados.empresa ?? null, ipDoPedido(request), navegador],
    );
  } catch (error) {
    request.log.warn({ message: (error as Error).message }, "registro de acesso não gravado");
  }
}

/**
 * Prova do aceite tácito dos Termos (cláusulas 12.3 e 13.2): para cada empresa, a primeira vez que ela usou o portal
 * com cada versão dos Termos em vigor (data, hora, IP, usuário). Uma linha por empresa e versão, guardada sem prazo
 * (defesa em processo, LGPD art. 7º, VI) — diferente do registro de acesso, que sai depois de 6 meses.
 */
export async function criarTabelaUsoDosTermos(db: Pool): Promise<void> {
  await db.query(`
    create table if not exists dna_work.termo_uso_empresa (
      id_empresa varchar(40) not null,
      versao varchar(20) not null,
      primeiro_acesso timestamptz not null default now(),
      id_usuario varchar(40) not null,
      ip varchar(64) not null,
      navegador varchar(512),
      primary key (id_empresa, versao)
    )
  `);
}

// Empresas já registradas na versão atual, para não ir ao banco a cada pedido.
const usoRegistrado = new Set<string>();

/** Registra o uso do portal pela empresa na versão dos Termos em vigor (só a primeira vez). Falha só vira aviso. */
export async function registrarUsoDosTermos(
  db: Pool,
  request: FastifyRequest,
  dados: { versao: string; usuario: string; empresa: string },
): Promise<void> {
  const chave = `${dados.empresa}|${dados.versao}`;
  if (usoRegistrado.has(chave)) return;
  try {
    const navegador = String(request.headers["user-agent"] ?? "").slice(0, 512) || null;
    await db.query(
      `insert into dna_work.termo_uso_empresa (id_empresa, versao, id_usuario, ip, navegador)
       values ($1, $2, $3, $4, $5) on conflict (id_empresa, versao) do nothing`,
      [dados.empresa, dados.versao, dados.usuario, ipDoPedido(request), navegador],
    );
    usoRegistrado.add(chave);
  } catch (error) {
    request.log.warn({ message: (error as Error).message }, "uso dos termos não gravado");
  }
}
