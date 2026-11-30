import { DESENVOLVEDOR, LINHA_ASSINATURA, textoLatin1 } from "./afd.js";

/**
 * Arquivo Eletrônico de Jornada (AEJ) do programa de tratamento: Portaria MTP 671/2021, art. 83, com o leiaute "002"
 * publicado pelo MTE em 31/07/2026. ISO 8859-1, CR LF, campos separados por "|" (sem "|" depois do último campo),
 * última linha "ASSINATURA_DIGITAL_EM_ARQUIVO_P7S" e assinatura CAdES em "<nome>.p7s".
 */
export const VERSAO_LEIAUTE_AEJ = "002";
/** Nome e versão do programa de tratamento (registro 08). */
export const PROGRAMA = { nome: "DNA Work Ponto", versao: "2026.11" };

export type HorarioContratual = { codigo: string; minutos: number; pares: string[] };
export type MarcacaoAej = {
  vinculo: number;
  /** "AAAA-MM-ddThh:mm:00-0300" */
  quando: string;
  /** Vem do REP (fonte "O" ou desconsiderada de uma original). */
  doRep: boolean;
  tipo: "E" | "S" | "D";
  sequencia: number;
  fonte: "O" | "I";
  horario?: string;
  motivo?: string;
};
export type AusenciaAej = { vinculo: number; tipo: 1 | 2 | 3 | 4; data: string; minutos?: number; movimento?: 1 | 2 };

/** Texto livre: sem "|" nem quebra de linha, cortado no tamanho. */
const livre = (valor: string | null | undefined, tamanho: number) => textoLatin1(valor).replace(/\|+/g, " ").replace(/\s+/g, " ").trim().slice(0, tamanho);

export function montarAej(dados: {
  empregador: { documento: string; razao: string };
  de: string;
  ate: string;
  geracao: string;
  inpi: string;
  emailDesenvolvedor: string;
  vinculos: Array<{ id: number; cpf: string; nome: string }>;
  horarios: HorarioContratual[];
  marcacoes: MarcacaoAej[];
  ausencias: AusenciaAej[];
}) {
  const linhas: string[][] = [];
  const documento = dados.empregador.documento.replace(/\D/g, "");
  linhas.push(["01", documento.length === 11 ? "2" : "1", documento, "", "", livre(dados.empregador.razao, 150), dados.de, dados.ate, dados.geracao, VERSAO_LEIAUTE_AEJ]);
  // Um REP só: o REP-P da DNA Work (tipo 3), identificado pelo registro no INPI.
  linhas.push(["02", "1", "3", dados.inpi]);
  for (const vinculo of dados.vinculos) linhas.push(["03", String(vinculo.id), vinculo.cpf.replace(/\D/g, "").padStart(11, "0").slice(-11), livre(vinculo.nome, 150)]);
  for (const horario of dados.horarios) {
    linhas.push(["04", livre(horario.codigo, 30), String(horario.minutos), ...horario.pares.map((hora) => hora.replace(":", ""))]);
  }
  for (const m of dados.marcacoes) {
    linhas.push([
      "05", String(m.vinculo), m.quando, m.doRep ? "1" : "", m.tipo, String(m.sequencia), m.fonte,
      m.tipo === "E" && m.sequencia === 1 ? livre(m.horario, 30) : "",
      m.tipo === "D" || m.fonte === "I" ? livre(m.motivo || "Ajuste feito pela empresa", 150) : "",
    ]);
  }
  for (const a of dados.ausencias) {
    linhas.push(["07", String(a.vinculo), String(a.tipo), a.data, a.tipo === 3 ? String(a.minutos ?? 0) : "", a.tipo === 3 ? String(a.movimento ?? 1) : ""]);
  }
  linhas.push(["08", PROGRAMA.nome, PROGRAMA.versao, DESENVOLVEDOR.tipo, DESENVOLVEDOR.documento, DESENVOLVEDOR.razao, livre(dados.emailDesenvolvedor, 50)]);
  const contagem = ["01", "02", "03", "04", "05", "06", "07", "08"].map((tipo) => String(linhas.filter((linha) => linha[0] === tipo).length));
  linhas.push(["99", ...contagem]);
  const texto = linhas.map((linha) => linha.join("|")).join("\r\n") + "\r\n" + LINHA_ASSINATURA + "\r\n";
  return Buffer.from(texto, "latin1");
}
