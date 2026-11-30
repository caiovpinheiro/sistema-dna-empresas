/**
 * Arquivo Fonte de Dados (AFD) do REP-P: Portaria MTP 671/2021, art. 81 e Anexo IX, com o leiaute "004" publicado pelo
 * MTE em 31/07/2026 (gov.br, "Leiaute do Arquivo Fonte de Dados – AFD").
 *
 * - ISO 8859-1, uma linha por registro terminada em CR LF, em ordem de NSR, sem linhas em branco.
 * - Tipo 1 (cabeçalho) e 9 (trailer) são montados na hora; os registros 2, 4, 5, 6 e 7 vêm prontos de
 *   dna_work.ponto_afd (gravados no momento do evento, com o NSR da empresa).
 * - CRC-16/KERMIT nos tipos 1 a 5 (4 caracteres hexadecimais); o tipo 7 traz o SHA-256 encadeado.
 * - Última linha: "ASSINATURA_DIGITAL_EM_ARQUIVO_P7S" (a assinatura CAdES vai em "<nome>.p7s").
 */

export const VERSAO_LEIAUTE_AFD = "004";
export const LINHA_ASSINATURA = "ASSINATURA_DIGITAL_EM_ARQUIVO_P7S".padEnd(100, " ");
/** DNA Work Treinamento e Desenvolvimento Profissional LTDA, desenvolvedora do REP-P. */
export const DESENVOLVEDOR = { tipo: "1", documento: "40380163000161", razao: "DNA WORK TREINAMENTO E DESENVOLVIMENTO PROFISSIONAL LTDA" };

/** CRC-16/KERMIT (CCITT-TRUE): polinômio 0x1021 refletido, início 0. "123456789" → "2189". */
export function crc16Kermit(texto: string): string {
  let crc = 0;
  for (const byte of Buffer.from(texto, "latin1")) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0x8408 : crc >>> 1;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Alfanumérico: à esquerda, completado com espaços (e cortado no tamanho). Sem quebra de linha nem "|". */
export function alfa(valor: string | null | undefined, tamanho: number) {
  return (valor ?? "").replace(/[\r\n|]/g, " ").slice(0, tamanho).padEnd(tamanho, " ");
}

/** Numérico com zeros à esquerda. */
export function num(valor: number | string, tamanho: number) {
  return String(valor).replace(/\D/g, "").slice(-tamanho).padStart(tamanho, "0");
}

/** "AAAA-MM-ddThh:mm:00-0300": segundos sempre 00 (leiaute), horário de Brasília. */
export function dataHoraAfd(quando: Date) {
  const partes = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).format(quando);
  const [dia, hora] = partes.split(" ");
  return `${dia}T${hora}:00-0300`;
}

export type Empregador = { documento: string; razao: string; cno?: string | null };

export function cabecalho(empregador: Empregador, inpi: string, de: string, ate: string, geracao: Date) {
  const documento = empregador.documento.replace(/\D/g, "");
  const campos = [
    "000000000",
    "1",
    documento.length === 11 ? "2" : "1",
    alfa(documento, 14),
    // CNO/CAEPF e INPI: o leiaute manda completar com espaços quando não houver (FAQ 49 do MTE).
    alfa((empregador.cno ?? "").replace(/\D/g, ""), 14),
    alfa(empregador.razao, 150),
    alfa(inpi, 17),
    de,
    ate,
    dataHoraAfd(geracao),
    VERSAO_LEIAUTE_AFD,
    DESENVOLVEDOR.tipo,
    alfa(DESENVOLVEDOR.documento, 14),
    alfa("", 30),
  ].join("");
  return campos + crc16Kermit(campos);
}

export function trailer(contagem: Record<number, number>) {
  return "999999999" + [2, 3, 4, 5, 6, 7].map((tipo) => num(contagem[tipo] ?? 0, 9)).join("") + "9";
}

/** Tamanho de cada tipo no leiaute (linhas antigas mais curtas são completadas com espaços). */
const TAMANHO: Record<number, number> = { 2: 331, 3: 50, 4: 73, 5: 118, 6: 36, 7: 137 };

/** Monta o AFD inteiro (sem a assinatura .p7s). As linhas vêm em ordem de NSR. */
export function montarAfd(empregador: Empregador, inpi: string, de: string, ate: string, registros: Array<{ tipo: number; linha: string }>, geracao = new Date()) {
  const contagem: Record<number, number> = {};
  const linhas = [cabecalho(empregador, inpi, de, ate, geracao)];
  for (const registro of registros) {
    contagem[registro.tipo] = (contagem[registro.tipo] ?? 0) + 1;
    const tamanho = TAMANHO[registro.tipo];
    linhas.push(tamanho ? registro.linha.slice(0, tamanho).padEnd(tamanho, " ") : registro.linha);
  }
  linhas.push(trailer(contagem), LINHA_ASSINATURA);
  return Buffer.from(linhas.join("\r\n") + "\r\n", "latin1");
}

/** "AFD" + INPI + CNPJ/CPF do empregador + "REP_P.txt" (FAQ 28 do MTE). */
export function nomeDoAfd(inpi: string, documento: string) {
  return `AFD${inpi}${documento.replace(/\D/g, "")}REP_P.txt`;
}
