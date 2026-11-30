import { pdflibAddPlaceholder } from "@signpdf/placeholder-pdf-lib";
import { SignPdf } from "@signpdf/signpdf";
import { SUBFILTER_ETSI_CADES_DETACHED, Signer } from "@signpdf/utils";
import { zipSync } from "fflate";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Pool } from "pg";
import type { EmpresaConfig } from "../config.js";
import { montarAej, type AusenciaAej, type HorarioContratual, type MarcacaoAej } from "../lib/aej.js";
import { dataHoraAfd, dataReal, linhaNoLeiaute, montarAfd, nomeDoAfd } from "../lib/afd.js";
import { agoraOficial } from "../lib/hora-legal.js";
import { assinarDestacado, carregarCertificado, type Certificado } from "../lib/assinatura.js";
import { AppError } from "../lib/errors.js";
import type { PortalDadosService } from "./portal-dados.service.js";

const DATA = /^\d{4}-\d{2}-\d{2}$/;
/** Quantos dias de comprovantes o colaborador vê no app (a Portaria pede pelo menos as últimas 48 horas). */
export const DIAS_DE_COMPROVANTES = 7;

/** Período do AEJ e do espelho: datas válidas e até um ano (o cálculo é por dia de cada pessoa). */
function conferirPeriodo(de: string, ate: string) {
  if (!dataReal(de) || !dataReal(ate) || de > ate) throw new AppError(422, "PERIODO_INVALIDO", "Escolha a data inicial e a final.");
  if ((Date.parse(ate) - Date.parse(de)) / 86_400_000 > 370) throw new AppError(422, "PERIODO_LONGO", "Escolha um período de até um ano.");
}

/** Campos de uma linha tipo 7 do AFD (posições do leiaute 004). */
function lerMarcacao(linha: string) {
  return {
    nsr: Number(linha.slice(0, 9)),
    marcacao: linha.slice(10, 34),
    cpf: linha.slice(34, 46),
    gravacao: linha.slice(46, 70),
    hash: linha.slice(73, 137).trim(),
  };
}

/** "2026-11-30T08:01:00-0300" → "30/11/2026 08:01". */
function dataHoraBr(dh: string) {
  const [dia, hora] = dh.split("T");
  const [ano, mes, d] = (dia ?? "").split("-");
  return `${d}/${mes}/${ano} ${(hora ?? "").slice(0, 5)}`;
}

const formatarCpf = (cpf: string) => cpf.replace(/\D/g, "").slice(-11).padStart(11, "0").replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
const formatarCnpj = (doc: string) => doc.length === 14 ? doc.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5") : formatarCpf(doc);
const formatarInpi = (inpi: string) => inpi.length === 13 ? `BR ${inpi.slice(0, 2)} ${inpi.slice(2, 6)} ${inpi.slice(6, 12)}-${inpi.slice(12)}` : inpi;

/** As fontes padrão do PDF só têm o alfabeto latino (WinAnsi): o resto vira "?" em vez de derrubar a geração. */
const WIN_ANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
export function textoPdf(valor: string | null | undefined) {
  return (valor ?? "").normalize("NFC").replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\x7E\xA0-\xFF]/g, (c) => (WIN_ANSI_EXTRA.includes(c) ? c : "?"));
}

const DIA_SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

/** Assinador do @signpdf que usa a nossa assinatura CAdES (PAdES: sem signingTime dentro do CMS). */
class AssinadorPades extends Signer {
  constructor(private readonly certificado: Certificado) { super(); }
  async sign(conteudo: Buffer) {
    return assinarDestacado(conteudo, this.certificado, agoraOficial(), { pades: true });
  }
}

/**
 * Arquivos do REP-P que saem assinados com o e-CNPJ da DNA Work (Portaria MTP 671/2021, arts. 81, 86 a 88).
 */
export class RepPService {
  constructor(private readonly db: Pool, private readonly config: EmpresaConfig) {}

  /** Certificado e número do INPI configurados; sem eles não sai arquivo assinado. */
  pronto(): { certificado: Certificado; inpi: string } {
    let certificado: Certificado | null;
    try {
      certificado = carregarCertificado({ base64: this.config.CERT_PFX_BASE64, arquivo: this.config.CERT_PFX_ARQUIVO, senha: this.config.CERT_PFX_SENHA });
    } catch {
      throw new AppError(503, "CERTIFICADO_INVALIDO", "O certificado digital do ponto não pôde ser lido. Fale com a DNA Work.");
    }
    if (!certificado) throw new AppError(503, "CERTIFICADO_AUSENTE", "O certificado digital do ponto ainda não foi configurado. Fale com a DNA Work.");
    if (certificado.validoAte.getTime() < Date.now()) throw new AppError(503, "CERTIFICADO_VENCIDO", "O certificado digital do ponto venceu. Fale com a DNA Work.");
    if (!this.config.REP_P_INPI) throw new AppError(503, "INPI_AUSENTE", "O número de registro do ponto no INPI ainda não foi configurado. Fale com a DNA Work.");
    return { certificado, inpi: this.config.REP_P_INPI };
  }

  async empregador(empresaId: string) {
    const empresa = (await this.db.query<{ cnpj: string | null; razao_social: string | null; nome_fantasia: string | null }>(
      "select cnpj, razao_social, nome_fantasia from dna_work.empresa where id_empresa = $1",
      [empresaId],
    )).rows[0];
    if (!empresa) throw new AppError(404, "EMPRESA_NAO_ENCONTRADA", "Empresa não encontrada.");
    const documento = (empresa.cnpj ?? "").replace(/\D/g, "");
    if (documento.length !== 14 && documento.length !== 11) throw new AppError(422, "EMPRESA_SEM_CNPJ", "Complete o CNPJ da empresa antes de gerar o arquivo.");
    return { documento, razao: (empresa.razao_social || empresa.nome_fantasia || "").trim() };
  }

  /**
   * AFD de um período (Anexo IX, item 12: o arquivo pode ser gerado por intervalo de datas) em um .zip com o .txt e o
   * .p7s. O período usa a data de gravação dos registros.
   */
  async afd(empresaId: string, de: string, ate: string) {
    // AFD sem limite de período (a fiscalização pode pedir tudo), mas só com datas que existem.
    if (!dataReal(de) || !dataReal(ate) || de > ate) throw new AppError(422, "PERIODO_INVALIDO", "Escolha a data inicial e a final.");
    const { certificado, inpi } = this.pronto();
    const empregador = await this.empregador(empresaId);
    const registros = (await this.db.query<{ tipo: number; linha: string; rash: string | null }>(`
      select tipo, linha, rash from dna_work.ponto_afd
      where id_empresa = $1 and data between $2 and $3
      order by nsr, tipo
    `, [empresaId, de, ate])).rows;
    const arquivo = montarAfd(empregador, inpi, de, ate, registros, agoraOficial());
    const nome = nomeDoAfd(inpi, empregador.documento);
    const zip = zipSync({ [nome]: arquivo, [`${nome}.p7s`]: assinarDestacado(arquivo, certificado, agoraOficial()) });
    return { nome: nome.replace(/\.txt$/, ".zip"), zip: Buffer.from(zip), registros: registros.length };
  }

  /** Pessoas da empresa no ponto durante o período (ativas ou desligadas depois do início dele), com CPF. */
  async pessoasDoPeriodo(empresaId: string, de: string, ate: string) {
    return (await this.db.query<{ id_candidato: string; nome: string | null; cpf: string | null }>(`
      select distinct on (col.id_candidato) col.id_candidato, c.nome, c.cpf
      from dna_work.colaborador col
      join dna_work.candidato c on c.id_candidato = col.id_candidato
      where col.id_empresa = $1
        and (coalesce(col.status_colaborador, 1) = 1 or replace(col.data_desligamento, '/', '-') >= $2)
        and (col.data_inicio is null or replace(col.data_inicio, '/', '-') <= $3)
      order by col.id_candidato
    `, [empresaId, de, ate])).rows
      .filter((pessoa) => (pessoa.cpf ?? "").replace(/\D/g, "").length === 11)
      .sort((a, b) => (a.nome ?? "").localeCompare(b.nome ?? "", "pt-BR"));
  }

  /**
   * Marcações de um período como o AEJ pede (art. 83 e leiaute 002): as do REP ("O"), as incluídas pela empresa ("I",
   * com motivo) e as originais que a empresa corrigiu ou excluiu, que continuam no arquivo como desconsideradas ("D").
   */
  async marcacoesTratadas(idsColaborador: string[], de: string, ate: string) {
    type Linha = {
      id: number; id_colaborador: string; data: string; excluido: number | null;
      entrada: string | null; entrada_editado: string | null; saida: string | null; saida_editado: string | null;
      data_entrada: string | null; data_saida: string | null;
      just_entrada: string | null; just_saida: string | null; inclusao: string | null;
    };
    const linhas = (await this.db.query<Linha>(`
      select t.id, t.id_colaborador, t.data, t.excluido, t.entrada, t.entrada_editado, t.saida, t.saida_editado, t.data_entrada, t.data_saida,
             (select j.texto from dna_work.justificativa j where j.id_ponto = t.id and j.tipo = 'entrada' and j.aceite = 1 order by j.id desc limit 1) as just_entrada,
             (select j.texto from dna_work.justificativa j where j.id_ponto = t.id and j.tipo = 'saida' and j.aceite = 1 order by j.id desc limit 1) as just_saida,
             (select i.motivo from dna_work.ponto_inclusao i where i.id_ponto = t.id and i.aceite = 1 order by i.id desc limit 1) as inclusao
      from dna_work.tabela_ponto t
      where t.id_colaborador = any($1) and t.data between $2 and $3
    `, [idsColaborador, de.replaceAll("-", "/"), ate.replaceAll("-", "/")])).rows;
    const hhmm = (valor: string | null) => (/^\d{2}:\d{2}/.test(valor ?? "") ? valor!.slice(0, 5) : "");
    const iso = (valor: string | null) => { const d = (valor ?? "").replaceAll("/", "-"); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ""; };
    const somarDia = (dia: string) => { const d = new Date(`${dia}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
    // Data real da entrada: a gravada pelo relógio; sem ela (incluída pela empresa), o dia da jornada.
    const dataEntrada = (linha: Linha) => iso(linha.data_entrada) || iso(linha.data);
    const chaveDeOrdem = (linha: Linha) => `${dataEntrada(linha)}T${hhmm(linha.entrada_editado) || hhmm(linha.entrada) || "99:99"}`;
    // Em ordem real de horário dentro de cada jornada (a volta do intervalo depois da meia-noite vem depois das 22h).
    linhas.sort((a, b) => a.id_colaborador.localeCompare(b.id_colaborador) || iso(a.data).localeCompare(iso(b.data)) || chaveDeOrdem(a).localeCompare(chaveDeOrdem(b)) || a.id - b.id);
    const porDia = new Map<string, number>();
    const saida: Array<{ data: string; idColaborador: string; quando: string; doRep: boolean; tipo: "E" | "S" | "D"; sequencia: number; fonte: "O" | "I"; motivo: string; ajustada: boolean }> = [];
    for (const linha of linhas) {
      const dia = iso(linha.data);
      if (!dia) continue;
      const chave = `${linha.id_colaborador}|${dia}`;
      const excluida = Number(linha.excluido) === 1;
      // Linha excluída não abre par novo: as desconsideradas dela usam o número do próximo par válido.
      const sequencia = (porDia.get(chave) ?? 0) + 1;
      if (!excluida) porDia.set(chave, sequencia);
      const motivoInclusao = linha.inclusao || "";
      const diaEntrada = dataEntrada(linha);
      const entradaAtual = hhmm(linha.entrada_editado) || hhmm(linha.entrada);
      for (const lado of ["entrada", "saida"] as const) {
        const original = hhmm(linha[lado]);
        const atual = hhmm(linha[`${lado}_editado`]) || original;
        // Saída antes da entrada é do dia seguinte (turno da noite); o sistema grava a data real quando tem.
        const dataSaida = iso(linha.data_saida);
        const dataDe = (hora: string) => lado === "entrada" ? diaEntrada
          : dataSaida && original && hora === original ? dataSaida
          : entradaAtual && hora < entradaAtual ? somarDia(diaEntrada) : diaEntrada;
        const tipo = lado === "entrada" ? "E" as const : "S" as const;
        const motivo = (lado === "entrada" ? linha.just_entrada : linha.just_saida) || motivoInclusao;
        const quando = (hora: string) => `${dataDe(hora)}T${hora}:00-0300`;
        if (original && !excluida && atual === original) {
          saida.push({ data: dia, idColaborador: linha.id_colaborador, quando: quando(original), doRep: true, tipo, sequencia, fonte: "O", motivo: "", ajustada: false });
          continue;
        }
        if (original) {
          saida.push({ data: dia, idColaborador: linha.id_colaborador, quando: quando(original), doRep: true, tipo: "D", sequencia, fonte: "O", motivo: excluida ? "Marcação excluída pela empresa" : motivo || "Horário corrigido pela empresa", ajustada: true });
        }
        if (atual && !excluida) {
          saida.push({ data: dia, idColaborador: linha.id_colaborador, quando: quando(atual), doRep: false, tipo, sequencia, fonte: "I", motivo: motivo || "Marcação incluída pela empresa", ajustada: true });
        }
      }
    }
    return saida;
  }

  /**
   * AEJ do período (art. 83): uma pessoa por vínculo, o horário contratual de cada dia, as marcações tratadas e as
   * faltas. Assinado com o e-CNPJ da desenvolvedora (art. 86, §2º) em .zip com o .txt e o .p7s.
   */
  async aej(empresaId: string, de: string, ate: string, dados: PortalDadosService) {
    conferirPeriodo(de, ate);
    const { certificado, inpi } = this.pronto();
    if (!this.config.REP_P_EMAIL) throw new AppError(503, "EMAIL_AUSENTE", "O e-mail da desenvolvedora do ponto ainda não foi configurado. Fale com a DNA Work.");
    const empregador = await this.empregador(empresaId);
    const pessoas = await this.pessoasDoPeriodo(empresaId, de, ate);
    const horarios = new Map<string, HorarioContratual>();
    const vinculos: Array<{ id: number; cpf: string; nome: string }> = [];
    const marcacoes: MarcacaoAej[] = [];
    const ausencias: AusenciaAej[] = [];
    let vinculo = 0;
    for (const pessoa of pessoas) {
      const relatorio = await dados.relatorioParaArquivos(empresaId, pessoa.id_candidato, de, ate);
      const dias = relatorio.dias as Array<{ iso: string; idColaborador: string; falta: boolean; horarioContratual: (HorarioContratual & { refeicao: string }) | null }>;
      const ids = [...new Set(dias.map((dia) => dia.idColaborador))];
      if (!ids.length) continue;
      vinculo += 1;
      vinculos.push({ id: vinculo, cpf: pessoa.cpf ?? "", nome: pessoa.nome ?? "" });
      const horarioDoDia = new Map(dias.map((dia) => [`${dia.idColaborador}|${dia.iso}`, dia.horarioContratual]));
      for (const dia of dias) {
        if (dia.horarioContratual) horarios.set(dia.horarioContratual.codigo, dia.horarioContratual);
        if (dia.falta) ausencias.push({ vinculo, tipo: 2, data: dia.iso });
      }
      // Em ordem de horário (E1, S1, E2, S2...; a desconsiderada fica no horário em que foi marcada).
      // Só os dias do contrato (antes do início e depois do desligamento a pessoa não trabalhava aqui).
      const tratadas = (await this.marcacoesTratadas(ids, de, ate))
        .filter((m) => horarioDoDia.has(`${m.idColaborador}|${m.data}`))
        .sort((x, y) => x.data.localeCompare(y.data) || x.sequencia - y.sequencia || x.quando.localeCompare(y.quando));
      for (const m of tratadas) {
        // Dia trabalhado sem horário contratual (folga ou feriado): usa o código "SEMHORARIO" (jornada 0).
        const horario = horarioDoDia.get(`${m.idColaborador}|${m.data}`);
        if (!horario && !horarios.has("SEMHORARIO")) horarios.set("SEMHORARIO", { codigo: "SEMHORARIO", minutos: 0, pares: ["00:00", "00:00"] });
        marcacoes.push({ vinculo, quando: m.quando, doRep: m.doRep, tipo: m.tipo, sequencia: m.sequencia, fonte: m.fonte, horario: horario?.codigo ?? "SEMHORARIO", motivo: m.motivo });
      }
    }
    const arquivo = montarAej({
      empregador, de, ate, geracao: dataHoraAfd(agoraOficial()), inpi, emailDesenvolvedor: this.config.REP_P_EMAIL,
      vinculos, horarios: [...horarios.values()], marcacoes, ausencias,
    });
    const nome = `AEJ${empregador.documento}${de.replaceAll("-", "")}${ate.replaceAll("-", "")}.txt`;
    const zip = zipSync({ [nome]: arquivo, [`${nome}.p7s`]: assinarDestacado(arquivo, certificado, agoraOficial()) });
    return { nome: nome.replace(/\.txt$/, ".zip"), zip: Buffer.from(zip), vinculos: vinculos.length, marcacoes: marcacoes.length };
  }

  /**
   * Espelho de Ponto Eletrônico (Portaria 671, art. 84): empregador, trabalhador (nome, CPF, admissão, cargo), emissão e
   * período, horário contratual, as marcações do REP e as tratadas (incluídas e desconsideradas) e a duração de cada
   * jornada, já com a hora noturna reduzida. PDF em paisagem, montado na hora.
   */
  async espelhoPdf(empresaId: string, idCandidato: string, de: string, ate: string, dados: PortalDadosService) {
    conferirPeriodo(de, ate);
    const empregador = await this.empregador(empresaId);
    const relatorio = await dados.relatorioParaArquivos(empresaId, idCandidato, de, ate);
    if (relatorio.semRegistro) throw new AppError(404, "COLABORADOR_SEM_PONTO", "Esta pessoa não tem registro de ponto nesta empresa.");
    type Dia = { iso: string; idColaborador: string; situacao: string; total: string; noturno: string; carga: string; saldo: string; saldoNegativo: boolean; horarioContratual: (HorarioContratual & { refeicao: string }) | null };
    const dias = relatorio.dias as unknown as Dia[];
    const ids = [...new Set(dias.map((dia) => dia.idColaborador))];
    const marcacoes = ids.length ? await this.marcacoesTratadas(ids, de, ate) : [];
    const pessoa = (await this.db.query<{ cpf: string | null; inicio: string | null }>(`
      select c.cpf, (select replace(min(col.data_inicio), '/', '-') from dna_work.colaborador col where col.id_candidato = c.id_candidato and col.id_empresa = $2) as inicio
      from dna_work.candidato c where c.id_candidato = $1
    `, [idCandidato, empresaId])).rows[0];
    const br = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "-");
    const hm = (texto: string) => (texto || "").slice(0, 5);
    const agora = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(agoraOficial());

    const pdf = await PDFDocument.create();
    pdf.setTitle(`Espelho de Ponto - ${textoPdf(relatorio.nome)}`);
    pdf.setProducer("DNA Work Ponto");
    const normal = await pdf.embedFont(StandardFonts.Helvetica);
    const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
    const cinza = rgb(0.4, 0.4, 0.45);
    const cor = rgb(0.1, 0.08, 0.15);
    const largura = 842;
    const altura = 595;
    let pagina: PDFPage = pdf.addPage([largura, altura]);
    let y = 0;
    const escrever = (p: PDFPage, texto: string, x: number, yy: number, tamanho = 8, fonte: PDFFont = normal, c = cor) =>
      p.drawText(textoPdf(texto), { x, y: yy, size: tamanho, font: fonte, color: c });
    const colunas = [
      { titulo: "Data", x: 24 }, { titulo: "Dia", x: 78 }, { titulo: "Horário contratual", x: 106 },
      { titulo: "Marcações (O = REP, I = incluída, D = desconsiderada)", x: 236 },
      { titulo: "Trabalhado", x: 600 }, { titulo: "Noturno", x: 652 }, { titulo: "Previsto", x: 700 }, { titulo: "Situação", x: 748 },
    ];
    const cabecalho = (primeira: boolean) => {
      y = altura - 30;
      escrever(pagina, "Espelho de Ponto Eletrônico", 24, y, 14, negrito);
      escrever(pagina, `Emitido em ${agora} · Período de ${br(de)} a ${br(ate)}`, largura - 24 - normal.widthOfTextAtSize(textoPdf(`Emitido em ${agora} · Período de ${br(de)} a ${br(ate)}`), 8), y + 3, 8, normal, cinza);
      y -= 18;
      if (primeira) {
        const doc = empregador.documento.length === 14 ? `CNPJ ${formatarCnpj(empregador.documento)}` : `CPF ${formatarCpf(empregador.documento)}`;
        escrever(pagina, "Empregador:", 24, y, 8, negrito); escrever(pagina, `${empregador.razao} · ${doc}`, 90, y);
        y -= 12;
        escrever(pagina, "Trabalhador:", 24, y, 8, negrito);
        escrever(pagina, `${relatorio.nome} · CPF ${formatarCpf(pessoa?.cpf ?? "")} · Admissão ${br(relatorio.inicioContrato || pessoa?.inicio)} · Cargo ${relatorio.cargo || "-"}`, 90, y);
        y -= 12;
        const horariosUsados = [...new Map(dias.filter((d) => d.horarioContratual).map((d) => [d.horarioContratual!.codigo, d.horarioContratual!])).values()];
        const descricao = horariosUsados.map((h) => {
          const pares = h.pares.length === 4 ? `${h.pares[0]}-${h.pares[1]} e ${h.pares[2]}-${h.pares[3]}` : `${h.pares[0]}-${h.pares[1]}${h.refeicao ? ` (refeição de ${h.refeicao})` : ""}`;
          return `${pares} (${Math.floor(h.minutos / 60)}h${String(h.minutos % 60).padStart(2, "0")})`;
        }).join("; ") || "-";
        escrever(pagina, "Jornada contratual:", 24, y, 8, negrito); escrever(pagina, descricao.slice(0, 160), 112, y);
        y -= 18;
      } else {
        // Nas páginas seguintes, quem é o trabalhador (a folha pode ser separada).
        escrever(pagina, `${relatorio.nome} · CPF ${formatarCpf(pessoa?.cpf ?? "")}`, 24, y, 8, negrito);
        y -= 16;
      }
      pagina.drawRectangle({ x: 20, y: y - 4, width: largura - 40, height: 15, color: rgb(0.94, 0.93, 0.97) });
      for (const coluna of colunas) escrever(pagina, coluna.titulo, coluna.x, y, 7.5, negrito);
      y -= 15;
    };
    cabecalho(true);
    const porDia = new Map<string, typeof marcacoes>();
    for (const m of marcacoes) {
      const chave = `${m.idColaborador}|${m.data}`;
      porDia.set(chave, [...(porDia.get(chave) ?? []), m]);
    }
    for (const dia of dias) {
      const lista = (porDia.get(`${dia.idColaborador}|${dia.iso}`) ?? []).sort((a, b) => a.quando.localeCompare(b.quando) || a.sequencia - b.sequencia);
      // "(+1)": a marcação é do dia seguinte (saída do turno da noite).
      const textoMarcacoes = lista.map((m) => `${m.quando.slice(11, 16)}${m.quando.slice(0, 10) !== dia.iso ? "(+1)" : ""}${m.fonte === "I" ? " I" : m.tipo === "D" ? " D" : ""}`).join("  ");
      const linhasMarcacao: string[] = [];
      let atual = "";
      for (const parte of textoMarcacoes.split("  ")) {
        if (normal.widthOfTextAtSize(atual + "  " + parte, 8) > 350 && atual) { linhasMarcacao.push(atual); atual = parte; } else atual = atual ? `${atual}  ${parte}` : parte;
      }
      if (atual) linhasMarcacao.push(atual);
      const alturaLinha = Math.max(1, linhasMarcacao.length) * 10 + 3;
      if (y - alturaLinha < 70) { pagina = pdf.addPage([largura, altura]); cabecalho(false); }
      const semana = new Date(`${dia.iso}T12:00:00Z`).getUTCDay();
      const h = dia.horarioContratual;
      escrever(pagina, br(dia.iso), 24, y);
      escrever(pagina, DIA_SEMANA[semana], 78, y);
      escrever(pagina, h ? (h.pares.length === 4 ? `${h.pares[0]}-${h.pares[1]} ${h.pares[2]}-${h.pares[3]}` : `${h.pares[0]}-${h.pares[1]}`) : "-", 106, y);
      (linhasMarcacao.length ? linhasMarcacao : ["-"]).forEach((linha, i) => escrever(pagina, linha, 236, y - i * 10));
      escrever(pagina, hm(dia.total), 600, y);
      escrever(pagina, dia.noturno ? hm(dia.noturno) : "-", 652, y);
      escrever(pagina, hm(dia.carga), 700, y);
      // Dia sem jornada prevista (folga, feriado) com marcações: deixa claro que houve trabalho fora da escala.
      escrever(pagina, dia.situacao || (!h && lista.some((m) => m.tipo !== "D") ? "Sem jornada" : ""), 748, y);
      y -= alturaLinha;
      pagina.drawLine({ start: { x: 20, y: y + 7 }, end: { x: largura - 20, y: y + 7 }, thickness: 0.3, color: rgb(0.85, 0.85, 0.88) });
    }
    const periodo = relatorio.periodo as { feitos: number; previstos: number; saldo: number; faltas: number } | undefined;
    if (y < 110) { pagina = pdf.addPage([largura, altura]); cabecalho(false); }
    const horas = (min: number) => `${min < 0 ? "-" : ""}${Math.floor(Math.abs(min) / 60)}h${String(Math.abs(min) % 60).padStart(2, "0")}`;
    if (periodo) {
      y -= 6;
      escrever(pagina, `Total trabalhado: ${horas(periodo.feitos)}   ·   Previsto: ${horas(periodo.previstos)}   ·   Saldo: ${horas(periodo.saldo)}   ·   Faltas: ${periodo.faltas}`, 24, y, 9, negrito);
      y -= 14;
    }
    // Pessoa reativada: os dias da contratação anterior aparecem acima, com os totais à parte (não somam no atual).
    const anterior = relatorio.periodoAnterior as { feitos: number; previstos: number; saldo: number; faltas: number } | null | undefined;
    if (anterior) {
      escrever(pagina, `Contratação anterior, no mesmo período: trabalhado ${horas(anterior.feitos)} · previsto ${horas(anterior.previstos)} · saldo ${horas(anterior.saldo)} · faltas ${anterior.faltas} (não entra no saldo atual).`, 24, y, 8, normal);
      y -= 12;
    }
    escrever(pagina, "O = marcação registrada no REP-P; I = marcação incluída pela empresa (com motivo); D = marcação desconsiderada pela empresa (com motivo); (+1) = dia seguinte.", 24, y, 7, normal, cinza);
    y -= 10;
    escrever(pagina, "Horas noturnas (22h às 5h) já contadas com a hora reduzida de 52min30s (CLT, art. 73), exceto estágio. Os motivos de cada ajuste estão no AEJ.", 24, y, 7, normal, cinza);
    // Rodapé com página e campo de ciência do trabalhador.
    const paginas = pdf.getPages();
    paginas.forEach((p, i) => {
      escrever(p, `Página ${i + 1} de ${paginas.length}`, largura - 90, 20, 7, normal, cinza);
      if (i === paginas.length - 1) {
        p.drawLine({ start: { x: 24, y: 40 }, end: { x: 260, y: 40 }, thickness: 0.5, color: cinza });
        escrever(p, "Ciência do trabalhador", 24, 30, 7, normal, cinza);
      }
    });
    const nome = `espelho-ponto-${textoPdf(relatorio.nome).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${de}-a-${ate}.pdf`;
    return { nome, pdf: Buffer.from(await pdf.save()) };
  }

  /** Empresa e pessoa de um login do app do ponto (id_colaborador). */
  async vinculoDoColaborador(idColaborador: string) {
    const linha = (await this.db.query<{ id_empresa: string; id_candidato: string }>(
      "select id_empresa, id_candidato from dna_work.colaborador where id_colaborador = $1",
      [idColaborador],
    )).rows[0];
    if (!linha) throw new AppError(404, "COLABORADOR_NAO_ENCONTRADO", "Colaborador não encontrado.");
    return { idEmpresa: linha.id_empresa, idCandidato: linha.id_candidato };
  }

  /** Marcações recentes do colaborador (AFD tipo 7), da mais nova para a mais antiga, para baixar o comprovante. */
  async comprovantes(idColaborador: string) {
    const desde = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date(agoraOficial().getTime() - DIAS_DE_COMPROVANTES * 86_400_000));
    const linhas = (await this.db.query<{ linha: string }>(`
      select linha from dna_work.ponto_afd
      where id_colaborador = $1 and tipo = 7 and data >= $2
      order by data desc, nsr desc
    `, [idColaborador, desde])).rows;
    return {
      dias: DIAS_DE_COMPROVANTES,
      marcacoes: linhas.map(({ linha }) => { const m = lerMarcacao(linha); return { nsr: m.nsr, quando: dataHoraBr(m.marcacao) }; }),
    };
  }

  /**
   * Comprovante de Registro de Ponto do Trabalhador (Portaria 671, arts. 79 e 80): PDF assinado em PAdES com o e-CNPJ
   * da desenvolvedora. Montado na hora a partir da linha gravada no AFD (nada é guardado).
   */
  async comprovantePdf(idColaborador: string, nsr: number) {
    const { certificado, inpi } = this.pronto();
    type Linha = { linha: string; rash: string | null; id_empresa: string; nome: string | null; logradouro: string | null; numero: string | null; complemento: string | null; bairro: string | null; cidade: string | null; uf: string | null; cep: string | null };
    const registro = (await this.db.query<Linha>(`
      select a.linha, a.rash, a.id_empresa, c.nome, e.logradouro, e.numero, e.complemento, e.bairro, e.cidade, e.uf, e.cep
      from dna_work.ponto_afd a
      join dna_work.colaborador col on col.id_colaborador = a.id_colaborador
      join dna_work.candidato c on c.id_candidato = col.id_candidato
      join dna_work.empresa e on e.id_empresa = a.id_empresa
      where a.id_colaborador = $1 and a.nsr = $2 and a.tipo = 7
      order by a.data desc limit 1
    `, [idColaborador, nsr])).rows[0];
    if (!registro) throw new AppError(404, "MARCACAO_NAO_ENCONTRADA", "Marcação não encontrada.");
    const empregador = await this.empregador(registro.id_empresa);
    // Marcação do sistema antigo: data e hora no leiaute (sem segundos) e o hash guardado na coluna rash.
    const m = lerMarcacao(linhaNoLeiaute(7, registro.linha, registro.rash));
    const local = [
      [registro.logradouro, registro.numero].filter(Boolean).join(", "),
      registro.complemento, registro.bairro,
      [registro.cidade, registro.uf].filter(Boolean).join("/"),
      registro.cep ? `CEP ${registro.cep}` : "",
    ].map((parte) => (parte ?? "").trim()).filter(Boolean).join(" - ");
    const itens: Array<[string, string]> = [
      ["NSR", String(m.nsr).padStart(9, "0")],
      ["Empregador", empregador.razao],
      [empregador.documento.length === 14 ? "CNPJ" : "CPF", formatarCnpj(empregador.documento)],
      ["Local", local || "-"],
      ["Trabalhador", (registro.nome ?? "").trim()],
      ["CPF", formatarCpf(m.cpf)],
      ["Data e hora", `${dataHoraBr(m.marcacao)} (horário de Brasília)`],
      ["Registro no INPI", formatarInpi(inpi)],
      ["Hash SHA-256", m.hash || "não disponível (marcação gravada antes da atualização do sistema)"],
    ];

    const pdf = await PDFDocument.create();
    pdf.setTitle("Comprovante de Registro de Ponto do Trabalhador");
    pdf.setProducer("DNA Work - REP-P");
    pdf.setCreator("DNA Work - REP-P");
    const pagina = pdf.addPage([420, 380]);
    const normal = await pdf.embedFont(StandardFonts.Helvetica);
    const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
    const cor = rgb(0.1, 0.08, 0.15);
    // Quebra por largura: o hash de 64 caracteres e endereços longos passam de uma linha.
    const quebrar = (texto: string, largura: number, tamanho: number) => {
      const linhas: string[] = [];
      let atual = "";
      for (const parte of texto.split(/(\s+)/)) {
        const pedacos = normal.widthOfTextAtSize(parte, tamanho) > largura ? parte.match(/.{1,32}/g) ?? [parte] : [parte];
        for (const pedaco of pedacos) {
          if (normal.widthOfTextAtSize(atual + pedaco, tamanho) > largura && atual.trim()) { linhas.push(atual.trim()); atual = ""; }
          atual += pedaco;
        }
      }
      if (atual.trim()) linhas.push(atual.trim());
      return linhas;
    };
    let y = 345;
    pagina.drawText("Comprovante de Registro de Ponto do Trabalhador", { x: 24, y, size: 13, font: negrito, color: cor });
    y -= 30;
    for (const [rotulo, valor] of itens) {
      pagina.drawText(rotulo, { x: 24, y, size: 9, font: negrito, color: cor });
      for (const linha of quebrar(textoPdf(valor), 270, 9)) {
        pagina.drawText(linha, { x: 124, y, size: 9, font: normal, color: cor });
        y -= 13;
      }
      y -= 4;
    }
    pagina.drawText("Documento assinado digitalmente (PAdES, ICP-Brasil) pela desenvolvedora do REP-P.", { x: 24, y: 22, size: 7, font: normal, color: rgb(0.4, 0.4, 0.45) });
    pdflibAddPlaceholder({
      pdfDoc: pdf,
      reason: "Comprovante de Registro de Ponto do Trabalhador (Portaria MTP 671/2021)",
      contactInfo: "",
      name: certificado.nome,
      location: "Brasil",
      subFilter: SUBFILTER_ETSI_CADES_DETACHED,
      signatureLength: 16384,
      appName: "DNA Work REP-P",
    });
    const semAssinatura = Buffer.from(await pdf.save({ useObjectStreams: false }));
    const assinado = await new SignPdf().sign(semAssinatura, new AssinadorPades(certificado));
    return { nome: `comprovante-${String(m.nsr).padStart(9, "0")}.pdf`, pdf: assinado };
  }
}
