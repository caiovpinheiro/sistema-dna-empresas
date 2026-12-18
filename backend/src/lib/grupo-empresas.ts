import { AppError } from "./errors.js";
import { UFS, cnpjValido, emailValido, formatarCnpj, somenteDigitos, textoBruto } from "./cadastro-texto.js";

/**
 * Grupo de empresas: um login ligado a várias empresas (dna_work.vinculo_empresa_usuario) vê tudo de todas, direto,
 * sem escolher. As listas juntam as empresas e marcam de qual é cada linha; o registro aberto por id é procurado em
 * cada empresa do login. A empresa ativa (a do seletor) continua valendo para configurações e arquivos por CNPJ (AFD).
 */
export type EmpresaDoGrupo = { id: string; nome: string };

/** Empresas do login com a ativa primeiro (é onde o registro costuma estar e o que vale para empates). */
export function ordemDoGrupo<T extends EmpresaDoGrupo>(empresas: T[], ativa: string): T[] {
  return [...empresas.filter((empresa) => empresa.id === ativa), ...empresas.filter((empresa) => empresa.id !== ativa)];
}

/**
 * Lista de todas as empresas do login. Com uma empresa só, devolve como veio (as telas ficam iguais a antes); com
 * grupo, cada linha ganha `empresa` (nome) e `empresaId`, e a lista é reordenada por `ordenar` quando vier.
 */
export async function juntarEmpresas<T extends object>(
  empresas: EmpresaDoGrupo[],
  ativa: string,
  buscar: (empresaId: string) => Promise<T[]>,
  ordenar?: (a: T, b: T) => number,
): Promise<Array<T | (T & { empresa: string; empresaId: string })>> {
  if (empresas.length <= 1) return buscar(empresas[0]?.id ?? ativa);
  const partes = await Promise.all(ordemDoGrupo(empresas, ativa).map(async (empresa) =>
    (await buscar(empresa.id)).map((linha) => ({ ...linha, empresa: empresa.nome, empresaId: empresa.id }))));
  const todas = partes.flat();
  return ordenar ? todas.sort(ordenar) : todas;
}

/**
 * Faz a ação na empresa dona do registro: tenta a ativa e depois as outras do login, passando adiante só quando a
 * resposta é 404 (o registro não é daquela empresa). Qualquer outro erro é da empresa certa e volta na hora.
 */
export async function emQualquerEmpresa<T>(empresas: EmpresaDoGrupo[], ativa: string, fazer: (empresaId: string) => Promise<T>): Promise<T> {
  const ordem = ordemDoGrupo(empresas, ativa);
  if (!ordem.length) return fazer(ativa);
  let naoAchou: unknown = null;
  for (const empresa of ordem) {
    try {
      return await fazer(empresa.id);
    } catch (erro) {
      if (!(erro instanceof AppError) || erro.statusCode !== 404) throw erro;
      naoAchou = erro;
    }
  }
  throw naoAchou;
}

export type NovaEmpresa = {
  razao: string; fantasia: string; cnpj: string; cnpjDigitos: string; email: string; telefone: string; responsavel: string;
  cep: string; logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string;
};

/**
 * Tamanho máximo de cada campo: o das colunas de dna_work.empresa (numero varchar(10), bairro 50...). Passar disso dava
 * erro interno no banco; aqui vira o erro do campo. Telefone fica em 30 (a coluna aceita mais, mas não precisa).
 */
export const LIMITES = {
  razao: 255, fantasia: 255, email: 255, telefone: 30, responsavel: 150, logradouro: 255, numero: 10, complemento: 100, bairro: 50, cidade: 100,
} as const;

/** Empresa nova do grupo, cadastrada pelo login que já existe (sem criar outro acesso nem abrir vaga). */
export function validarNovaEmpresa(body: unknown): { dados: NovaEmpresa | null; erros: Record<string, string> } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const erros: Record<string, string> = {};
  const texto = (chave: string) => {
    const valor = b[chave];
    if (valor !== undefined && valor !== null && typeof valor !== "string" && typeof valor !== "number") {
      erros[chave] = "Preencha com texto.";
      return "";
    }
    const limpo = textoBruto(valor);
    // \uFFFD: o texto chegou fora de UTF-8 e um caractere se perdeu ("S\uFFFDo Paulo"). Gravar assim estragaria o nome.
    if (limpo.includes("\uFFFD")) erros[chave] = "Tem um caractere que não foi lido direito. Digite de novo.";
    const limite = LIMITES[chave as keyof typeof LIMITES];
    if (limite && limpo.length > limite) erros[chave] = `Use até ${limite} caracteres.`;
    return limpo;
  };
  const razao = texto("razao");
  const cnpjBruto = texto("cnpj");
  const cnpjDigitos = somenteDigitos(cnpjBruto);
  const cepBruto = texto("cep");
  const cep = somenteDigitos(cepBruto);
  const email = texto("email").toLowerCase();
  const uf = texto("uf").toUpperCase();
  const dados: NovaEmpresa = {
    razao, fantasia: texto("fantasia") || razao, cnpj: formatarCnpj(cnpjDigitos), cnpjDigitos, email, telefone: texto("telefone"),
    responsavel: texto("responsavel"), cep: cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : cep, logradouro: texto("logradouro"),
    numero: texto("numero"), complemento: texto("complemento"), bairro: texto("bairro"), cidade: texto("cidade"), uf,
  };
  if (!erros.razao && razao.length < 3) erros.razao = "Informe a razão social.";
  // Só números e a pontuação do CNPJ; letras ou outros sinais no meio recusam (antes eram gravados como vieram).
  if (!erros.cnpj) {
    if (/[^\d./\-\s]/.test(cnpjBruto) || cnpjDigitos.length !== 14) erros.cnpj = "Informe o CNPJ com 14 números.";
    else if (!cnpjValido(cnpjDigitos)) erros.cnpj = "Este CNPJ não existe: confira os números.";
  }
  if (!erros.email && email && !emailValido(email)) erros.email = "Confira o e-mail.";
  if (!erros.cep && (/[^\d.\-\s]/.test(cepBruto) || cep.length !== 8 || /^(\d)\1{7}$/.test(cep))) erros.cep = "Informe o CEP com 8 números.";
  if (!erros.logradouro && !dados.logradouro) erros.logradouro = "Informe a rua.";
  if (!erros.bairro && !dados.bairro) erros.bairro = "Informe o bairro.";
  if (!erros.cidade && !dados.cidade) erros.cidade = "Informe a cidade.";
  if (!erros.uf && !UFS.has(uf)) erros.uf = "Informe a UF com a sigla do estado (ex.: SP).";
  return Object.keys(erros).length ? { dados: null, erros } : { dados, erros };
}

export type LinhaDaEmpresa = Partial<Record<
  "razao_social" | "nome_fantasia" | "cnpj" | "email" | "telefone" | "responsavel" | "cep" | "logradouro" | "numero" | "complemento" | "bairro" | "cidade" | "uf",
  string | null
>>;

/**
 * Dados de uma empresa já gravada, no formato do formulário, e os campos que faltam para o cadastro ficar completo
 * (os cadastros antigos de filial só tinham nome, CNPJ, e-mail e cidade). A tela abre o formulário já preenchido.
 */
export function fichaDaEmpresa(linha: LinhaDaEmpresa) {
  const valor = (chave: keyof LinhaDaEmpresa) => (linha[chave] ?? "").trim();
  const dados = {
    razao: valor("razao_social"), fantasia: valor("nome_fantasia"), cnpj: valor("cnpj"), email: valor("email"), telefone: valor("telefone"),
    responsavel: valor("responsavel"), cep: valor("cep"), logradouro: valor("logradouro"), numero: valor("numero"), complemento: valor("complemento"),
    bairro: valor("bairro"), cidade: valor("cidade"), uf: valor("uf"),
  };
  const { erros } = validarNovaEmpresa(dados);
  return { dados, faltando: Object.keys(erros), erros };
}

/**
 * Empresa já ligada ao acesso, com CNPJ válido, não troca de CNPJ pela edição: ele identifica o empregador no AFD do ponto,
 * nas notas e nos boletos, e trocar misturaria registros de dois empregadores. Cadastro antigo ou CNPJ inválido pode corrigir.
 */
export function cnpjTravado({ cnpjAtual, cnpjNovo, ligada }: { cnpjAtual: string | null; cnpjNovo: string; ligada: boolean }) {
  const atual = somenteDigitos(cnpjAtual ?? "");
  return ligada && cnpjValido(atual) && atual !== somenteDigitos(cnpjNovo);
}

type Empregador = Partial<Record<"razao_social" | "nome_fantasia" | "logradouro" | "numero" | "bairro" | "cidade" | "uf", string | null>>;

/** O que vai no registro tipo 2 do AFD (gravarEmpregador): razão social (ou fantasia, sem ela) e o local. */
function identificacaoNoAfd(e: Empregador) {
  const t = (valor: string | null | undefined) => textoBruto(valor);
  const local = [[t(e.logradouro), t(e.numero)].filter(Boolean).join(" "), t(e.bairro), t(e.cidade), t(e.uf)].filter(Boolean).join(" ");
  return `${t(e.razao_social) || t(e.nome_fantasia)}|${local}`;
}

/** Mudou o que identifica o empregador no AFD? Aí a edição grava um tipo 2 novo (o que já foi gravado não se altera). */
export function empregadorMudou(antes: Empregador, depois: Empregador) {
  return identificacaoNoAfd(antes) !== identificacaoNoAfd(depois);
}
