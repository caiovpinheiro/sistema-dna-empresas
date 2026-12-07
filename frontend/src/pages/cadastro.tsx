import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type SetStateAction } from "react";
import { Link } from "react-router-dom";
import { ApiError, api } from "../lib/api";
import { botao } from "../components/ui";
import { CheckSucesso, TextoDesfoque } from "../components/sucesso-animado";
import { DnaWorkLogo } from "../components/dna-work-logo";
import { EditorACombinar, EditorDias, EscolhaDoHorario, aCombinarInicial, aCombinarValido, corpoACombinar, corpoDosDias as corpoDaEscala, erroACombinar, estadoInicial, regrasDaLei, resumoACombinar, resumoDosDias, type ACombinar, type Dia, type DiaForm } from "./jornadas";

type Modalidade = "clt" | "estagio";
type BlocoTermo = { antes?: string; rotulo?: string; texto: string; item?: boolean };
type SecaoTermo = { titulo: string; grupo: string | null; blocos: BlocoTermo[] };
const POLITICA_DE_PRIVACIDADE = "https://dnawork.ai/politica-de-privacidade";
type Termos = {
  versao: string;
  titulo: string;
  aviso: string;
  secoes: SecaoTermo[];
  modalidades: Record<Modalidade, { titulo: string; itens: string[] }>;
};
type Consulta = {
  existe: boolean;
  consulta: boolean;
  cnpj: string;
  razao: string;
  fantasia: string;
  telefone: string;
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
};
type EnderecoCep = { cep: string; logradouro: string; bairro: string; cidade: string; uf: string };
const CAMPOS_CEP = ["logradouro", "bairro", "cidade", "uf"] as const;
type Conclusao = {
  email: string;
  senha: string;
  comprovante: string;
  aceitoEm: string;
  versao: string;
};

type Formulario = {
  cnpj: string;
  razao: string;
  fantasia: string;
  telefone: string;
  nome: string;
  cargo: string;
  email: string;
  telefoneResponsavel: string;
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  modalidade: Modalidade;
  vaga: string;
  quantidade: string;
  salario: string;
  beneficios: string;
  /** Jornada e escala: os mesmos dias e horários da tela Jornadas do portal; vira a primeira jornada da empresa. */
  escala: Record<Dia, DiaForm>;
  /** Horário a combinar: só os dias (de `escala`), as horas por dia e o intervalo; não vira jornada do ponto. */
  combinar: ACombinar;
  endereco: string;
  cidadevaga: string;
  ufvaga: string;
  atividades: string;
  termos: boolean;
  poderes: boolean;
  website: string;
};

const VAZIO: Formulario = {
  cnpj: "", razao: "", fantasia: "", telefone: "", nome: "", cargo: "", email: "", telefoneResponsavel: "",
  cep: "", logradouro: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "",
  modalidade: "clt", vaga: "", quantidade: "1", salario: "", beneficios: "", escala: estadoInicial("2"), combinar: aCombinarInicial("2"), endereco: "",
  cidadevaga: "", ufvaga: "", atividades: "", termos: false, poderes: false, website: "",
};

/** "SA" tem 2 letras mas não é estado: a mensagem diz o que está errado de fato. */
function mensagemUf(valor: string) {
  const uf = valor.trim().toUpperCase();
  return uf.length === 2 ? `${uf} não é a sigla de um estado. Use, por exemplo, SP, RJ ou MG.` : "Informe a sigla do estado com 2 letras, como SP.";
}

const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"];
const ETAPAS = ["Sua empresa", "Primeira vaga", "Aceite dos termos"];
const CAMPOS_EMPRESA = ["razao", "fantasia", "telefone", "cep", "logradouro", "numero", "complemento", "bairro", "cidade", "uf"] as const;

// "pendente": só o CNPJ aparece. "encontrado": a Receita devolveu os dados e mostramos um resumo.
// "manual": a consulta não achou a empresa (ou a pessoa quis corrigir) e todos os campos aparecem.
type ModoEmpresa = "pendente" | "encontrado" | "manual";

/**
 * Rascunho do cadastro neste navegador (localStorage), para recarregar a página sem perder o que foi digitado.
 * Fica 3 dias; sai ao concluir ou em "Começar do zero". Os aceites (termos e poderes) não são guardados: a pessoa
 * marca de novo, e o campo-isca contra robôs também não.
 */
const CHAVE_RASCUNHO = "dna-cadastro-rascunho";
const VALIDADE_RASCUNHO = 3 * 24 * 60 * 60 * 1000;
type Rascunho = { v: 1; salvoEm: number; form: Formulario; etapa: number; modoEmpresa: ModoEmpresa; faltando: string[]; mesmoEndereco: boolean; existe: boolean };

function lerRascunho(): Rascunho | null {
  try {
    const bruto = window.localStorage.getItem(CHAVE_RASCUNHO);
    if (!bruto) return null;
    const rascunho = JSON.parse(bruto) as Rascunho;
    if (rascunho?.v !== 1 || !rascunho.form || Date.now() - rascunho.salvoEm > VALIDADE_RASCUNHO) {
      window.localStorage.removeItem(CHAVE_RASCUNHO);
      return null;
    }
    const form = { ...VAZIO, ...rascunho.form, termos: false, poderes: false, website: "" };
    form.combinar = aCombinarValido(form.combinar, form.modalidade === "estagio" ? "1" : "2");
    return { ...rascunho, form, etapa: Math.min(Math.max(rascunho.etapa, 1), 3) };
  } catch {
    return null;
  }
}

function apagarRascunho() {
  try { window.localStorage.removeItem(CHAVE_RASCUNHO); } catch { /* navegador sem armazenamento: nada a apagar */ }
}

function digitos(valor: string, maximo: number) {
  return valor.replace(/\D/g, "").slice(0, maximo);
}

function mascaraCnpj(valor: string) {
  return digitos(valor, 14)
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

function mascaraTelefone(valor: string) {
  const d = digitos(valor, 11);
  if (d.length <= 10) return d.replace(/^(\d{2})(\d)/, "($1) $2").replace(/(\d{4})(\d)/, "$1-$2");
  return d.replace(/^(\d{2})(\d)/, "($1) $2").replace(/(\d{5})(\d)/, "$1-$2");
}

function mascaraCep(valor: string) {
  return digitos(valor, 8).replace(/^(\d{5})(\d)/, "$1-$2");
}

function texto(valor: string, maximo: number) {
  return valor.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maximo);
}

function cnpjValido(valor: string) {
  const d = digitos(valor, 14);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const digito = (base: string, pesos: number[]) => {
    const soma = base.split("").reduce((total, numero, indice) => total + Number(numero) * pesos[indice], 0);
    return soma % 11 < 2 ? 0 : 11 - (soma % 11);
  };
  const primeiro = digito(d.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const segundo = digito(d.slice(0, 12) + primeiro, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d.endsWith(`${primeiro}${segundo}`);
}

function emailValido(valor: string) {
  if (valor.length < 6 || valor.length > 255 || (valor.match(/@/g) ?? []).length !== 1) return false;
  const [local, dominio] = valor.split("@");
  if (!local || !dominio || local.startsWith(".") || local.endsWith(".") || dominio.startsWith(".") || dominio.endsWith(".")) return false;
  return /^[A-Za-z0-9._%+-]+$/.test(local) && /^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(dominio);
}

function telefoneValido(valor: string) {
  const total = digitos(valor, 11).length;
  return total === 10 || total === 11;
}

/** Número bem escrito mas grande demais (mais de 7 dígitos antes da vírgula) recebe uma mensagem própria. */
function mensagemSalario(valor: string) {
  const inteiro = valor.split(",")[0].replace(/\./g, "");
  if (/^\d+$/.test(inteiro) && inteiro.replace(/^0+/, "").length > 7) {
    return "Valor alto demais (o máximo é 9.999.999,00). Confira o número; os centavos vão depois da vírgula, como 1.850,00.";
  }
  return "Informe o salário ou a bolsa apenas com números, como 1.850,00.";
}

function salarioValido(valor: string) {
  return /^(\d{1,3}(\.\d{3})+|\d{1,7})(,\d{2})?$/.test(valor);
}

function errosDoFormulario(form: Formulario, etapa: number): Record<string, string> {
  const erros: Record<string, string> = {};
  const por = (chave: string, mensagem: string) => {
    erros[chave] = mensagem;
  };
  if (etapa === 1 || etapa === 3) {
    if (!cnpjValido(form.cnpj)) por("cnpj", "Informe um CNPJ válido com 14 números.");
    if (texto(form.razao, 255).trim().length < 2) por("razao", "Informe a razão social.");
    if (!telefoneValido(form.telefone)) por("telefone", "Informe o telefone comercial com DDD e 10 ou 11 números.");
    if (texto(form.nome, 150).trim().length < 5 || !form.nome.trim().includes(" ")) por("nome", "Informe o nome e o sobrenome do responsável.");
    if (texto(form.cargo, 80).trim().length < 2) por("cargo", "Informe o cargo do responsável.");
    if (!form.email.includes("@")) por("email", "O e-mail precisa ter @.");
    else if (!emailValido(form.email.trim().toLowerCase())) por("email", "Informe um e-mail válido, como nome@empresa.com.br.");
    if (!telefoneValido(form.telefoneResponsavel)) por("telefoneResponsavel", "Informe o telefone do responsável com DDD e 10 ou 11 números.");
    if (digitos(form.cep, 8).length !== 8) por("cep", "Informe o CEP com 8 números.");
    if (texto(form.logradouro, 255).trim().length < 2) por("logradouro", "Informe o logradouro.");
    if (!/^[0-9A-Za-z/-]{1,10}$/.test(form.numero.trim())) por("numero", "Informe o número com até 10 caracteres, ou S/N.");
    if (texto(form.bairro, 50).trim().length < 2) por("bairro", "Informe o bairro com até 50 caracteres.");
    if (texto(form.cidade, 100).trim().length < 2) por("cidade", "Informe a cidade.");
    if (!UFS.includes(form.uf.toUpperCase())) por("uf", mensagemUf(form.uf));
  }
  if (etapa === 2 || etapa === 3) {
    if (form.modalidade !== "clt" && form.modalidade !== "estagio") por("modalidade", "Escolha CLT ou estágio.");
    if (texto(form.vaga, 180).trim().length < 2) por("vaga", "Informe o cargo da vaga.");
    if (!/^\d{1,3}$/.test(form.quantidade) || Number(form.quantidade) < 1 || Number(form.quantidade) > 999) por("quantidade", "Informe a quantidade de 1 a 999.");
    if (!salarioValido(form.salario.trim())) por("salario", mensagemSalario(form.salario.trim()));
    const lei = regrasDaLei(form.modalidade === "estagio" ? "1" : "2", form.escala);
    const combinar = form.combinar.ativo ? erroACombinar(form.modalidade === "estagio" ? "1" : "2", form.escala, form.combinar) : "";
    if (form.combinar.ativo) { if (combinar) por("escala", combinar); }
    else if (!Object.values(form.escala).some((dia) => dia.trabalha)) por("escala", "Marque pelo menos um dia de trabalho.");
    else if (Object.values(form.escala).some((dia) => dia.trabalha && (!dia.entrada || !dia.saida))) por("escala", "Informe a entrada e a saída de cada dia de trabalho.");
    else if (lei.erros.length) por("escala", lei.erros[0]);
    if (texto(form.endereco, 255).trim().length < 3) por("endereco", "Informe o endereço de trabalho com até 255 caracteres.");
    if (texto(form.cidadevaga, 100).trim().length < 2) por("cidadevaga", "Informe a cidade da vaga.");
    if (!UFS.includes(form.ufvaga.toUpperCase())) por("ufvaga", mensagemUf(form.ufvaga));
    if (texto(form.atividades, 2000).trim().length < 10) por("atividades", "Descreva as atividades em pelo menos 10 caracteres.");
  }
  if (etapa === 3) {
    if (!form.termos) por("termos", "Leia e aceite os termos para concluir.");
    if (!form.poderes) por("poderes", "Confirme que você pode representar a empresa.");
  }
  return erros;
}

function mesclarConsulta(atual: Formulario, dados: Consulta): Formulario {
  return {
    ...atual,
    cnpj: dados.cnpj || atual.cnpj,
    razao: dados.razao || atual.razao,
    fantasia: dados.fantasia || atual.fantasia,
    telefone: dados.telefone ? mascaraTelefone(dados.telefone) : atual.telefone,
    cep: dados.cep || atual.cep,
    logradouro: dados.logradouro || atual.logradouro,
    numero: dados.numero || atual.numero,
    complemento: dados.complemento || atual.complemento,
    bairro: dados.bairro || atual.bairro,
    cidade: dados.cidade || atual.cidade,
    uf: dados.uf || atual.uf,
  };
}

function prontidao(form: Formulario, etapa: number) {
  const chaves = etapa === 1
    ? ["cnpj", "razao", "telefone", "nome", "cargo", "email", "telefoneResponsavel", "cep", "logradouro", "numero", "bairro", "cidade", "uf"]
    : etapa === 2
      ? ["vaga", "quantidade", "salario", "escala", "endereco", "cidadevaga", "ufvaga", "atividades"]
      : ["termos", "poderes"];
  const erros = errosDoFormulario(form, etapa);
  const prontos = chaves.filter((chave) => !erros[chave]).length;
  return { prontos, total: chaves.length, percentual: Math.round((prontos / chaves.length) * 100) };
}

export function CadastroPage() {
  const [rascunho] = useState(lerRascunho);
  const [restaurado, setRestaurado] = useState(Boolean(rascunho));
  const [form, setForm] = useState<Formulario>(rascunho?.form ?? VAZIO);
  const [etapa, setEtapa] = useState(rascunho?.etapa ?? 1);
  const [saindo, setSaindo] = useState(false);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [aviso, setAviso] = useState("");
  const [existe, setExiste] = useState(rascunho?.existe ?? false);
  const [consultando, setConsultando] = useState(false);
  const [modoEmpresa, setModoEmpresa] = useState<ModoEmpresa>(rascunho?.modoEmpresa ?? "pendente");
  const [faltando, setFaltando] = useState<string[]>(rascunho?.faltando ?? []);
  const cnpjAtual = useRef("");
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [avisoCep, setAvisoCep] = useState("");
  const cepAtual = useRef("");
  // O que o último CEP preencheu: só esses valores (ou campos vazios) são trocados quando o CEP muda.
  const preenchidoPeloCep = useRef<Partial<Record<(typeof CAMPOS_CEP)[number], string>>>({});
  const [enviando, setEnviando] = useState(false);
  const [termos, setTermos] = useState<Termos | null>(null);
  const [modal, setModal] = useState(false);
  const [mesmoEndereco, setMesmoEndereco] = useState(rascunho?.mesmoEndereco ?? false);
  const [conclusao, setConclusao] = useState<Conclusao | null>(null);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    void api<Termos>("/api/v1/publico/cadastro/termos").then((resposta) => setTermos(resposta.data)).catch(() => setAviso("Não foi possível carregar os termos. Recarregue a página."));
  }, []);

  // Guarda o rascunho meio segundo depois da última mudança (não a cada tecla). Depois de concluir, não guarda mais.
  useEffect(() => {
    if (etapa === 4) return;
    const tempo = window.setTimeout(() => {
      try {
        const { termos: _t, poderes: _p, website: _w, ...resto } = form;
        const guardado = { ...VAZIO, ...resto };
        // Nada preenchido ainda (ou acabou de clicar em "Começar do zero"): não há o que recuperar.
        if (etapa === 1 && JSON.stringify(guardado) === JSON.stringify(VAZIO)) {
          window.localStorage.removeItem(CHAVE_RASCUNHO);
          return;
        }
        const rascunho: Rascunho = { v: 1, salvoEm: Date.now(), form: guardado, etapa, modoEmpresa, faltando, mesmoEndereco, existe };
        window.localStorage.setItem(CHAVE_RASCUNHO, JSON.stringify(rascunho));
      } catch { /* modo privado ou armazenamento cheio: o cadastro segue sem rascunho */ }
    }, 500);
    return () => window.clearTimeout(tempo);
  }, [form, etapa, modoEmpresa, faltando, mesmoEndereco, existe]);

  function comecarDoZero() {
    apagarRascunho();
    setForm(VAZIO);
    setEtapa(1);
    setExiste(false);
    setModoEmpresa("pendente");
    setFaltando([]);
    setMesmoEndereco(false);
    setErros({});
    setAviso("");
    setRestaurado(false);
    cnpjAtual.current = "";
  }

  useEffect(() => {
    if (!modal) return;
    const fechar = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModal(false);
    };
    window.addEventListener("keydown", fechar);
    return () => window.removeEventListener("keydown", fechar);
  }, [modal]);

  const atual = prontidao(form, Math.min(etapa, 3));
  const geral = etapa === 4 ? 100 : Math.round(((etapa - 1) + atual.percentual / 100) / 3 * 100);
  const condicoes = termos?.modalidades[form.modalidade];

  const mostrar = (chave: string) => modoEmpresa === "manual" || (modoEmpresa === "encontrado" && faltando.includes(chave));
  const camposVisiveis = CAMPOS_EMPRESA.some(mostrar);

  const enderecoEmpresa = useMemo(() => {
    const base = [form.logradouro.trim(), form.numero.trim()].filter(Boolean).join(", ");
    return [base, form.bairro.trim()].filter(Boolean).join(" - ");
  }, [form.logradouro, form.numero, form.bairro]);

  // Trocar CLT/estágio leva os horários para o padrão da modalidade (estágio: 6h corridas), como na tela Jornadas.
  function trocarModalidade(modalidade: Modalidade) {
    if (modalidade === form.modalidade) return;
    definir("modalidade", modalidade);
    definir("escala", estadoInicial(modalidade === "estagio" ? "1" : "2"));
    definir("combinar", { ...aCombinarInicial(modalidade === "estagio" ? "1" : "2"), ativo: form.combinar.ativo });
  }

  const definirCombinar = (combinar: ACombinar) => {
    setForm((atual) => ({ ...atual, combinar }));
    setErros((atual) => {
      if (!atual.escala) return atual;
      const proximo = { ...atual };
      delete proximo.escala;
      return proximo;
    });
  };
  const resumoDaJornada = form.combinar.ativo ? resumoACombinar(form.escala, form.combinar) : resumoDosDias(form.escala);

  const definirEscala = (valor: SetStateAction<Record<Dia, DiaForm>>) => {
    setForm((atual) => ({ ...atual, escala: typeof valor === "function" ? valor(atual.escala) : valor }));
    setErros((atual) => {
      if (!atual.escala) return atual;
      const proximo = { ...atual };
      delete proximo.escala;
      return proximo;
    });
  };

  function definir<K extends keyof Formulario>(chave: K, valor: Formulario[K]) {
    setForm((atual) => ({ ...atual, [chave]: valor }));
    setErros((atual) => {
      if (!atual[chave as string]) return atual;
      const proximo = { ...atual };
      delete proximo[chave as string];
      return proximo;
    });
  }

  function ir(proxima: number) {
    const reduzido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduzido) {
      setEtapa(proxima);
      return;
    }
    setSaindo(true);
    window.setTimeout(() => {
      setEtapa(proxima);
      setSaindo(false);
    }, 165);
  }

  function trocarCnpj(valor: string) {
    const mascarado = mascaraCnpj(valor);
    if (digitos(mascarado, 14) === digitos(form.cnpj, 14)) {
      definir("cnpj", mascarado);
      return;
    }
    // CNPJ novo: some com os dados da consulta anterior e volta a mostrar só o CNPJ.
    setExiste(false);
    setModoEmpresa("pendente");
    setFaltando([]);
    setAviso("");
    setForm((atual) => ({ ...atual, ...Object.fromEntries(CAMPOS_EMPRESA.map((chave) => [chave, ""])), cnpj: mascarado }));
    setErros({});
    cnpjAtual.current = digitos(mascarado, 14);
    if (cnpjValido(mascarado)) void consultar(mascarado);
  }

  async function consultar(cnpj = form.cnpj) {
    setAviso("");
    if (!cnpjValido(cnpj)) {
      setErros((atual) => ({ ...atual, cnpj: "Informe um CNPJ válido com 14 números." }));
      return;
    }
    setConsultando(true);
    try {
      const resposta = await api<Consulta>(`/api/v1/publico/cadastro/cnpj/${digitos(cnpj, 14)}`);
      const dados = resposta.data;
      // A pessoa pode ter mudado o CNPJ enquanto a consulta rodava.
      if (cnpjAtual.current !== digitos(cnpj, 14)) return;
      setForm((atual) => mesclarConsulta(atual, dados));
      setExiste(dados.existe);
      if (dados.existe) {
        setModoEmpresa("pendente");
        setAviso("Este CNPJ já está cadastrado. Use o acesso do portal ou fale com a DNA Work.");
        return;
      }
      if (dados.consulta && dados.razao) {
        // Os campos da empresa ficam vazios enquanto só o CNPJ aparece, então basta validar o que veio da consulta.
        const errosEmpresa = errosDoFormulario(mesclarConsulta(VAZIO, dados), 1);
        setFaltando(CAMPOS_EMPRESA.filter((chave) => errosEmpresa[chave]));
        setModoEmpresa("encontrado");
      } else {
        setModoEmpresa("manual");
        setAviso(dados.consulta
          ? "Não encontramos este CNPJ na Receita. Preencha os dados da empresa abaixo."
          : "Não foi possível consultar este CNPJ agora. Preencha os dados da empresa abaixo.");
      }
    } catch (error) {
      setModoEmpresa("manual");
      setAviso(error instanceof ApiError ? error.message : "Não foi possível consultar o CNPJ. Preencha os dados da empresa abaixo.");
    } finally {
      setConsultando(false);
    }
  }

  function trocarCep(valor: string) {
    const mascarado = mascaraCep(valor);
    definir("cep", mascarado);
    const cep = digitos(mascarado, 8);
    setAvisoCep("");
    if (cep.length !== 8) {
      cepAtual.current = "";
      return;
    }
    if (cep === cepAtual.current) return;
    cepAtual.current = cep;
    void buscarCep(cep);
  }

  async function buscarCep(cep: string) {
    setBuscandoCep(true);
    try {
      const resposta = await api<EnderecoCep>(`/api/v1/publico/cadastro/cep/${cep}`);
      // A pessoa pode ter mudado o CEP enquanto a busca rodava.
      if (cepAtual.current !== cep) return;
      const dados = resposta.data;
      const anterior = preenchidoPeloCep.current;
      setForm((atual) => {
        const proximo = { ...atual };
        const novos: Partial<Record<(typeof CAMPOS_CEP)[number], string>> = {};
        for (const campo of CAMPOS_CEP) {
          const valor = dados[campo];
          if (!valor) continue;
          // Não apaga o que a pessoa digitou: troca só campo vazio ou o que veio do CEP anterior.
          if (atual[campo].trim() === "" || atual[campo] === anterior[campo]) {
            proximo[campo] = valor;
            novos[campo] = valor;
          }
        }
        // Usa o "anterior" capturado fora: o resultado é o mesmo se o React chamar o atualizador duas vezes.
        preenchidoPeloCep.current = novos;
        return proximo;
      });
      setErros((atual) => {
        const proximo = { ...atual };
        for (const campo of ["cep", ...CAMPOS_CEP]) delete proximo[campo];
        return proximo;
      });
      if (!dados.logradouro) setAvisoCep("CEP geral da cidade: preencha o logradouro e o bairro.");
    } catch (error) {
      if (cepAtual.current !== cep) return;
      setAvisoCep(error instanceof ApiError ? error.message : "Não foi possível buscar o CEP. Preencha o endereço abaixo.");
    } finally {
      if (cepAtual.current === cep) setBuscandoCep(false);
    }
  }

  function usarEnderecoEmpresa(marcado: boolean) {
    setMesmoEndereco(marcado);
    if (!marcado) return;
    definir("endereco", enderecoEmpresa.slice(0, 255));
    definir("cidadevaga", form.cidade);
    definir("ufvaga", form.uf);
  }

  function continuar(event: FormEvent) {
    event.preventDefault();
    setAviso("");
    if (etapa === 4) return;
    if (etapa === 1 && modoEmpresa === "pendente") {
      if (!existe) void consultar();
      else setAviso("Este CNPJ já está cadastrado. Use o acesso do portal ou fale com a DNA Work.");
      return;
    }
    const encontrados = errosDoFormulario(form, etapa);
    setErros(encontrados);
    if (etapa === 1 && modoEmpresa === "encontrado") {
      // Erro num campo que está escondido no resumo: abre esse campo para a pessoa corrigir.
      const escondidos = CAMPOS_EMPRESA.filter((chave) => encontrados[chave] && !faltando.includes(chave));
      if (escondidos.length) setFaltando((atual) => [...atual, ...escondidos]);
    }
    if (Object.keys(encontrados).length) {
      setAviso("Revise os campos destacados antes de continuar.");
      return;
    }
    if (etapa === 1 && existe) {
      setAviso("Este CNPJ já está cadastrado. Use o acesso do portal ou fale com a DNA Work.");
      return;
    }
    if (etapa === 3) {
      void concluir();
      return;
    }
    ir(etapa + 1);
  }

  async function concluir() {
    if (!termos) {
      setAviso("Os termos ainda não carregaram. Recarregue a página.");
      return;
    }
    setEnviando(true);
    try {
      const resposta = await api<Conclusao>("/api/v1/publico/cadastro", {
        method: "POST",
        body: JSON.stringify({
          website: form.website,
          empresa: {
            cnpj: form.cnpj, razao: form.razao, fantasia: form.fantasia, telefone: form.telefone,
            nome: form.nome, cargo: form.cargo, email: form.email, telefoneResponsavel: form.telefoneResponsavel,
            cep: form.cep, logradouro: form.logradouro, numero: form.numero, complemento: form.complemento,
            bairro: form.bairro, cidade: form.cidade, uf: form.uf,
          },
          vaga: {
            modalidade: form.modalidade, cargo: form.vaga, quantidade: Number(form.quantidade), salario: form.salario,
            beneficios: form.beneficios, jornada: resumoDaJornada.slice(0, 255), escala: form.combinar.ativo ? corpoACombinar(form.escala, form.combinar) : corpoDaEscala(form.escala), endereco: form.endereco, cidade: form.cidadevaga,
            uf: form.ufvaga, atividades: form.atividades,
          },
          aceite: { versao: termos.versao, termos: form.termos, poderes: form.poderes },
        }),
      });
      apagarRascunho();
      setConclusao(resposta.data);
      ir(4);
    } catch (error) {
      if (error instanceof ApiError) {
        setAviso(error.message);
        if (error.campos) {
          const locais: Record<string, string> = {};
          for (const [chave, mensagem] of Object.entries(error.campos)) locais[chave.split(".").at(-1) ?? chave] = mensagem;
          setErros(locais);
        }
        if (error.code === "EMPRESA_EXISTENTE") setExiste(true);
      } else if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) {
        // Sem resposta do servidor (internet caiu, conexão cortada no meio).
        setAviso("Não conseguimos falar com o servidor. Confira a internet e clique em Concluir cadastro de novo.");
      } else {
        console.error("cadastro: falha ao enviar", error);
        setAviso(`Não foi possível enviar o cadastro por um erro nesta página (${error instanceof Error ? error.message : String(error)}). Recarregue a página e tente de novo; se continuar, fale com a DNA Work.`);
      }
    } finally {
      setEnviando(false);
    }
  }

  async function copiarSenha() {
    if (!conclusao) return;
    try {
      await navigator.clipboard.writeText(conclusao.senha);
      setCopiado(true);
    } catch {
      setAviso("Não foi possível copiar a senha. Anote os caracteres exibidos.");
    }
  }

  return (
    <div className="min-h-dvh bg-app text-ink">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-[76px] max-w-6xl items-center justify-between px-4 sm:px-8">
          <div className="flex items-center gap-3">
            <DnaWorkLogo altura={26} />
            <span className="hidden h-7 w-px bg-sunken sm:block" />
            <span className="hidden sm:block">
              <strong className="block text-sm">Portal de empresas</strong>
              <small className="text-[11px] text-subtle">Cadastro de nova empresa</small>
            </span>
          </div>
          <Link to="/login" className={botao("secondary", "botao", "sm")}>Entrar</Link>
        </div>
      </header>
      <main className="cadastro-enter mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-8 px-4 py-8 sm:px-8 lg:grid-cols-[minmax(0,1fr)_300px] lg:py-12">
        <div>
          <p className="inline-flex rounded-full border border-line bg-surface px-3 py-1 text-xs font-bold tracking-wide text-link">Recrutamento inteligente para sua empresa</p>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-[32px] font-bold leading-[38px] text-ink sm:text-[40px] sm:leading-[46px]">Sua próxima contratação<br /><span className="text-link">começa aqui.</span></h1>
              <p className="mt-2 max-w-xl text-sm text-muted">Cadastre sua empresa, conte o que precisa e receba o acesso ao portal para acompanhar a primeira vaga.</p>
            </div>
            <p className="text-sm text-subtle">Cadastro simples, em três etapas</p>
          </div>

          <ol className="mt-6 grid gap-2 sm:grid-cols-3">
            {ETAPAS.map((nome, indice) => {
              const numero = indice + 1;
              const feita = etapa > numero || (etapa === numero && atual.percentual === 100 && etapa < 4);
              const ativa = etapa === numero;
              const largura = etapa > numero ? 100 : ativa ? atual.percentual : 0;
              return (
                <li key={nome} className={`relative overflow-hidden rounded-[20px] border bg-surface px-3 py-3 ${ativa ? "border-primary" : "border-line"}`}>
                  <div className="flex items-center gap-3">
                    <span className={`grid h-8 w-8 place-items-center rounded-full border text-sm font-bold ${feita ? "cadastro-pop border-ink bg-ink text-surface" : ativa ? "cadastro-pop border-primary bg-primary text-on-primary" : "border-control text-muted"}`}>{feita ? "✓" : numero}</span>
                    <span>
                      <small className="block text-[10px] font-bold tracking-wide text-subtle">ETAPA 0{numero}</small>
                      <strong className="text-sm">{nome}</strong>
                    </span>
                  </div>
                  <span className="absolute inset-x-3 bottom-2 h-[3px] overflow-hidden rounded-full bg-sunken"><i className="cadastro-meter block h-full rounded-full bg-primary" style={{ width: `${largura}%` }} /></span>
                </li>
              );
            })}
          </ol>
          <div className="mt-3 flex items-center justify-between text-sm text-muted">
            <span aria-live="polite">{etapa === 4 ? "Todas as etapas concluídas" : `Etapa ${etapa} de 3 · ${ETAPAS[etapa - 1]}`}</span>
            <span className={atual.percentual === 100 ? "font-bold text-success" : ""}>{etapa === 4 ? "100%" : atual.percentual === 100 ? "Pronto para continuar" : `${atual.prontos} de ${atual.total} campos`}</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-label="Progresso geral do cadastro" aria-valuemin={0} aria-valuemax={100} aria-valuenow={geral}>
            <div className="cadastro-meter h-full rounded-full bg-primary" style={{ width: `${geral}%` }} />
          </div>

          <form className={`mt-4 rounded-[24px] border border-line bg-surface p-5 shadow-card sm:p-6 ${saindo ? "cadastro-stage-out" : "cadastro-stage-in"}`} onSubmit={continuar} noValidate>
            {restaurado && etapa < 4 ? (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[16px] bg-orange-50 px-3 py-2 text-sm text-ink" role="status">
                <span>Recuperamos o que você já tinha preenchido.</span>
                <button type="button" className="font-bold text-link underline" onClick={comecarDoZero}>Começar do zero</button>
              </div>
            ) : null}
            {/* Campo-armadilha contra robôs: pessoa não vê nem preenche. O nome não pode ser reconhecível ("website", "url",
                "site"...), senão o preenchimento automático do navegador ou do gerenciador de senhas põe o site da empresa
                aqui e o servidor recusa o cadastro como se fosse robô. No envio, o valor continua indo como "website". */}
            <input className="absolute -left-[9999px] h-0 w-0" tabIndex={-1} autoComplete="new-password" aria-hidden="true" name="dna_campo_controle_x7" id="dna_campo_controle_x7" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" value={form.website} onChange={(event) => definir("website", event.target.value)} />
            {etapa === 1 ? (
              <section>
                <Cabeca titulo="Vamos conhecer sua empresa" texto={modoEmpresa === "pendente" ? "Informe o CNPJ. Buscamos os dados da empresa para você." : "Confira os dados da empresa e conte quem é o responsável pelo cadastro."} />
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <Campo label="CNPJ" obrigatorio erro={erros.cnpj} className="sm:col-span-2">
                    <Brilho><input className={entrada(erros.cnpj)} inputMode="numeric" autoComplete="off" autoFocus maxLength={18} placeholder="00.000.000/0000-00" aria-label="CNPJ" value={form.cnpj} onChange={(event) => trocarCnpj(event.target.value)} /></Brilho>
                    {consultando ? <span className="text-xs font-normal text-subtle" aria-live="polite">Buscando os dados da empresa…</span> : null}
                  </Campo>
                </div>
                {modoEmpresa === "encontrado" ? (
                  <div className="cadastro-stage-in mt-4 rounded-[20px] border border-line bg-orange-50 p-4 text-sm">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <small className="text-[11px] font-bold tracking-wide text-success">✓ EMPRESA ENCONTRADA</small>
                        <strong className="block text-base">{form.fantasia || form.razao}</strong>
                        {form.fantasia && form.fantasia !== form.razao ? <span className="block text-muted">{form.razao}</span> : null}
                      </div>
                      <button type="button" className="text-sm font-bold text-link underline" onClick={() => { setModoEmpresa("manual"); setFaltando([]); }}>Corrigir dados</button>
                    </div>
                    <p className="mt-2 text-ink">{[enderecoEmpresa, form.complemento.trim(), [form.cidade, form.uf].filter(Boolean).join("/"), form.cep].filter(Boolean).join(" · ")}</p>
                    {form.telefone && !faltando.includes("telefone") ? <p className="text-ink">{form.telefone}</p> : null}
                  </div>
                ) : null}
                {modoEmpresa !== "pendente" && camposVisiveis ? (
                  <>
                    {modoEmpresa === "encontrado" ? <p className="mb-3 mt-6 text-sm font-bold text-link">Complete o que a Receita não informou</p> : null}
                    <div className={`cadastro-stage-in grid gap-4 sm:grid-cols-2 ${modoEmpresa === "manual" ? "mt-4" : ""}`}>
                      {mostrar("razao") ? (<Campo label="Razão social" obrigatorio erro={erros.razao}><Brilho><input className={entrada(erros.razao)} maxLength={255} placeholder="Nome jurídico da empresa" aria-label="Razão social" value={form.razao} onChange={(event) => definir("razao", texto(event.target.value, 255))} /></Brilho></Campo>) : null}
                      {mostrar("fantasia") ? (<Campo label="Nome fantasia" erro={erros.fantasia}><Brilho><input className={entrada()} maxLength={255} placeholder="Como sua empresa é conhecida" aria-label="Nome fantasia" value={form.fantasia} onChange={(event) => definir("fantasia", texto(event.target.value, 255))} /></Brilho></Campo>) : null}
                      {mostrar("telefone") ? (<Campo label="Telefone comercial" obrigatorio erro={erros.telefone}><Brilho><input className={entrada(erros.telefone)} inputMode="tel" autoComplete="tel" maxLength={15} placeholder="(11) 99999-9999" aria-label="Telefone comercial" value={form.telefone} onChange={(event) => definir("telefone", mascaraTelefone(event.target.value))} /></Brilho></Campo>) : null}
                      {mostrar("cep") ? (<Campo label="CEP" obrigatorio erro={erros.cep}><Brilho><input className={entrada(erros.cep)} inputMode="numeric" autoComplete="postal-code" maxLength={9} placeholder="00000-000" aria-label="CEP" value={form.cep} onChange={(event) => trocarCep(event.target.value)} /></Brilho>{buscandoCep ? <span className="mt-1 block text-xs text-subtle" aria-live="polite">Buscando o endereço…</span> : avisoCep ? <span className="mt-1 block text-xs text-warning" aria-live="polite">{avisoCep}</span> : null}</Campo>) : null}
                      {mostrar("logradouro") ? (<Campo label="Logradouro" obrigatorio erro={erros.logradouro} className="sm:col-span-2"><Brilho><input className={entrada(erros.logradouro)} maxLength={255} autoComplete="address-line1" placeholder="Rua, avenida ou travessa" aria-label="Logradouro" value={form.logradouro} onChange={(event) => definir("logradouro", texto(event.target.value, 255))} /></Brilho></Campo>) : null}
                      {mostrar("numero") ? (<Campo label="Número" obrigatorio erro={erros.numero}><Brilho><input className={entrada(erros.numero)} maxLength={10} placeholder="123 ou S/N" aria-label="Número" value={form.numero} onChange={(event) => definir("numero", texto(event.target.value, 10).toUpperCase())} /></Brilho></Campo>) : null}
                      {mostrar("complemento") ? (<Campo label="Complemento"><Brilho><input className={entrada()} maxLength={100} placeholder="Sala, conjunto ou andar" aria-label="Complemento" value={form.complemento} onChange={(event) => definir("complemento", texto(event.target.value, 100))} /></Brilho></Campo>) : null}
                      {mostrar("bairro") ? (<Campo label="Bairro" obrigatorio erro={erros.bairro}><Brilho><input className={entrada(erros.bairro)} maxLength={50} placeholder="Bairro" aria-label="Bairro" value={form.bairro} onChange={(event) => definir("bairro", texto(event.target.value, 50))} /></Brilho></Campo>) : null}
                      {mostrar("cidade") ? (<Campo label="Cidade" obrigatorio erro={erros.cidade}><Brilho><input className={entrada(erros.cidade)} maxLength={100} placeholder="São Paulo" aria-label="Cidade" value={form.cidade} onChange={(event) => definir("cidade", texto(event.target.value, 100))} /></Brilho></Campo>) : null}
                      {mostrar("uf") ? (<Campo label="UF" obrigatorio erro={erros.uf}><Brilho><input className={entrada(erros.uf)} maxLength={2} placeholder="SP" aria-label="UF" value={form.uf} onChange={(event) => definir("uf", event.target.value.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase())} /></Brilho></Campo>) : null}
                    </div>
                  </>
                ) : null}
                {modoEmpresa !== "pendente" ? (
                <>
                <p className="mb-3 mt-6 text-sm font-bold text-link">Responsável pelo cadastro</p>
                <div className="cadastro-stage-in grid gap-4 sm:grid-cols-2">
                  <Campo label="Nome completo" obrigatorio erro={erros.nome}><Brilho><input className={entrada(erros.nome)} maxLength={150} autoComplete="name" placeholder="Seu nome e sobrenome" aria-label="Nome completo" value={form.nome} onChange={(event) => definir("nome", texto(event.target.value, 150))} /></Brilho></Campo>
                  <Campo label="Cargo na empresa" obrigatorio erro={erros.cargo}><Brilho><input className={entrada(erros.cargo)} maxLength={80} placeholder="Ex.: Gerente de RH" aria-label="Cargo na empresa" value={form.cargo} onChange={(event) => definir("cargo", texto(event.target.value, 80))} /></Brilho></Campo>
                  <Campo label="E-mail corporativo" obrigatorio erro={erros.email}><Brilho><input className={entrada(erros.email)} type="email" inputMode="email" autoComplete="email" maxLength={255} placeholder="seunome@empresa.com.br" aria-label="E-mail corporativo" value={form.email} onChange={(event) => definir("email", texto(event.target.value, 255).replace(/\s/g, "").toLowerCase())} /></Brilho></Campo>
                  <Campo label="Telefone do responsável" obrigatorio erro={erros.telefoneResponsavel}><Brilho><input className={entrada(erros.telefoneResponsavel)} inputMode="tel" autoComplete="tel" maxLength={15} placeholder="(11) 99999-9999" aria-label="Telefone do responsável" value={form.telefoneResponsavel} onChange={(event) => definir("telefoneResponsavel", mascaraTelefone(event.target.value))} /></Brilho></Campo>
                </div>
                </>
                ) : null}
              </section>
            ) : null}

            {etapa === 2 ? (
              <section>
                <Cabeca titulo="Conte como é sua primeira vaga" texto="Essas informações ajudam a DNA Work a encontrar candidatos aderentes ao perfil." />
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  <button type="button" className={segmento(form.modalidade === "clt")} onClick={() => trocarModalidade("clt")}><b>Contratação CLT</b><small className="block font-normal text-muted">Profissionais para sua equipe</small></button>
                  <button type="button" className={segmento(form.modalidade === "estagio")} onClick={() => trocarModalidade("estagio")}><b>Estágio</b><small className="block font-normal text-muted">Estudantes em formação</small></button>
                </div>
                <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
                  <Campo label="Nome do cargo" obrigatorio erro={erros.vaga}><Brilho><input className={entrada(erros.vaga)} maxLength={180} placeholder="Ex.: Operador de telemarketing" aria-label="Nome do cargo" value={form.vaga} onChange={(event) => definir("vaga", texto(event.target.value, 180))} /></Brilho></Campo>
                  <Campo label="Quantidade de posições" obrigatorio erro={erros.quantidade}><Brilho><input className={entrada(erros.quantidade)} inputMode="numeric" maxLength={3} aria-label="Quantidade de posições" value={form.quantidade} onChange={(event) => definir("quantidade", digitos(event.target.value, 3))} /></Brilho></Campo>
                  <Campo label={form.modalidade === "estagio" ? "Bolsa" : "Salário"} obrigatorio erro={erros.salario}><Brilho><input className={entrada(erros.salario)} inputMode="decimal" maxLength={20} placeholder="Ex.: 1.850,00" aria-label={form.modalidade === "estagio" ? "Bolsa" : "Salário"} value={form.salario} onChange={(event) => definir("salario", event.target.value.replace(/[^\d.,]/g, "").slice(0, 20))} /></Brilho></Campo>
                  <Campo label="Benefícios" erro={erros.beneficios}><Brilho><input className={entrada()} maxLength={255} placeholder="Ex.: VT, VR e assistência médica" aria-label="Benefícios" value={form.beneficios} onChange={(event) => definir("beneficios", texto(event.target.value, 255))} /></Brilho></Campo>
                  <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:col-span-2">
                    <span className="text-sm font-semibold">Jornada e escala <span className="text-danger">*</span></span>
                    <span className="text-xs text-muted">{form.combinar.ativo ? "Os dias, as horas por dia e o almoço. O horário de entrada e saída fica para combinar." : "Os dias e o horário de trabalho da vaga. Esta jornada já fica salva no portal, pronta para usar nos colaboradores."}</span>
                    <EscolhaDoHorario aCombinar={form.combinar.ativo} mudar={(ativo) => definirCombinar({ ...form.combinar, ativo })} />
                    {form.combinar.ativo
                      ? <EditorACombinar modalidade={form.modalidade === "estagio" ? "1" : "2"} dias={form.escala} setDias={definirEscala} combinar={form.combinar} setCombinar={definirCombinar} />
                      : <EditorDias modalidade={form.modalidade === "estagio" ? "1" : "2"} dias={form.escala} setDias={definirEscala} />}
                    {erros.escala ? <span className="text-sm text-danger" role="alert">{erros.escala}</span> : null}
                  </div>
                  <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={mesmoEndereco} onChange={(event) => usarEnderecoEmpresa(event.target.checked)} /> Usar o endereço da empresa</label>
                  <Campo label="Endereço de trabalho" obrigatorio erro={erros.endereco} className="sm:col-span-2"><Brilho><input className={entrada(erros.endereco)} maxLength={255} placeholder="Rua, número e bairro" aria-label="Endereço de trabalho" value={form.endereco} onChange={(event) => { setMesmoEndereco(false); definir("endereco", texto(event.target.value, 255)); }} /></Brilho></Campo>
                  <Campo label="Cidade da vaga" obrigatorio erro={erros.cidadevaga}><Brilho><input className={entrada(erros.cidadevaga)} maxLength={100} placeholder="São Paulo" aria-label="Cidade da vaga" value={form.cidadevaga} onChange={(event) => definir("cidadevaga", texto(event.target.value, 100))} /></Brilho></Campo>
                  <Campo label="UF da vaga" obrigatorio erro={erros.ufvaga}><Brilho><input className={entrada(erros.ufvaga)} maxLength={2} placeholder="SP" aria-label="UF da vaga" value={form.ufvaga} onChange={(event) => definir("ufvaga", event.target.value.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase())} /></Brilho></Campo>
                  <Campo label="Principais atividades" obrigatorio erro={erros.atividades} className="sm:col-span-2">
                    <textarea className={`${entrada(erros.atividades)} h-28 py-2`} maxLength={2000} placeholder="Descreva resumidamente o dia a dia desta função" aria-label="Principais atividades" value={form.atividades} onChange={(event) => definir("atividades", texto(event.target.value, 2000))} />
                    <span className="text-xs font-normal text-subtle">{form.atividades.trim().length}/2000</span>
                  </Campo>
                </div>
              </section>
            ) : null}

            {etapa === 3 ? (
              <section>
                <Cabeca titulo="Tudo certo. Falta só conferir." texto="Revise a empresa, a vaga e as condições antes de concluir." />
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  <Resumo titulo="Sua empresa" linhas={[["Empresa", form.fantasia || form.razao], ["CNPJ", form.cnpj], ["Responsável", form.nome], ["E-mail de acesso", form.email]]} />
                  <Resumo titulo="Sua primeira vaga" linhas={[["Cargo", form.vaga], ["Modalidade", form.modalidade === "clt" ? "Contratação CLT" : "Estágio"], ["Quantidade", form.quantidade], ["Jornada", resumoDaJornada], ["Localidade", `${form.cidadevaga}/${form.ufvaga}`]]} />
                </div>
                <div className="mt-4 rounded-[20px] bg-orange-50 p-4 text-sm">
                  <h3 className="font-bold">{condicoes?.titulo ?? "Condições comerciais"}</h3>
                  <ul className="mt-2 grid gap-1 text-ink">
                    {(condicoes?.itens ?? []).map((item) => <li key={item}>{item}</li>)}
                  </ul>
                  <p className="mt-2 text-muted">{termos?.aviso}</p>
                </div>
                <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <button type="button" className="font-bold text-link underline" onClick={() => setModal(true)}>Ler os Termos & Condições</button>
                  <a className="font-bold text-link underline" href={POLITICA_DE_PRIVACIDADE} target="_blank" rel="noreferrer">Ler a Política de Privacidade</a>
                </p>
                <label className="mt-4 flex items-start gap-2 text-sm"><input type="checkbox" checked={form.termos} onChange={(event) => definir("termos", event.target.checked)} /> <span>Li e aceito os Termos & Condições Gerais de Uso, com o Anexo I, e as condições comerciais desta modalidade.</span></label>
                {erros.termos ? <p className="mt-1 text-sm text-danger">{erros.termos}</p> : null}
                <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" checked={form.poderes} onChange={(event) => definir("poderes", event.target.checked)} /> <span>Confirmo que posso representar a empresa neste cadastro.</span></label>
                {erros.poderes ? <p className="mt-1 text-sm text-danger">{erros.poderes}</p> : null}
              </section>
            ) : null}

            {etapa === 4 && conclusao ? (
              <section className="py-6 text-center">
                <CheckSucesso rotulo="Cadastro concluído" />
                <h2 className="mt-4 text-2xl font-bold"><TextoDesfoque texto="Cadastro concluído!" atraso={900} /></h2>
                <p className="mt-1 text-[17px] font-medium text-ink"><TextoDesfoque texto={`Boas-vindas à DNA Work, ${(form.fantasia || form.razao).trim() || "sua empresa"}.`} atraso={1250} /></p>
                <div className="sucesso-resto">
                <p className="mx-auto mt-3 max-w-md text-sm text-muted">A empresa e a vaga já estão no portal. Guarde esta senha: ela aparece só agora. No primeiro acesso, o portal pede uma senha nova.</p>
                <dl className="mx-auto mt-5 grid max-w-md gap-2 rounded-[20px] bg-orange-50 p-4 text-left text-sm">
                  <div><dt className="text-subtle">Login</dt><dd className="font-bold">{conclusao.email}</dd></div>
                  <div><dt className="text-subtle">Senha temporária</dt><dd className="font-bold tracking-wide">{conclusao.senha}</dd></div>
                  <div><dt className="text-subtle">Comprovante do aceite</dt><dd className="font-bold">{conclusao.comprovante}</dd></div>
                  <div><dt className="text-subtle">Termo</dt><dd>Versão {conclusao.versao} · {new Date(conclusao.aceitoEm).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} (horário de São Paulo)</dd></div>
                </dl>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button type="button" className="h-11 rounded-[16px] border border-line px-4 text-sm font-bold text-link" onClick={() => void copiarSenha()}>{copiado ? "Senha copiada" : "Copiar senha"}</button>
                  <Link to="/login" className={`${botao("primary", "botao")} botao-brilho`}>Entrar no portal</Link>
                </div>
                </div>
              </section>
            ) : null}

            {aviso ? <p className="mt-4 rounded-[16px] bg-danger-bg px-3 py-2 text-sm text-danger" role="alert">{aviso}</p> : null}
            {etapa < 4 ? (
              <>
              <div className="divisoria-brilho mt-6" aria-hidden="true" />
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                {etapa > 1 ? <button type="button" className="h-11 rounded-[16px] px-3 text-sm font-bold text-link" onClick={() => ir(etapa - 1)}>Voltar</button> : <span className="text-sm text-subtle">Dados tratados com segurança</span>}
                <button className={`${botao("primary", "botao")} botao-brilho`} disabled={enviando || (etapa === 1 && consultando)}>{etapa === 3 ? (enviando ? "Concluindo…" : "Concluir cadastro") : etapa === 1 && modoEmpresa === "pendente" ? (consultando ? "Consultando…" : "Buscar empresa") : "Continuar"}</button>
              </div>
              </>
            ) : null}
          </form>
        </div>
        <aside className="grid content-start gap-4">
          <div className="rounded-[24px] border border-line bg-surface p-6 shadow-card">
            <h2 className="font-bold">O diferencial DNA Work</h2>
            <ol className="mt-4 grid gap-4 text-sm">
              <li><b>Entendemos seu perfil.</b> Analisamos os critérios e requisitos da vaga.</li>
              <li><b>Avaliamos o trajeto.</b> Consideramos distância, tempo e conduções.</li>
              <li><b>Filtramos candidatos.</b> Cruzamos currículo, compatibilidade e avaliação.</li>
              <li><b>Você recebe os melhores.</b> Candidatos pré-selecionados para avaliar.</li>
            </ol>
          </div>
          <div className="on-brand hero-banner-bg rounded-[24px] p-6 text-on-brand shadow-card">
            <h2 className="font-display text-[20px] font-bold leading-[26px] text-on-brand">Uma parceria, do seu jeito.</h2>
            <p className="mt-2 text-[14px] leading-5 text-on-brand-muted">Sem exclusividade ou obrigação de abrir um número mínimo de vagas. Você acompanha tudo em um só lugar.</p>
            <p className="mt-4 text-sm font-bold">Portal exclusivo para empresas</p>
          </div>
        </aside>
      </main>
      {modal ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)] p-4" onClick={(event) => { if (event.target === event.currentTarget) setModal(false); }}>
          <div className="max-h-[85vh] w-full max-w-2xl overflow-auto rounded-[24px] border border-line bg-surface p-6 shadow-pop" role="dialog" aria-modal="true" aria-labelledby="titulo-termo">
            <h2 id="titulo-termo" className="text-lg font-bold">{termos?.titulo ?? "Termos"}</h2>
            <p className="mt-1 text-xs text-subtle">Versão {termos?.versao}</p>
            <p className="mt-3 rounded-[16px] bg-warning-bg p-3 text-sm">{termos?.aviso}</p>
            <TextoDosTermos secoes={termos?.secoes ?? []} />
            <button type="button" className={botao("primary", "botao mt-5")} onClick={() => setModal(false)}>Fechar</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Texto completo dos Termos e do Anexo I, por seção (o título do Anexo aparece antes da primeira seção dele). */
function TextoDosTermos({ secoes }: { secoes: SecaoTermo[] }) {
  return (
    <div className="mt-4 grid gap-4 text-sm leading-relaxed">
      {secoes.map((secao, i) => (
        <section key={`${secao.grupo ?? ""}${secao.titulo}${i}`}>
          {secao.grupo && secao.grupo !== secoes[i - 1]?.grupo ? <h3 className="mb-3 mt-4 border-t border-line pt-4 text-base font-bold text-ink">{secao.grupo}</h3> : null}
          {secao.titulo ? <h4 className="font-bold text-ink">{secao.titulo}</h4> : null}
          <div className="mt-1 grid gap-1.5 text-ink">
            {secao.blocos.map((bloco, j) => (
              <p key={j} className={bloco.item ? "pl-4 -indent-3" : undefined}>
                {bloco.item && !/^[a-z]\) /.test(bloco.texto) ? "• " : null}{bloco.antes}{bloco.rotulo ? <b>{bloco.rotulo} </b> : null}{bloco.texto}
              </p>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function Cabeca({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <div>
      <h2 className="font-display text-[22px] font-bold leading-7 text-ink">{titulo}</h2>
      <p className="mt-1 text-sm text-muted">{texto}</p>
    </div>
  );
}

/**
 * Brilho que acompanha o mouse em volta do campo (halo laranja que nasce onde está o ponteiro). Só decorativo:
 * some com "reduzir movimento" e em telas de toque não aparece (não há hover).
 */
function Brilho({ children }: { children: ReactNode }) {
  return (
    <div className="campo-brilho" onPointerMove={(evento) => {
      const caixa = evento.currentTarget.getBoundingClientRect();
      evento.currentTarget.style.setProperty("--brilho-x", `${evento.clientX - caixa.left}px`);
      evento.currentTarget.style.setProperty("--brilho-y", `${evento.clientY - caixa.top}px`);
    }}>
      {children}
    </div>
  );
}

function Campo({ label, obrigatorio, erro, className = "", children }: { label: string; obrigatorio?: boolean; erro?: string; className?: string; children: ReactNode }) {
  return (
    <label className={`grid content-start gap-1.5 ${className}`}>
      <span className="text-[14px] font-medium text-ink">{label}{obrigatorio ? <span className="text-danger" aria-hidden="true"> *</span> : null}</span>
      {children}
      {erro ? <span role="alert" className="text-[13px] font-medium leading-[18px] text-danger">{erro}</span> : null}
    </label>
  );
}

function Resumo({ titulo, linhas }: { titulo: string; linhas: string[][] }) {
  return (
    <div className="rounded-[20px] border border-line p-4 text-sm">
      <b>{titulo}</b>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {linhas.map(([rotulo, valor]) => (
          <div key={rotulo} className="contents"><dt className="text-subtle">{rotulo}</dt><dd className="font-semibold">{valor || "—"}</dd></div>
        ))}
      </dl>
    </div>
  );
}

function entrada(erro?: string) {
  return `h-11 w-full rounded-[12px] border-[1.5px] bg-surface px-3.5 text-[15px] font-normal text-ink outline-none transition-colors placeholder:text-subtle focus:ring-4 ${erro ? "border-danger focus:ring-danger/15" : "border-control hover:border-ink focus:border-ink focus:ring-[var(--focus-ring)]/10"}`;
}

function segmento(ativo: boolean) {
  return `rounded-[16px] border-[1.5px] px-4 py-3 text-left text-sm transition-colors ${ativo ? "border-primary bg-orange-50 ring-2 ring-primary/25" : "border-line bg-surface hover:border-control"}`;
}
