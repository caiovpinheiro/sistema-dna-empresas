import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, PencilLine, Plus, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Janela } from "../components/janela";
import { Alerta, Badge, Button, Card, Field, Input } from "../components/ui";
import { ApiError, api } from "../lib/api";

type Dados = Record<string, string>;
type EmpresaDoGrupo = {
  id: string; nome: string; cnpj: string; cidade: string; pontoAtivo: boolean; ativa: boolean;
  /** Cadastro antigo (ex.: as filiais de antes) ou com campo faltando: a tela oferece completar. */
  incompleta: boolean; faltando: string[]; dados: Dados;
  /** Mensagem de cada campo com problema (ex.: CNPJ preenchido mas que não existe). */
  erros?: Dados;
};
type EnderecoCep = { logradouro: string; bairro: string; cidade: string; uf: string };
const CAMPOS_CEP = ["logradouro", "bairro", "cidade", "uf"] as const;
type Consulta = { existe: boolean; consulta: boolean; razao: string; fantasia: string; telefone: string; cep: string; logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string };

const CAMPOS: Array<[string, string, string?]> = [
  ["razao", "Razão social"], ["fantasia", "Nome fantasia"], ["email", "E-mail", "email"], ["telefone", "Telefone"], ["responsavel", "Responsável"],
  ["cep", "CEP"], ["logradouro", "Rua"], ["numero", "Número"], ["complemento", "Complemento"], ["bairro", "Bairro"], ["cidade", "Cidade"], ["uf", "UF"],
];
const ROTULO: Record<string, string> = { cnpj: "CNPJ", ...Object.fromEntries(CAMPOS.map(([chave, rotulo]) => [chave, rotulo])) };
const OBRIGATORIOS = ["cnpj", "razao", "cep", "logradouro", "bairro", "cidade", "uf"];
/** Tamanho máximo de cada campo: o mesmo que o servidor aceita (colunas do cadastro da empresa). */
const LIMITE: Record<string, number> = {
  cnpj: 18, razao: 255, fantasia: 255, email: 255, telefone: 30, responsavel: 150, cep: 9, logradouro: 255, numero: 10, complemento: 100,
  bairro: 50, cidade: 100, uf: 2,
};

/** "Falta: Rua, Bairro." para o que está vazio e "Corrigir: CNPJ." para o que está preenchido mas errado. */
function resumoDoQueFalta(empresa: EmpresaDoGrupo) {
  if (!empresa.faltando.length) return "Confira os dados para ela entrar no grupo.";
  const nomes = (chaves: string[]) => chaves.map((chave) => ROTULO[chave] ?? chave).join(", ");
  const vazios = empresa.faltando.filter((chave) => !(empresa.dados[chave] ?? "").trim());
  const errados = empresa.faltando.filter((chave) => (empresa.dados[chave] ?? "").trim());
  return [vazios.length ? `Falta: ${nomes(vazios)}.` : "", errados.length ? `Corrigir: ${nomes(errados)}.` : ""].filter(Boolean).join(" ");
}

/**
 * Empresas do grupo: todas as empresas deste acesso (tudo delas aparece junto no portal), o cadastro de uma empresa nova
 * e o "Completar cadastro" das que têm informação faltando, como as filiais cadastradas do jeito antigo.
 */
export function EmpresasDoGrupo() {
  const [busca, setBusca] = useSearchParams();
  // Os links antigos de "Cadastrar filial" chegam com ?nova=1 e abrem o cadastro de empresa.
  const [aberta, setAberta] = useState(busca.get("nova") === "1");
  const [completar, setCompletar] = useState<EmpresaDoGrupo | null>(null);
  const lista = useQuery({ queryKey: ["empresas-do-grupo"], queryFn: () => api<EmpresaDoGrupo[]>("/api/v1/empresa/empresas") });
  const empresas = lista.data?.data ?? [];
  const fecharNova = () => {
    setAberta(false);
    if (busca.has("nova")) { busca.delete("nova"); setBusca(busca, { replace: true }); }
  };
  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-base font-bold text-ink">Empresas do grupo</h2>
          <p className="text-sm text-muted">Tudo destas empresas aparece junto no portal: colaboradores, vagas, ponto e faturas.</p>
        </div>
        <Button onClick={() => setAberta(true)}><Plus size={16} /> Cadastrar nova empresa</Button>
      </div>
      {lista.isError ? <Alerta>Não foi possível carregar as empresas.</Alerta> : null}
      {empresas.length ? (
        <Card className="p-0">
          <ul className="divide-y divide-line">
            {empresas.map((empresa) => (
              // No celular: nome e dados em cima, selos e botão embaixo (antes ficavam lado a lado e o nome virava "T").
              <li key={empresa.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[12px] bg-sunken text-muted"><Building2 size={16} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-semibold text-ink">{empresa.nome}</p>
                    <p className="break-words text-xs text-muted">{[empresa.cnpj, empresa.cidade].filter(Boolean).join(" · ") || "Sem CNPJ e cidade"}</p>
                    {empresa.incompleta ? <p className="text-xs text-warning">{resumoDoQueFalta(empresa)}</p> : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pl-12 sm:shrink-0 sm:pl-0">
                  {empresa.pontoAtivo ? <Badge value="ativo">Ponto ligado</Badge> : null}
                  {empresa.incompleta ? (
                    <>
                      <Badge tom="warning">Cadastro incompleto</Badge>
                      <Button tamanho="sm" variant="secondary" onClick={() => setCompletar(empresa)}><PencilLine size={14} /> Completar cadastro</Button>
                    </>
                  ) : (
                    <Button tamanho="sm" variant="ghost" onClick={() => setCompletar(empresa)} aria-label={`Editar ${empresa.nome}`}><PencilLine size={14} /> Editar</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Janela titulo="Cadastrar nova empresa" descricao="A empresa entra no seu grupo e passa a aparecer junto com as outras, no mesmo acesso." aberta={aberta} onFechar={fecharNova} larga>
        {aberta ? <FormularioEmpresa aoFechar={fecharNova} /> : null}
      </Janela>
      <Janela
        titulo={completar?.incompleta === false ? "Editar empresa" : "Completar cadastro"}
        descricao={completar?.incompleta === false
          ? "Corrija o que estiver errado. A mudança vale em todo o portal e no cadastro da DNA Work."
          : "Já preenchemos com o que temos desta empresa. Confira, corrija o que estiver errado e complete o que falta."}
        aberta={Boolean(completar)} onFechar={() => setCompletar(null)} larga>
        {completar ? <FormularioEmpresa key={completar.id} empresa={completar} aoFechar={() => setCompletar(null)} /> : null}
      </Janela>
    </section>
  );
}

const digitos = (valor: string | undefined) => (valor ?? "").replace(/\D/g, "");

/** Cadastro de empresa nova ou, com `empresa`, o completar cadastro de uma que já existe (abre preenchido). */
function FormularioEmpresa({ empresa, aoFechar }: { empresa?: EmpresaDoGrupo; aoFechar: () => void }) {
  const [valores, setValores] = useState<Dados>(() => ({ ...(empresa?.dados ?? {}) }));
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  // Campo vazio: "Falta preencher."; preenchido mas errado (ex.: CNPJ que não existe): a mensagem do servidor.
  const [campos, setCampos] = useState<Dados>(() => Object.fromEntries((empresa?.faltando ?? []).map((chave) => [
    chave, (empresa?.dados[chave] ?? "").trim() ? (empresa?.erros?.[chave] ?? "Confira este campo.") : "Falta preencher.",
  ])));
  const [buscando, setBuscando] = useState(false);
  const client = useQueryClient();
  // Empresa já completa: o CNPJ fica fixo (vai no AFD do ponto, nas notas e nos boletos; trocar misturaria dois empregadores).
  const cnpjFixo = empresa?.incompleta === false;
  // Campos que a pessoa digitou nesta janela: o CEP não passa por cima deles.
  const digitados = useRef(new Set<string>());
  const definir = (chave: string, valor: string) => {
    digitados.current.add(chave);
    setValores((atual) => ({ ...atual, [chave]: valor }));
    if (campos[chave]) setCampos((atual) => ({ ...atual, [chave]: "" }));
    setErro("");
    if (chave === "cnpj") setAviso("");
    if (chave === "cep") buscarCep(valor);
  };

  // CEP completo (8 números): preenche rua, bairro, cidade e UF. Troca o que já estava salvo ou veio do CEP anterior
  // (é de outro endereço), mas não o que a pessoa digitou nesta janela. CEP não encontrado tira o que veio do anterior.
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [avisoCep, setAvisoCep] = useState("");
  const cepAtual = useRef(digitos(empresa?.dados.cep));
  const doCep = useRef<Dados>({});
  async function buscarCep(valor: string) {
    const cep = digitos(valor);
    if (cep.length !== 8) { cepAtual.current = ""; setAvisoCep(""); setBuscandoCep(false); return; }
    if (cep === cepAtual.current) return;
    cepAtual.current = cep;
    setAvisoCep("");
    setBuscandoCep(true);
    try {
      const { data } = await api<EnderecoCep>(`/api/v1/publico/cadastro/cep/${cep}`);
      if (cepAtual.current !== cep) return; // a pessoa mudou o CEP enquanto buscava
      const trocar = CAMPOS_CEP.filter((campo) => data[campo]);
      setValores((atual) => {
        const proximo = { ...atual };
        for (const campo of trocar) if (!digitados.current.has(campo) || !(atual[campo] ?? "").trim()) proximo[campo] = data[campo];
        return proximo;
      });
      for (const campo of trocar) digitados.current.delete(campo);
      doCep.current = { ...data };
      setCampos((atual) => ({ ...atual, ...Object.fromEntries(trocar.map((campo) => [campo, ""])) }));
    } catch (falha) {
      if (cepAtual.current !== cep) return;
      setAvisoCep(falha instanceof ApiError ? falha.message : "Não foi possível buscar o CEP agora. Preencha o endereço.");
      const anterior = doCep.current;
      setValores((atual) => {
        const proximo = { ...atual };
        for (const campo of CAMPOS_CEP) if (anterior[campo] && atual[campo] === anterior[campo] && !digitados.current.has(campo)) proximo[campo] = "";
        return proximo;
      });
      doCep.current = {};
    } finally {
      if (cepAtual.current === cep) setBuscandoCep(false);
    }
  }

  /**
   * Dados da Receita pelo CNPJ. Na empresa nova preenche tudo; no completar cadastro só o que está vazio, para não
   * apagar o que a empresa já tinha.
   */
  async function buscarCnpj(soVazios = false) {
    const cnpj = digitos(valores.cnpj);
    setAviso("");
    if (cnpj.length !== 14) { setCampos((atual) => ({ ...atual, cnpj: "Informe o CNPJ com 14 números." })); return; }
    setBuscando(true);
    try {
      const { data } = await api<Consulta>(`/api/v1/publico/cadastro/cnpj/${cnpj}`);
      if (data.existe && !empresa) { setAviso("Este CNPJ já está cadastrado na DNA Work. Para ligar essa empresa ao seu acesso, fale com a DNA Work."); return; }
      if (!data.consulta || !data.razao) {
        setAviso(soVazios ? "Não achamos este CNPJ na Receita. Complete os campos que faltam." : "Não encontramos este CNPJ na Receita. Preencha os dados abaixo.");
        return;
      }
      const daReceita: Dados = {
        razao: data.razao, fantasia: data.fantasia, telefone: data.telefone, cep: data.cep, logradouro: data.logradouro,
        numero: data.numero, complemento: data.complemento, bairro: data.bairro, cidade: data.cidade, uf: data.uf,
      };
      const preenchidos = Object.keys(daReceita).filter((chave) => daReceita[chave] && (!soVazios || !(valores[chave] ?? "").trim()));
      setValores((atual) => ({ ...atual, ...Object.fromEntries(preenchidos.map((chave) => [chave, daReceita[chave]])) }));
      setCampos((atual) => ({ ...atual, ...Object.fromEntries(preenchidos.map((chave) => [chave, ""])) }));
      if (soVazios && preenchidos.length) setAviso(`Completamos pela Receita: ${preenchidos.map((chave) => ROTULO[chave] ?? chave).join(", ")}. Confira antes de salvar.`);
    } catch (falha) {
      setAviso(falha instanceof ApiError ? falha.message : "Não foi possível consultar o CNPJ agora. Preencha os dados abaixo.");
    } finally {
      setBuscando(false);
    }
  }

  // Completar cadastro: assim que abre, busca na Receita o que falta (uma vez).
  const jaBuscou = useRef(false);
  useEffect(() => {
    if (jaBuscou.current || !empresa?.faltando.length || digitos(empresa.dados.cnpj).length !== 14) return;
    jaBuscou.current = true;
    void buscarCnpj(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const salvar = useMutation({
    mutationFn: () => api<{ id: string; nome: string; semLocal: boolean }>(
      empresa ? `/api/v1/empresa/empresas/${encodeURIComponent(empresa.id)}` : "/api/v1/empresa/empresas",
      { method: empresa ? "PUT" : "POST", body: JSON.stringify(valores) },
    ),
    onSuccess: async () => {
      // A empresa entra em todas as listas (que juntam as empresas do acesso) e no seletor da barra lateral.
      await client.invalidateQueries();
      aoFechar();
    },
    onError: (falha) => {
      const doCampo = falha instanceof ApiError && falha.campos && Object.keys(falha.campos).length ? falha.campos : null;
      // Erro de um campo aparece ao lado dele; o alerta de baixo só para o que não é de campo nenhum.
      setErro(doCampo ? "Revise os campos destacados." : falha instanceof ApiError ? falha.message : "Não foi possível salvar a empresa.");
      setCampos(doCampo ?? {});
    },
  });

  return (
    <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); setErro(""); salvar.mutate(); }}>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="CNPJ" dica={cnpjFixo ? undefined : "obrigatório"} erro={campos.cnpj} className="min-w-[14rem] flex-1">
          <Input required readOnly={cnpjFixo} aria-readonly={cnpjFixo} aria-invalid={Boolean(campos.cnpj)} inputMode="numeric" maxLength={LIMITE.cnpj} value={valores.cnpj ?? ""} onChange={(event) => definir("cnpj", event.target.value)} onBlur={() => { if (!empresa && digitos(valores.cnpj).length === 14 && !valores.razao) void buscarCnpj(); }} />
        </Field>
        {cnpjFixo ? null : <Button type="button" variant="secondary" onClick={() => buscarCnpj(Boolean(empresa))} disabled={buscando}><Search size={16} /> {buscando ? "Buscando…" : "Buscar dados"}</Button>}
      </div>
      {cnpjFixo ? <p className="-mt-2 text-xs text-muted">O CNPJ não muda por aqui: ele vai no registro do ponto, nas notas e nos boletos. Se estiver errado, fale com a DNA Work.</p> : null}
      {aviso ? <Alerta tom="aviso">{aviso}</Alerta> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {CAMPOS.map(([chave, rotulo, tipo]) => (
          <Field key={chave} label={rotulo} dica={OBRIGATORIOS.includes(chave) ? "obrigatório" : undefined} erro={campos[chave] || (chave === "cep" ? avisoCep : undefined)}>
            <Input type={tipo ?? "text"} required={OBRIGATORIOS.includes(chave)} inputMode={chave === "cep" ? "numeric" : undefined} maxLength={LIMITE[chave] ?? 255} aria-invalid={Boolean(campos[chave] || (chave === "cep" && avisoCep))} value={valores[chave] ?? ""} onChange={(event) => definir(chave, event.target.value)} />
            {chave === "cep" && buscandoCep ? <span className="text-xs text-muted">Buscando o endereço…</span> : null}
          </Field>
        ))}
      </div>
      <p className="text-xs text-muted">Cada empresa tem a própria fatura. O ponto de cada empresa é ligado à parte, na tela do ponto, com o CNPJ dela.</p>
      {erro ? <Alerta>{erro}</Alerta> : null}
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button type="submit" disabled={salvar.isPending}>{salvar.isPending ? "Salvando…" : empresa ? "Salvar cadastro" : "Cadastrar empresa"}</Button>
        <Button type="button" variant="secondary" onClick={aoFechar}>Cancelar</Button>
      </div>
    </form>
  );
}
