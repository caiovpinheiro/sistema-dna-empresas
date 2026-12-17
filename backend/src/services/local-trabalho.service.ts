import type { Pool } from "pg";
import { AppError } from "../lib/errors.js";
import { dataIsoValida } from "../lib/validacao.js";
import { enderecoParaGeocode, localizar } from "../lib/empresa-interno.js";
import { lerCoordenada, localDoDia, type LinhaLocal, type Referencia } from "../lib/local-batida.js";

export type EnderecoLocal = { cep: string; logradouro: string; numero: string; bairro?: string; cidade: string; uf: string };
export type LocalAtual = {
  referencia: Referencia | null;
  endereco: string | null;
  desde: string | null;
  historico: Array<{ desde: string; endereco: string | null; lat: number | null; lng: number | null; criadoPor: string | null }>;
};

type Geocode = typeof localizar;
/** Ponto achado pelo `conferir` e confirmado pela pessoa no mapa. */
export type Conferido = { lat: number; lng: number; endereco: string };

/** O local da empresa toda muda a referência de todos (inclusive a do próprio gestor): só o login da empresa troca. */
export function exigirLoginDaEmpresa(acesso: { limitado: boolean }) {
  if (acesso.limitado) throw new AppError(403, "SEM_PERMISSAO", "Só o login da empresa pode trocar o local de trabalho de todos.");
}

function hojeSp() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

/**
 * Local de trabalho que serve de referência para a localização da batida. Cada troca vale a partir de uma data
 * (`desde`), para a empresa toda (id_colaborador nulo) ou para uma pessoa; linha sem coordenadas = volta ao local de
 * cima (pessoa → empresa → endereço do cadastro). Nada aqui bloqueia batida: é só referência para o aviso.
 */
export class LocalTrabalhoService {
  constructor(
    private readonly db: Pool,
    private readonly googleKey: string,
    private readonly geocode: Geocode = localizar,
    private readonly avisar: (mensagem: string, dados?: Record<string, unknown>) => void = () => undefined,
  ) {}

  /** Todas as trocas da empresa (empresa toda e pessoas), para o relatório escolher o local de cada dia. */
  async historicoDaEmpresa(empresaId: string): Promise<Array<LinhaLocal & { endereco: string | null; criadoPor: string | null }>> {
    const rows = await this.db.query<{ id_colaborador: string | null; desde: string; lat: number | null; lng: number | null; endereco: string | null; criado_por: string | null }>(`
      select id_colaborador, desde, lat, lng, endereco, criado_por
      from dna_work.ponto_local_trabalho
      where id_empresa = $1
      order by desde, id
    `, [empresaId]);
    return rows.rows.map((linha) => ({
      idColaborador: linha.id_colaborador,
      desde: linha.desde,
      lat: linha.lat === null ? null : Number(linha.lat),
      lng: linha.lng === null ? null : Number(linha.lng),
      endereco: linha.endereco,
      criadoPor: linha.criado_por,
    }));
  }

  /** Coordenadas do cadastro da empresa (geradas pelo Google no cadastro). Null quando não tem. */
  async cadastroDaEmpresa(empresaId: string): Promise<{ lat: number; lng: number; endereco: string | null } | null> {
    const rows = await this.db.query<{ lat: string | null; lng: string | null; logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null; cep: string | null }>(
      "select lat::text, lng::text, logradouro, numero, bairro, cidade, uf, cep from dna_work.empresa where id_empresa = $1",
      [empresaId],
    );
    const linha = rows.rows[0];
    const coord = linha ? lerCoordenada(linha.lat, linha.lng) : null;
    if (!linha || !coord) return null;
    return { lat: coord.lat, lng: coord.lng, endereco: enderecoParaGeocode(linha).replace(/, Brasil$/, "") || null };
  }

  /** id_colaborador da passagem atual da pessoa (a ficha do portal usa o id_candidato). */
  async idColaboradorDe(empresaId: string, idCandidato: string): Promise<string> {
    const rows = await this.db.query<{ id_colaborador: string }>(`
      select id_colaborador from dna_work.colaborador
      where id_candidato = $1 and id_empresa = $2
      order by case when status_colaborador = 1 then 0 else 1 end, data_cadastro desc nulls last
      limit 1
    `, [idCandidato, empresaId]);
    const id = rows.rows[0]?.id_colaborador;
    if (!id) throw new AppError(404, "COLABORADOR_NAO_ENCONTRADO", "Colaborador não encontrado nesta empresa.");
    return id;
  }

  /** Local que vale hoje e as trocas (da empresa toda, ou só desta pessoa quando idColaborador vem). */
  async atual(empresaId: string, idColaborador: string | null): Promise<LocalAtual> {
    const [historico, cadastro] = await Promise.all([this.historicoDaEmpresa(empresaId), this.cadastroDaEmpresa(empresaId)]);
    const hoje = hojeSp();
    // Sem pessoa: a regra da empresa toda (um id que não existe não acha linha própria).
    const referencia = localDoDia(historico, idColaborador ?? "\u0000", hoje, cadastro);
    const daOrigem = historico
      .filter((linha) => linha.desde <= hoje && (referencia?.origem === "colaborador" ? linha.idColaborador === idColaborador : linha.idColaborador === null))
      .at(-1);
    const endereco = referencia?.origem === "cadastro" ? cadastro?.endereco ?? null : daOrigem?.endereco ?? null;
    return {
      referencia,
      endereco,
      desde: referencia?.origem === "cadastro" ? null : daOrigem?.desde ?? null,
      historico: historico
        .filter((linha) => linha.idColaborador === idColaborador)
        .map((linha) => ({ desde: linha.desde, endereco: linha.endereco, lat: linha.lat, lng: linha.lng, criadoPor: linha.criadoPor }))
        .reverse(),
    };
  }

  /** Acha o endereço no Google sem salvar, para a pessoa conferir no mapa. */
  async conferir(endereco: EnderecoLocal): Promise<Conferido> {
    const cep = String(endereco.cep ?? "").replace(/\D/g, "");
    const texto = enderecoParaGeocode(endereco);
    if (cep.length !== 8 && !texto) {
      throw new AppError(422, "ENDERECO_INCOMPLETO", "Informe o CEP ou o endereço completo (rua, número, cidade e UF).");
    }
    const achado = await this.geocode(this.googleKey, { ...endereco, cep });
    if (!achado.ponto && achado.motivo && achado.motivo !== "Google não localizou o endereço") {
      // Sem chave do Google ou falha de rede: o endereço pode estar certo, não adianta a pessoa redigitar.
      this.avisar("Local de trabalho: não foi possível consultar o mapa", { motivo: achado.motivo });
      throw new AppError(422, "MAPA_INDISPONIVEL", "Não foi possível consultar o mapa agora. Tente de novo em alguns minutos.");
    }
    if (!achado.ponto) {
      throw new AppError(422, "LOCAL_NAO_ENCONTRADO", "Não encontramos esse endereço no mapa. Confira a rua, o número e o CEP.");
    }
    return { lat: achado.ponto.lat, lng: achado.ponto.lng, endereco: (texto || `CEP ${endereco.cep}`).replace(/, Brasil$/, "") };
  }

  /**
   * Troca o local a partir de `desde` (padrão hoje), gravando o ponto que a pessoa já conferiu no mapa (`conferir`), sem
   * consultar o Google de novo. `local` nulo = deixa de ter local próprio: a pessoa volta ao da empresa e a empresa volta
   * ao endereço do cadastro.
   */
  async definir(empresaId: string, idColaborador: string | null, entrada: { local: Conferido | null; desde?: string }, autor: string): Promise<LocalAtual> {
    const desde = dataIsoValida(entrada.desde) ?? hojeSp();
    const achado = entrada.local;
    await this.db.query(`
      insert into dna_work.ponto_local_trabalho (id_empresa, id_colaborador, desde, endereco, lat, lng, criado_por)
      values ($1, $2, $3, $4, $5, $6, $7)
    `, [empresaId, idColaborador, desde, achado?.endereco ?? null, achado?.lat ?? null, achado?.lng ?? null, autor]);
    return this.atual(empresaId, idColaborador);
  }
}
