import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { LocalTrabalhoService, exigirLoginDaEmpresa } from "./local-trabalho.service.js";
import { AppError } from "../lib/errors.js";

/** Banco falso: guarda o SQL de cada chamada e devolve linhas vazias (ou as de `respostas`, pela ordem). */
function bancoFalso(respostas: Array<{ rows: unknown[] }> = []) {
  const chamadas: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      chamadas.push({ sql, params });
      return respostas.shift() ?? { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;
  return { db, chamadas };
}

const endereco = { cep: "01310-100", logradouro: "Avenida Paulista", numero: "1000", bairro: "Bela Vista", cidade: "São Paulo", uf: "SP" };

test("conferir não acha o endereço: 422 e nada gravado", async () => {
  const { db, chamadas } = bancoFalso();
  const servico = new LocalTrabalhoService(db, "chave", async () => ({ ponto: null, motivo: "Google não localizou o endereço" }));
  await assert.rejects(
    servico.conferir(endereco),
    (erro: unknown) => erro instanceof AppError && erro.code === "LOCAL_NAO_ENCONTRADO" && erro.statusCode === 422,
  );
  assert.equal(chamadas.filter((c) => /insert into dna_work\.ponto_local_trabalho/.test(c.sql)).length, 0);
});

test("definir grava o ponto já conferido no mapa, sem chamar o Google de novo, a partir de hoje quando a data não vem", async () => {
  const { db, chamadas } = bancoFalso();
  let chamouGoogle = false;
  const servico = new LocalTrabalhoService(db, "chave", async () => { chamouGoogle = true; return { ponto: null, motivo: null }; });
  await servico.definir("emp1", null, { local: { lat: -23.5613, lng: -46.6565, endereco: "Avenida Paulista, 1578" } }, "usuario1");
  assert.equal(chamouGoogle, false);
  const insert = chamadas.find((c) => /insert into dna_work\.ponto_local_trabalho/.test(c.sql));
  assert.ok(insert, "não gravou");
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  assert.deepEqual(insert.params.slice(0, 6), ["emp1", null, hoje, "Avenida Paulista, 1578", -23.5613, -46.6565]);
});

test("definir com local nulo grava a volta (sem coordenadas)", async () => {
  const { db, chamadas } = bancoFalso();
  const servico = new LocalTrabalhoService(db, "chave");
  await servico.definir("emp1", "col1", { local: null, desde: "2026-12-01" }, "usuario1");
  const insert = chamadas.find((c) => /insert into dna_work\.ponto_local_trabalho/.test(c.sql));
  assert.deepEqual(insert?.params.slice(0, 6), ["emp1", "col1", "2026-12-01", null, null, null]);
});

test("conferir recusa endereço sem CEP válido nem cidade sem chamar o Google", async () => {
  const { db } = bancoFalso();
  let chamou = false;
  const servico = new LocalTrabalhoService(db, "chave", async () => { chamou = true; return { ponto: null, motivo: null }; });
  await assert.rejects(servico.conferir({ cep: "", logradouro: "", numero: "", cidade: "", uf: "" }), (erro: unknown) => erro instanceof AppError && erro.statusCode === 422);
  assert.equal(chamou, false);
});

test("conferir separa endereço não achado de falha ao consultar o mapa", async () => {
  const { db } = bancoFalso();
  const semChave = new LocalTrabalhoService(db, "", async () => ({ ponto: null, motivo: "GOOGLE_MAPS_API_KEY ausente" }));
  await assert.rejects(semChave.conferir(endereco), (erro: unknown) => erro instanceof AppError && erro.code === "MAPA_INDISPONIVEL" && erro.statusCode === 422);
  const rede = new LocalTrabalhoService(db, "chave", async () => ({ ponto: null, motivo: "falha no geocode: fetch failed" }));
  await assert.rejects(rede.conferir(endereco), (erro: unknown) => erro instanceof AppError && erro.code === "MAPA_INDISPONIVEL");
});

test("local da empresa toda só pelo login da empresa, nunca por gestor com permissão", () => {
  assert.doesNotThrow(() => exigirLoginDaEmpresa({ limitado: false }));
  assert.throws(() => exigirLoginDaEmpresa({ limitado: true }), (erro: unknown) => erro instanceof AppError && erro.statusCode === 403);
});
