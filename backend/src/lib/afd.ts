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

/** Letras fora do ISO-8859-1 que não somem tirando o acento. */
const TROCAS: Record<string, string> = {
  "Ł": "L", "ł": "l", "Đ": "D", "đ": "d", "Ħ": "H", "ħ": "h", "ı": "i", "Œ": "OE", "œ": "oe", "ẞ": "SS",
  "‘": "'", "’": "'", "‚": "'", "‛": "'", "“": '"', "”": '"', "„": '"', "–": "-", "—": "-", "…": "...",
};

/**
 * Texto seguro para os arquivos em ISO-8859-1 (AFD e AEJ): o que não existe nessa codificação vira a letra sem
 * acento (Ž → Z), uma troca conhecida (’ → ') ou "?"; caracteres de controle (TAB, NUL...) viram espaço.
 */
export function textoLatin1(valor: string | null | undefined) {
  let saida = "";
  for (const c of (valor ?? "").normalize("NFC")) {
    const codigo = c.codePointAt(0)!;
    if (codigo < 0x20 || (codigo >= 0x7f && codigo < 0xa0)) saida += " ";
    else if (codigo <= 0xff) saida += c;
    else if (TROCAS[c]) saida += TROCAS[c];
    else {
      const base = c.normalize("NFD").replace(/[̀-ͯ]/g, "");
      saida += base && [...base].every((letra) => letra.codePointAt(0)! <= 0xff) ? base : "?";
    }
  }
  return saida;
}

/** Alfanumérico: à esquerda, completado com espaços (e cortado no tamanho). Sem quebra de linha nem "|". */
export function alfa(valor: string | null | undefined, tamanho: number) {
  return textoLatin1(valor).replace(/\|/g, " ").slice(0, tamanho).padEnd(tamanho, " ");
}

/** Data "AAAA-MM-DD" que existe no calendário (30/02 não passa). */
export function dataReal(valor: string | null | undefined) {
  if (!valor || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const data = new Date(`${valor}T12:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor && valor >= "2000-01-01";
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

/** Segundos "00" num campo DH que começa na posição (base 0) indicada: o leiaute 004 não aceita segundos. */
function semSegundos(linha: string, inicio: number) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(linha.slice(inicio, inicio + 19)) ? linha.slice(0, inicio + 17) + "00" + linha.slice(inicio + 19) : linha;
}

/** Campos 1 a 7 de uma marcação (tipo 7) no leiaute 004: a base do hash encadeado. */
export function camposMarcacao(linha: string) {
  return semSegundos(semSegundos(linha.slice(0, 73), 10), 46);
}

/**
 * Linha no leiaute 004. As do sistema antigo foram gravadas com segundos reais, sem hash (tipo 7) e com outro CRC
 * (tipos 2 e 5): o formato é ajustado aqui, sem mudar NSR, datas, horas e minutos, CPF ou nomes; o hash do tipo 7 é o
 * guardado na coluna rash (calculado uma vez, em ordem de NSR, encadeando as marcações).
 */
export function linhaNoLeiaute(tipo: number, linha: string, rash: string | null) {
  if (tipo === 7 && linha.length === 73) return camposMarcacao(linha) + (rash && rash.length === 64 ? rash : "").padEnd(64, " ");
  // Tipos 2 e 5: segundos zerados, tamanho do leiaute e CRC-16/KERMIT recalculado (nas linhas novas dá o mesmo).
  if (tipo === 5 || tipo === 2) {
    const tamanho = TAMANHO[tipo] - 4;
    const campos = semSegundos(linha.slice(0, -4), 10).slice(0, tamanho).padEnd(tamanho, " ");
    return campos + crc16Kermit(campos);
  }
  const tamanho = TAMANHO[tipo];
  return tamanho ? linha.slice(0, tamanho).padEnd(tamanho, " ") : linha;
}

/** Monta o AFD inteiro (sem a assinatura .p7s). As linhas vêm em ordem de NSR. */
export function montarAfd(empregador: Empregador, inpi: string, de: string, ate: string, registros: Array<{ tipo: number; linha: string; rash?: string | null }>, geracao = new Date()) {
  const contagem: Record<number, number> = {};
  const linhas = [cabecalho(empregador, inpi, de, ate, geracao)];
  for (const registro of registros) {
    contagem[registro.tipo] = (contagem[registro.tipo] ?? 0) + 1;
    linhas.push(linhaNoLeiaute(registro.tipo, registro.linha, registro.rash ?? null));
  }
  linhas.push(trailer(contagem), LINHA_ASSINATURA);
  return Buffer.from(linhas.join("\r\n") + "\r\n", "latin1");
}

/** "AFD" + INPI + CNPJ/CPF do empregador + "REP_P.txt" (FAQ 28 do MTE). */
export function nomeDoAfd(inpi: string, documento: string) {
  return `AFD${inpi}${documento.replace(/\D/g, "")}REP_P.txt`;
}
