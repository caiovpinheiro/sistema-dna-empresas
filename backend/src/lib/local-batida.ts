/**
 * Localização da batida de ponto: lê a coordenada gravada, escolhe o local de trabalho que valia no dia e diz se a
 * marcação foi dentro ou fora dele. Só avisa: a batida nunca é barrada por isso (Portaria 671, art. 74).
 * Desenho: docs/superpowers/specs/2026-12-17-localizacao-batida-design.md.
 */

export type Coordenada = { lat: number; lng: number; precisao: number | null };
export type Referencia = { lat: number; lng: number; origem: "colaborador" | "empresa" | "cadastro" };
/** Linha do histórico do local de trabalho. idColaborador nulo = empresa toda; lat/lng nulos = volta ao local de cima. */
export type LinhaLocal = { idColaborador: string | null; desde: string; lat: number | null; lng: number | null };
export type SituacaoLocal = "ok" | "fora" | "sem_local" | "sem_referencia";
export type LocalMarcacao = { situacao: SituacaoLocal; lat: number | null; lng: number | null; distancia: number | null };

/** Raio em volta do local de trabalho (mercado: 70–150 m para escritório). */
export const RAIO_BASE_M = 150;
/** Teto da precisão do GPS somada ao raio, para um sinal ruim não virar um raio enorme. */
export const PRECISAO_MAX_M = 100;

function numero(valor: unknown): number | null {
  if (valor === null || valor === undefined) return null;
  const texto = String(valor).trim().replace(",", ".");
  if (!texto) return null;
  const n = Number(texto);
  return Number.isFinite(n) ? n : null;
}

/** Coordenada gravada (texto do sistema antigo ou número). Vazia, 0/0 ou fora da faixa = sem localização. */
export function lerCoordenada(lat: unknown, lng: unknown, precisao?: unknown): Coordenada | null {
  const a = numero(lat);
  const b = numero(lng);
  if (a === null || b === null || Math.abs(a) > 90 || Math.abs(b) > 180 || (a === 0 && b === 0)) return null;
  const p = numero(precisao);
  return { lat: a, lng: b, precisao: p !== null && p >= 0 ? Math.round(p) : null };
}

/** Distância em metros (haversine), arredondada para o metro. */
export function distanciaMetros(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h))));
}

/** Última linha que já valia no dia (desde <= dia), entre as que passam no filtro. */
function vigente(historico: LinhaLocal[], dataIso: string, filtro: (linha: LinhaLocal) => boolean) {
  let achou: LinhaLocal | null = null;
  for (const linha of historico) {
    if (!filtro(linha) || linha.desde > dataIso) continue;
    if (!achou || linha.desde >= achou.desde) achou = linha;
  }
  return achou;
}

/** Local que valia no dia: o do colaborador, senão o da empresa toda, senão o endereço do cadastro da empresa. */
export function localDoDia(historico: LinhaLocal[], idColaborador: string, dataIso: string, cadastro: { lat: number; lng: number } | null): Referencia | null {
  const proprio = vigente(historico, dataIso, (linha) => linha.idColaborador === idColaborador);
  if (proprio && proprio.lat !== null && proprio.lng !== null) return { lat: proprio.lat, lng: proprio.lng, origem: "colaborador" };
  const empresa = vigente(historico, dataIso, (linha) => linha.idColaborador === null);
  if (empresa && empresa.lat !== null && empresa.lng !== null) return { lat: empresa.lat, lng: empresa.lng, origem: "empresa" };
  return cadastro ? { ...cadastro, origem: "cadastro" } : null;
}

/**
 * Situação de uma marcação. Sem coordenada: "sem_local", a não ser que o horário tenha sido incluído ou ajustado por
 * pedido aprovado (não veio do relógio, então não tinha como ter local).
 */
export function classificar(coord: Coordenada | null, ref: Referencia | null, incluida: boolean): LocalMarcacao {
  if (!coord) return { situacao: incluida ? "ok" : "sem_local", lat: null, lng: null, distancia: null };
  if (!ref) return { situacao: "sem_referencia", lat: coord.lat, lng: coord.lng, distancia: null };
  const distancia = distanciaMetros(coord, ref);
  const raio = RAIO_BASE_M + Math.min(coord.precisao ?? 0, PRECISAO_MAX_M);
  return { situacao: distancia > raio ? "fora" : "ok", lat: coord.lat, lng: coord.lng, distancia };
}

/**
 * Localização que vem do app na batida. Nunca recusa a batida (Portaria 671, art. 74): o que não for número válido vira
 * null; sem latitude e longitude válidas juntas, nenhuma das duas é gravada. Precisão acima de 100 km fica em 100 km.
 */
export function localDaBatida(corpo: { latitude?: unknown; longitude?: unknown; precisao?: unknown }) {
  const num = (valor: unknown) => (typeof valor === "number" && Number.isFinite(valor) ? valor : null);
  const lat = num(corpo.latitude);
  const lng = num(corpo.longitude);
  const valida = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const precisao = num(corpo.precisao);
  return {
    latitude: valida ? lat : null,
    longitude: valida ? lng : null,
    precisao: valida && precisao !== null && precisao >= 0 ? Math.min(Math.round(precisao), 100000) : null,
  };
}
