import { test } from "node:test";
import assert from "node:assert/strict";
import { classificar, distanciaMetros, lerCoordenada, localDaBatida, localDoDia } from "./local-batida.js";

test("lerCoordenada aceita texto com vírgula e descarta vazio, 0/0 e fora da faixa", () => {
  assert.deepEqual(lerCoordenada("-23,5505", "-46.6333", "12"), { lat: -23.5505, lng: -46.6333, precisao: 12 });
  assert.equal(lerCoordenada("", "", null), null);
  assert.equal(lerCoordenada(null, undefined), null);
  assert.equal(lerCoordenada("0", "0", null), null);
  assert.equal(lerCoordenada("91", "10", null), null);
  assert.equal(lerCoordenada("-23.5", "-46.6", "abc")?.precisao, null);
  assert.equal(lerCoordenada(-23.5, -46.6, 7.6)?.precisao, 8);
});

test("distanciaMetros: Sé até a Paulista fica perto de 2,5 km", () => {
  const d = distanciaMetros({ lat: -23.5505, lng: -46.6340 }, { lat: -23.5614, lng: -46.6559 });
  assert.ok(d > 2400 && d < 2700, String(d));
  assert.equal(distanciaMetros({ lat: -23.5, lng: -46.6 }, { lat: -23.5, lng: -46.6 }), 0);
});

test("localDoDia respeita a prioridade e a data de início de cada troca", () => {
  const cadastro = { lat: -23.5, lng: -46.6 };
  const hist = [
    { idColaborador: null, desde: "2026-12-10", lat: -23.6, lng: -46.7 },
    { idColaborador: "c1", desde: "2026-12-15", lat: -23.7, lng: -46.8 },
    { idColaborador: "c1", desde: "2026-12-20", lat: null, lng: null },
  ];
  assert.equal(localDoDia(hist, "c1", "2026-12-01", cadastro)?.origem, "cadastro");
  assert.equal(localDoDia(hist, "c1", "2026-12-12", cadastro)?.origem, "empresa");
  assert.equal(localDoDia(hist, "c1", "2026-12-15", cadastro)?.origem, "colaborador");
  assert.deepEqual(localDoDia(hist, "c1", "2026-12-16", cadastro), { lat: -23.7, lng: -46.8, origem: "colaborador" });
  assert.equal(localDoDia(hist, "c1", "2026-12-21", cadastro)?.origem, "empresa");
  assert.equal(localDoDia(hist, "c2", "2026-12-16", cadastro)?.origem, "empresa");
  assert.equal(localDoDia([], "c1", "2026-12-16", null), null);
  // Empresa que voltou ao endereço do cadastro (linha da empresa sem coordenadas).
  const voltou = [...hist, { idColaborador: null, desde: "2026-12-11", lat: null, lng: null }];
  assert.equal(localDoDia(voltou, "c2", "2026-12-12", cadastro)?.origem, "cadastro");
});

test("classificar: dentro, fora, sem local, sem referência e incluída por pedido", () => {
  const ref = { lat: -23.5505, lng: -46.6340, origem: "cadastro" as const };
  assert.equal(classificar({ lat: -23.5510, lng: -46.6340, precisao: 10 }, ref, false).situacao, "ok");
  const fora = classificar({ lat: -23.5614, lng: -46.6559, precisao: 10 }, ref, false);
  assert.equal(fora.situacao, "fora");
  assert.ok((fora.distancia ?? 0) > 2400);
  // 200 m: fora com precisão 20 (raio 170), dentro com precisão 80 (raio 230).
  const a200 = { lat: -23.5505 + 200 / 111_320, lng: -46.6340 };
  assert.equal(classificar({ ...a200, precisao: 20 }, ref, false).situacao, "fora");
  assert.equal(classificar({ ...a200, precisao: 80 }, ref, false).situacao, "ok");
  // Precisão acima do teto conta só 100 m: 300 m fica fora mesmo com precisão 900.
  assert.equal(classificar({ lat: -23.5505 + 300 / 111_320, lng: -46.6340, precisao: 900 }, ref, false).situacao, "fora");
  // Sem precisão gravada: só os 150 m.
  assert.equal(classificar({ lat: -23.5505 + 160 / 111_320, lng: -46.6340, precisao: null }, ref, false).situacao, "fora");
  assert.deepEqual(classificar(null, ref, false), { situacao: "sem_local", lat: null, lng: null, distancia: null });
  assert.equal(classificar(null, ref, true).situacao, "ok");
  assert.equal(classificar(null, null, true).situacao, "ok");
  const semRef = classificar({ lat: -23.6, lng: -46.7, precisao: null }, null, false);
  assert.deepEqual(semRef, { situacao: "sem_referencia", lat: -23.6, lng: -46.7, distancia: null });
});

test("localDaBatida nunca recusa a batida: valor nulo, NaN, texto ou fora da faixa viram null", () => {
  assert.deepEqual(localDaBatida({ latitude: -23.5, longitude: -46.6, precisao: 12.4 }), { latitude: -23.5, longitude: -46.6, precisao: 12 });
  assert.deepEqual(localDaBatida({ latitude: -23.5, longitude: -46.6, precisao: null }), { latitude: -23.5, longitude: -46.6, precisao: null });
  assert.deepEqual(localDaBatida({ latitude: 95, longitude: "x", precisao: Number.POSITIVE_INFINITY }), { latitude: null, longitude: null, precisao: null });
  assert.deepEqual(localDaBatida({ latitude: -23.5, longitude: -46.6, precisao: 500000 }), { latitude: -23.5, longitude: -46.6, precisao: 100000 });
  assert.deepEqual(localDaBatida({}), { latitude: null, longitude: null, precisao: null });
  assert.deepEqual(localDaBatida({ latitude: -23.5 }), { latitude: null, longitude: null, precisao: null });
});
