import { randomInt } from "node:crypto";
import { AppError } from "./errors.js";

type Consulta = { query: (texto: string, valores?: unknown[]) => Promise<{ rows: unknown[] }> };

const LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Mesmo formato do interno e do Notion: três letras, hífen e quatro dígitos (ex.: PCN-5306). */
export function sortearCodigoVaga(): string {
  const prefixo = Array.from({ length: 3 }, () => LETRAS[randomInt(LETRAS.length)]).join("");
  return `${prefixo}-${String(randomInt(10000)).padStart(4, "0")}`;
}

/**
 * Código livre para uma vaga nova. Confere a lista de códigos (dna_work.codigo_vaga) e as próprias vagas
 * (dna_work.vaga.codigo), porque há códigos antigos que só existem numa das duas.
 * Chamar dentro da transação que grava a vaga: o advisory lock segura o código até o COMMIT,
 * e quem grava deve inserir o código em dna_work.codigo_vaga na mesma transação.
 */
export async function novoCodigoVaga(db: Consulta, sortear: () => string = sortearCodigoVaga): Promise<string> {
  for (let tentativa = 0; tentativa < 20; tentativa += 1) {
    const codigo = sortear().trim().toUpperCase();
    await db.query("select pg_advisory_xact_lock(hashtext($1))", [`codigo-vaga-${codigo}`]);
    const { rows } = await db.query(
      `select 1 from dna_work.codigo_vaga where upper(btrim(codigo)) = upper(btrim($1))
       union all
       select 1 from dna_work.vaga where upper(btrim(codigo)) = upper(btrim($1))
       limit 1`,
      [codigo],
    );
    if (!rows.length) return codigo;
  }
  throw new AppError(503, "CODIGO_INDISPONIVEL", "Não foi possível gerar um código de vaga livre. Tente de novo.");
}
