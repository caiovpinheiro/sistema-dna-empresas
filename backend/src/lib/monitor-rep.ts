import type { Pool } from "pg";
import { emCadaEmpresaComPonto, gravarAjusteRelogio, gravarEvento } from "./afd-registro.js";
import { agoraOficial, sincronizar } from "./hora-legal.js";

/**
 * Vigia do REP-P (Portaria MTP 671/2021, Anexo IX):
 * - Hora Legal: confere o relógio com o NTP.br ao subir e a cada 10 minutos; ajuste vira AFD tipo 4 em cada empresa.
 * - Disponibilidade: grava um sinal de vida por minuto. Ao subir, se o último sinal tem mais de 5 minutos, o serviço
 *   ficou fora: grava em cada empresa com ponto o tipo 6 "08" (indisponível, na hora do último sinal) e "07"
 *   (disponível, agora).
 *
 * Só grava no AFD em produção: o servidor de desenvolvimento usa o mesmo banco e não pode registrar quedas nem
 * ajustes de relógio que não aconteceram no serviço de verdade.
 */
export const QUEDA_MINIMA_MS = 5 * 60_000;
const SINAL_MS = 60_000;
const HORA_MS = 10 * 60_000;

export async function iniciarMonitorRep(db: Pool, log: { info: (m: string) => void; warn: (m: string) => void }, producao: boolean) {
  const ajustar = async (antes: Date, depois: Date) => {
    if (!producao) return log.info("Hora Legal: ajuste medido (fora de produção, o AFD não é gravado).");
    const empresas = await emCadaEmpresaComPonto(db, (client, id) => gravarAjusteRelogio(client, id, antes, depois));
    log.warn(`Hora Legal: ajuste do relógio gravado no AFD de ${empresas} empresas.`);
  };
  const conferirHora = () => sincronizar(ajustar, log.warn).catch((erro) => log.warn(`Hora Legal: falha ao conferir (${(erro as Error).message}).`));
  await conferirHora();
  setInterval(() => void conferirHora(), HORA_MS).unref();

  if (!producao) return;
  await db.query(`
    create table if not exists dna_work.ponto_sinal_vida (
      id smallint primary key,
      ultimo timestamptz not null
    )
  `);
  const ultimo = (await db.query<{ ultimo: Date }>("select ultimo from dna_work.ponto_sinal_vida where id = 1")).rows[0]?.ultimo;
  const agora = agoraOficial();
  if (ultimo && agora.getTime() - ultimo.getTime() > QUEDA_MINIMA_MS) {
    try {
      const empresas = await emCadaEmpresaComPonto(db, async (client, id) => {
        await gravarEvento(client, id, "08", ultimo);
        await gravarEvento(client, id, "07", agora);
      });
      log.warn(`REP-P ficou fora do ar de ${ultimo.toISOString()} a ${agora.toISOString()}: registrado no AFD de ${empresas} empresas.`);
    } catch (erro) {
      log.warn(`REP-P: não foi possível registrar a indisponibilidade (${(erro as Error).message}).`);
    }
  }
  const sinal = () => db.query(
    "insert into dna_work.ponto_sinal_vida (id, ultimo) values (1, $1) on conflict (id) do update set ultimo = excluded.ultimo",
    [agoraOficial()],
  ).catch((erro) => log.warn(`REP-P: sinal de vida não gravado (${(erro as Error).message}).`));
  await sinal();
  setInterval(() => void sinal(), SINAL_MS).unref();
}
