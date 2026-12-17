import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, FileDown, KeyRound, MapPin, MessageSquarePlus, Plus, UsersRound } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Alerta, Badge, Button, Card, Field, Input, Textarea, Select } from "../components/ui";
import { DnaWorkLogo } from "../components/dna-work-logo";
import { CartaoAcesso, ConfirmacaoAcesso, FundoLiquido, tempoConfirmacao } from "../components/fundo-liquido";
import { ApiError, api, baixar } from "../lib/api";

type Registro = { id: number; data: string; entrada: string | null; saida: string | null; nsrEntrada: number | null; nsrSaida: number | null };
type Painel = { relogio?: number; nome: string; empresa: string; acao: "entrada" | "saida" | "bloqueado"; motivo: string | null; trocarSenha: boolean; saidasPendentes: Array<{ id: number; data: string; entrada: string }>; registros: Registro[] };
type Comprovante = { id: number; tipo: "entrada" | "saida"; data: string; hora: string; nsr: number };

type Posicao = { latitude: number; longitude: number; precisao: number | null; momento: number };

/** A pessoa tentou bater sem localização: a tela pergunta antes de registrar assim. */
class SemLocalizacao extends Error {}

type FalhaLocal = "bloqueada" | "sistema" | "indisponivel" | "demorou" | "sem_suporte";

/** O que dizer ao colaborador quando a localização não vem (a batida é registrada do mesmo jeito). */
const AVISO_LOCAL: Record<FalhaLocal, string> = {
  // O navegador não mostra o pedido de novo depois de bloqueado: só a pessoa libera, pelo ícone na barra de endereço.
  bloqueada: "O navegador está bloqueando a localização deste site. Clique no ícone de localização riscado (ou no cadeado) na barra de endereço, escolha Permitir e recarregue a página.",
  // O site está liberado, mas o sistema do aparelho não deixa o navegador usar a localização.
  sistema: "O navegador permitiu, mas a localização do aparelho está desligada. No Windows: Configurações > Privacidade e segurança > Localização, ligue \"Serviços de localização\" e \"Permitir que aplicativos da área de trabalho acessem sua localização\". No celular: ligue a Localização e permita para o navegador. Depois recarregue a página.",
  indisponivel: "O aparelho não conseguiu achar sua localização. Confira se a localização está ligada nas configurações do aparelho (no Windows: Configurações > Privacidade e segurança > Localização).",
  demorou: "A localização está demorando para responder. Toque em Ativar localização para tentar de novo.",
  sem_suporte: "Este navegador não informa a localização.",
};

/**
 * Lê a posição do aparelho e, quando não vem, o motivo. O tempo-limite é nosso também: o do navegador não conta a
 * espera do pedido de permissão, e a batida nunca pode ficar presa no GPS.
 */
function lerPosicao(opcoes: PositionOptions & { timeout: number }): Promise<{ posicao: Posicao } | { falha: FalhaLocal }> {
  if (!navigator.geolocation) return Promise.resolve({ falha: "sem_suporte" });
  return new Promise((resolve) => {
    const limite = window.setTimeout(() => resolve({ falha: "demorou" }), opcoes.timeout + 500);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        window.clearTimeout(limite);
        resolve({ posicao: {
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          precisao: Number.isFinite(p.coords.accuracy) && p.coords.accuracy >= 0 ? Math.min(Math.round(p.coords.accuracy), 100000) : null,
          momento: Date.now(),
        } });
      },
      (erro) => {
        window.clearTimeout(limite);
        if (erro.code !== erro.PERMISSION_DENIED) {
          resolve({ falha: erro.code === erro.TIMEOUT ? "demorou" : "indisponivel" });
          return;
        }
        // Negado com o site liberado = quem bloqueia é o sistema do aparelho (Windows, Android, iOS), não o navegador.
        void (navigator.permissions?.query({ name: "geolocation" }) ?? Promise.reject())
          .then((estado) => resolve({ falha: estado.state === "granted" ? "sistema" : "bloqueada" }))
          .catch(() => resolve({ falha: "bloqueada" }));
      },
      opcoes,
    );
  });
}

export function PontoLoginPage() {
  const [cpf, setCpf] = useState("");
  const [password, setPassword] = useState("");
  const [erro, setErro] = useState("");
  const [entrou, setEntrou] = useState("");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const login = useMutation({
    mutationFn: () => api<{ nome: string }>("/api/v1/ponto/login", { method: "POST", body: JSON.stringify({ cpf, password }) }),
    onSuccess: async (resposta) => {
      await queryClient.invalidateQueries({ queryKey: ["sessao-ponto"] });
      // Só o primeiro nome na saudação.
      setEntrou((resposta.data.nome || "").trim().split(/\s+/)[0] || "colaborador");
    },
    onError: (error) => setErro(error instanceof ApiError ? error.message : "Falha no login."),
  });
  useEffect(() => {
    if (!entrou) return;
    const timer = window.setTimeout(() => navigate("/ponto"), tempoConfirmacao("Login realizado", `Boas-vindas, ${entrou}.`));
    return () => window.clearTimeout(timer);
  }, [entrou, navigate]);
  if (entrou) {
    return (
      <FundoLiquido>
        <ConfirmacaoAcesso titulo="Login realizado" texto={`Boas-vindas, ${entrou}.`} />
      </FundoLiquido>
    );
  }
  return (
    <FundoLiquido>
      <CartaoAcesso titulo="Bater ponto" subtitulo="Use seu CPF e a senha. No primeiro acesso, use a senha que a empresa passou.">
        <form className="mt-6 grid gap-4" onSubmit={(event) => { event.preventDefault(); setErro(""); login.mutate(); }}>
          <Field label="CPF"><Input inputMode="numeric" autoComplete="username" required placeholder="000.000.000-00" aria-label="CPF" maxLength={14} value={cpf} onChange={(event) => setCpf(mascaraCpf(event.target.value))} /></Field>
          <Field label="Senha"><Input type="password" autoComplete="current-password" required placeholder="Sua senha" aria-label="Senha" value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
          {erro ? <Alerta>{erro}</Alerta> : null}
          <Button type="submit" tamanho="lg" className="mt-1 w-full" disabled={login.isPending}>
            {login.isPending ? <><span className="dna-spinner h-4 w-4 rounded-full border-2 border-current border-t-transparent" aria-hidden="true" /> Entrando…</> : "Entrar"}
          </Button>
        </form>
        <div className="mt-6 border-t border-line pt-5 text-center text-[14px]">
          <Link to="/login" className="font-medium text-link hover:underline">Acesso da empresa</Link>
        </div>
      </CartaoAcesso>
    </FundoLiquido>
  );
}

export function PontoPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [parametros, setParametros] = useSearchParams();
  const tela = parametros.get("tela");
  const irPara = (destino: "solicitacoes" | "senha" | null, batida?: number) =>
    setParametros(destino ? { tela: destino, ...(batida ? { batida: String(batida) } : {}) } : {});
  const [erro, setErro] = useState("");
  const [confirmar, setConfirmar] = useState(false);
  // Posição do aparelho com a precisão (metros) e quando foi lida; só é usada no momento da batida.
  const [local, setLocal] = useState<Posicao | null>(null);
  const [avisoLocal, setAvisoLocal] = useState("");
  // Tentou bater sem localização: pergunta se registra assim mesmo.
  const [perguntarSemLocal, setPerguntarSemLocal] = useState(false);
  const [comprovante, setComprovante] = useState<Comprovante | null>(null);
  const [agora, setAgora] = useState(horaSp);
  const painel = useQuery({
    queryKey: ["sessao-ponto"],
    queryFn: async () => {
      const ida = Date.now();
      const resposta = await api<Painel>("/api/v1/ponto/painel");
      // Diferença entre o celular e a hora oficial do servidor (descontando metade do tempo da viagem).
      if (resposta.data.relogio) diferencaDoServidor = resposta.data.relogio - (ida + Date.now()) / 2;
      return resposta;
    },
    retry: false,
  });
  // Colaborador a quem a empresa deu permissões no ponto de outros: ganha o botão da gestão do ponto.
  const gestao = useQuery({
    queryKey: ["gestao-ponto-sessao"],
    queryFn: () => api<{ abas: Array<{ id: string }> }>("/api/v1/ponto/gestao/sessao"),
    enabled: painel.isSuccess,
    retry: false,
  });
  const sair = useMutation({
    mutationFn: () => api("/api/v1/ponto/logout", { method: "POST" }),
    onSettled: async () => {
      queryClient.removeQueries({ queryKey: ["sessao-ponto"] });
      navigate("/ponto/login");
    },
  });
  const bater = useMutation({
    mutationFn: async ({ aceite, semLocal }: { aceite: boolean; semLocal: boolean }) => {
      // Sem posição ou posição antiga (tela aberta há tempo): tenta uma nova; sem resposta, vai a que tem.
      let posicao = local;
      if (!posicao || Date.now() - posicao.momento > 2 * 60 * 1000) {
        const nova = await lerPosicao({ enableHighAccuracy: true, timeout: posicao ? 4000 : 8000, maximumAge: 0 });
        if ("posicao" in nova) { posicao = nova.posicao; setLocal(nova.posicao); setAvisoLocal(""); }
        else setAvisoLocal(AVISO_LOCAL[nova.falha]);
      }
      // Sem localização, avisa antes e deixa a pessoa decidir. Nunca impede a batida (Portaria 671, art. 74).
      if (!posicao && !semLocal) throw new SemLocalizacao();
      return api<Comprovante>("/api/v1/ponto/bater", {
        method: "POST",
        body: JSON.stringify({ confirmar: aceite, latitude: posicao?.latitude, longitude: posicao?.longitude, precisao: posicao?.precisao ?? undefined }),
      });
    },
    onSuccess: async (resposta) => {
      setErro("");
      setConfirmar(false);
      setPerguntarSemLocal(false);
      setComprovante(resposta.data);
      await queryClient.invalidateQueries({ queryKey: ["sessao-ponto"] });
      await queryClient.invalidateQueries({ queryKey: ["ponto-comprovantes"] });
    },
    onError: (error) => {
      if (error instanceof SemLocalizacao) {
        setPerguntarSemLocal(true);
        setErro("");
        return;
      }
      if (error instanceof ApiError && error.code === "CONFIRMAR_PONTO") {
        setConfirmar(true);
        setErro("");
        return;
      }
      setErro(error instanceof ApiError ? error.message : "Não foi possível registrar o ponto.");
    },
  });

  useEffect(() => {
    const timer = window.setInterval(() => setAgora(horaSp()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  // Pede a localização ao abrir e no botão "Ativar localização" (um toque da pessoa faz o navegador mostrar o pedido,
  // que às vezes ele esconde quando a página pede sozinha).
  const [buscandoLocal, setBuscandoLocal] = useState(false);
  // Hora da última tentativa pelo botão, para a pessoa ver que o clique fez alguma coisa.
  const [tentativa, setTentativa] = useState("");
  const pedirLocal = (opcoes: PositionOptions & { timeout: number }, peloBotao = false) => {
    setBuscandoLocal(true);
    void lerPosicao(opcoes).then((resultado) => {
      setBuscandoLocal(false);
      if (peloBotao) setTentativa(horaSp());
      if ("posicao" in resultado) { setLocal(resultado.posicao); setAvisoLocal(""); }
      else setAvisoLocal(AVISO_LOCAL[resultado.falha]);
    });
  };
  useEffect(() => { pedirLocal({ enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }); }, []);

  if (painel.isLoading) return <div className="grid min-h-dvh place-items-center bg-app px-4 text-sm text-muted">Carregando relógio…</div>;
  // Desligado há até 48 horas: só baixa os comprovantes das suas marcações (Portaria 671, art. 80).
  if (painel.error instanceof ApiError && painel.error.code === "SOMENTE_COMPROVANTES") {
    return (
      <div className="min-h-dvh bg-app px-4 py-6">
        <div className="mx-auto grid max-w-xl gap-4">
          <div className="flex items-center justify-between gap-3">
            <DnaWorkLogo altura={18} />
            <Button type="button" variant="secondary" onClick={() => sair.mutate()}>Sair</Button>
          </div>
          <Alerta tom="info">{painel.error.message} O acesso fica liberado por 48 horas depois do último dia de trabalho.</Alerta>
          <Comprovantes />
        </div>
      </div>
    );
  }
  if (painel.isError || !painel.data) return <PontoLoginPage />;
  const dados = painel.data.data;
  const titulo = dados.acao === "saida" ? "Saída" : "Entrada";
  const cabecalho = (
    <div className="flex items-center justify-between gap-3">
      <div>
        <DnaWorkLogo altura={18} />
        <h1 className="text-2xl font-bold">{dados.nome}</h1>
        <p className="text-sm text-muted">{dados.empresa}</p>
      </div>
      <Button type="button" variant="secondary" onClick={() => sair.mutate()}>Sair</Button>
    </div>
  );
  const moldura = (conteudo: ReactNode) => (
    <div className="min-h-dvh bg-app px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
      <div className="mx-auto grid w-full max-w-lg gap-4">{cabecalho}{conteudo}</div>
    </div>
  );
  // Senha provisória (gerada pelo interno ou redefinida): troca antes de bater ponto.
  if (dados.trocarSenha) return moldura(<SenhaColaborador obrigatoria aoSalvar={() => queryClient.invalidateQueries({ queryKey: ["sessao-ponto"] })} />);
  if (tela === "senha") return moldura(<SenhaColaborador aoVoltar={() => irPara(null)} />);
  if (tela === "solicitacoes") return moldura(<SolicitacoesColaborador aoVoltar={() => irPara(null)} batidaInicial={parametros.get("batida")} />);

  return moldura(
    <>
        {dados.saidasPendentes.length ? (
          <div className="grid gap-2 rounded-[16px] bg-warning-bg px-4 py-3 text-sm text-warning" role="status">
            <p className="font-semibold">Ficou faltando a saída:</p>
            <ul className="grid gap-1">
              {dados.saidasPendentes.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{item.data}, entrada às {item.entrada}</span>
                  <button type="button" className="font-semibold text-link underline" onClick={() => irPara("solicitacoes", item.id)}>Pedir ajuste</button>
                </li>
              ))}
            </ul>
            <p className="text-xs text-warning">Sem a saída, esse dia não conta horas. O próximo toque abre uma batida nova.</p>
          </div>
        ) : null}
        <Card className="grid justify-items-center gap-4 text-center hover:translate-y-0">
          <p className="text-5xl font-bold tabular-nums">{agora}</p>
          {dados.acao === "bloqueado" ? <p className="text-sm font-semibold text-danger">{dados.motivo}</p> : (
            <form className="grid w-full max-w-xs gap-3" onSubmit={(event) => { event.preventDefault(); setErro(""); bater.mutate({ aceite: confirmar, semLocal: false }); }}>
              <p className="text-sm font-semibold">{titulo}</p>
              {avisoLocal ? (
                <div className="grid justify-items-center gap-2 rounded-[12px] bg-app px-3 py-2">
                  <p className="text-xs text-warning">{avisoLocal} Sem a localização, o ponto é registrado do mesmo jeito.</p>
                  <Button type="button" variant="secondary" tamanho="sm" disabled={buscandoLocal} onClick={() => pedirLocal({ enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }, true)}>
                    <MapPin size={14} /> {buscandoLocal ? "Procurando…" : "Ativar localização"}
                  </Button>
                  {tentativa && !buscandoLocal ? <p className="text-xs text-muted">Tentamos de novo às {tentativa} e a localização continua indisponível.</p> : null}
                </div>
              ) : local ? <p className="text-xs text-success">Localização ativada.</p> : null}
              {perguntarSemLocal ? (
                <div className="grid gap-2 rounded-[12px] border border-warning px-3 py-3" role="alert">
                  <p className="text-sm font-semibold text-warning">Você está sem localização.</p>
                  <p className="text-xs text-muted">Se registrar assim, a empresa vai ver esta batida como "sem localização". Ative a localização e tente de novo, ou registre mesmo assim.</p>
                  <Button type="button" variant="secondary" disabled={bater.isPending} onClick={() => bater.mutate({ aceite: confirmar, semLocal: true })}>
                    Registrar sem localização
                  </Button>
                </div>
              ) : null}
              {confirmar ? <p className="text-sm text-warning">A última batida foi há menos de 5 minutos. Envie de novo para confirmar.</p> : null}
              {erro ? <p className="text-sm text-danger" role="alert">{erro}</p> : null}
              <Button type="submit" className="h-12 rounded-full" disabled={bater.isPending}>{bater.isPending ? "Registrando…" : confirmar ? "Confirmar batida" : `Registrar ${titulo.toLowerCase()}`}</Button>
              {/* Aviso ao colaborador (LGPD): a empresa é a controladora e precisa informar a coleta de localização. */}
              <p className="flex items-start justify-center gap-1.5 text-xs text-muted">
                <MapPin size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>Ao registrar o ponto, sua localização no momento da marcação é registrada e enviada à {dados.empresa}. Serve para a empresa conferir o local de trabalho; não é acompanhada em nenhum outro momento.</span>
              </p>
            </form>
          )}
        </Card>
        <div className="grid grid-cols-2 gap-3">
          <Button type="button" variant="secondary" className="h-12" onClick={() => irPara("solicitacoes")}><MessageSquarePlus size={16} /> Solicitações</Button>
          <Button type="button" variant="secondary" className="h-12" onClick={() => irPara("senha")}><KeyRound size={16} /> Alterar senha</Button>
          {gestao.data?.data.abas.length ? (
            // Página inteira nova: a gestão usa as telas do portal com outro endereço de API (ver usarGestaoDoPonto).
            <a href="/ponto/gestao" className="col-span-2 inline-flex h-12 items-center justify-center gap-2 rounded-[12px] bg-ink px-4 text-sm font-semibold text-surface hover:bg-brand-raised"><UsersRound size={16} /> Gestão do ponto da equipe</a>
          ) : null}
        </div>
        {comprovante ? (
          <Card className="hover:translate-y-0">
            <h2 className="font-bold">Comprovante</h2>
            <p className="mt-2 text-sm text-muted">{comprovante.tipo === "entrada" ? "Entrada" : "Saída"} em {comprovante.data} às {comprovante.hora}</p>
            <p className="text-sm text-muted">NSR {comprovante.nsr}</p>
            <BaixarComprovante nsr={comprovante.nsr} className="mt-3" />
          </Card>
        ) : null}
        <Comprovantes />
        <EspelhoDoMes />
        <Card className="hover:translate-y-0">
          <h2 className="font-bold">Últimos registros</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-subtle"><tr><th className="py-2">Data</th><th>Entrada</th><th>Saída</th><th>NSR</th></tr></thead>
              <tbody>
                {dados.registros.map((item) => (
                  <tr key={item.id} className="border-t border-line">
                    <td className="py-2">{item.data}</td>
                    <td>{item.entrada || "—"}</td>
                    <td>{item.saida || "Pendente"}</td>
                    <td>{[item.nsrEntrada, item.nsrSaida].filter(Boolean).join(" / ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {dados.registros.length === 0 ? <p className="py-3 text-sm text-muted">Nenhuma batida ainda.</p> : null}
          </div>
        </Card>
    </>,
  );
}

function Voltar({ aoVoltar }: { aoVoltar: () => void }) {
  return (
    <button type="button" onClick={aoVoltar} className="inline-flex w-fit items-center gap-1 text-sm font-semibold text-link hover:underline">
      <ArrowLeft size={16} /> Voltar ao ponto
    </button>
  );
}

/** Troca da senha do colaborador (a mesma do portal do candidato). Obrigatória quando a senha é provisória. */
function SenhaColaborador({ obrigatoria = false, aoSalvar, aoVoltar }: { obrigatoria?: boolean; aoSalvar?: () => void; aoVoltar?: () => void }) {
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [confirma, setConfirma] = useState("");
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState("");
  const [salva, setSalva] = useState(false);
  const salvar = useMutation({
    mutationFn: () => api("/api/v1/ponto/senha", { method: "POST", body: JSON.stringify({ senhaAtual: atual, senhaNova: nova }) }),
    onSuccess: () => {
      setAtual(""); setNova(""); setConfirma(""); setSalva(true);
      aoSalvar?.();
    },
    onError: (error) => {
      const doServidor = error instanceof ApiError ? error.campos ?? {} : {};
      setCampos(doServidor);
      setErro(Object.keys(doServidor).length ? "" : error instanceof ApiError ? error.message : "Não foi possível trocar a senha.");
    },
  });
  const enviar = () => {
    setSalva(false);
    setErro("");
    const locais: Record<string, string> = {};
    if (nova.length < 6) locais.senhaNova = "Use pelo menos 6 caracteres.";
    else if (nova !== confirma) locais.confirma = "As senhas não conferem.";
    setCampos(locais);
    if (!Object.keys(locais).length) salvar.mutate();
  };
  return (
    <>
      {aoVoltar ? <Voltar aoVoltar={aoVoltar} /> : null}
      <Card className="hover:translate-y-0">
        <h2 className="text-lg font-bold">{obrigatoria ? "Crie uma senha nova" : "Alterar senha"}</h2>
        <p className="mt-1 text-sm text-muted">
          {obrigatoria
            ? "É seu primeiro acesso (ou a empresa criou uma senha nova para você). Crie a sua senha antes de bater o ponto."
            : "Depois de salvar, use a nova senha no próximo login."}
        </p>
        <form className="mt-4 grid gap-4" onSubmit={(event) => { event.preventDefault(); enviar(); }}>
          <Field label={obrigatoria ? "Senha provisória" : "Senha atual"} erro={campos.senhaAtual}>
            <Input type="password" autoComplete="current-password" required value={atual} onChange={(event) => setAtual(event.target.value)} />
          </Field>
          <Field label="Nova senha" dica="pelo menos 6 caracteres" erro={campos.senhaNova}>
            <Input type="password" autoComplete="new-password" minLength={6} required value={nova} onChange={(event) => setNova(event.target.value)} />
          </Field>
          <Field label="Repita a nova senha" erro={campos.confirma}>
            <Input type="password" autoComplete="new-password" minLength={6} required value={confirma} onChange={(event) => setConfirma(event.target.value)} />
          </Field>
          {erro ? <Alerta>{erro}</Alerta> : null}
          {salva ? <Alerta tom="ok">Senha alterada. Use a nova no próximo login.</Alerta> : null}
          <Button type="submit" className="h-12" disabled={salvar.isPending}>{salvar.isPending ? "Salvando…" : "Salvar senha"}</Button>
        </form>
      </Card>
    </>
  );
}

type BatidaAjustavel = { id: number; data: string; dataIso: string; entrada: string | null; saida: string | null; pendenteEntrada: boolean; pendenteSaida: boolean };
type PedidoPonto = { chave: string; origem: "ajuste" | "inclusao"; dataIso: string; data: string; titulo: string; detalhe: string; motivo: string; situacao: "Pendente" | "Aprovada" | "Recusada"; resposta: string | null };
type ListaSolicitacoes = { pedidos: PedidoPonto[]; batidas: BatidaAjustavel[]; hoje: string; desde: string };

const somarDias = (iso: string, dias: number) => {
  const data = new Date(`${iso}T12:00:00Z`);
  data.setUTCDate(data.getUTCDate() + dias);
  return data.toISOString().slice(0, 10);
};
const erroGeral = (error: unknown, padrao: string) => (error instanceof ApiError ? error.message : padrao);
const hhmm = (valor: string | null | undefined) => (valor ?? "").slice(0, 5);
const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const diaDaSemana = (iso: string) => SEMANA[new Date(`${iso}T12:00:00Z`).getUTCDay()];
const dataCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** Quantos dias o espelho mostra de cada vez. */
const POR_PAGINA = 14;

/** Um dia do espelho: as batidas em ordem e o que está pendente. */
type DiaEspelho = { iso: string; batidas: BatidaAjustavel[]; semSaida: boolean; pedidosPendentes: number };

/**
 * Pedidos do colaborador, no formato de espelho de ponto (como os apps de ponto fazem): uma linha por dia com as
 * batidas lado a lado. Toca no dia, corrige o horário errado ou inclui o período que não bateu, e envia tudo de uma vez.
 * Nada muda no ponto até a empresa aprovar (a lei não deixa o sistema criar ou mudar marcação sozinho).
 */
function SolicitacoesColaborador({ aoVoltar, batidaInicial }: { aoVoltar: () => void; batidaInicial?: string | null }) {
  const lista = useQuery({ queryKey: ["ponto-solicitacoes"], queryFn: () => api<ListaSolicitacoes>("/api/v1/ponto/solicitacoes") });
  const [aberto, setAberto] = useState<string | null>(null);
  const [mostrar, setMostrar] = useState(POR_PAGINA);
  const dados = lista.data?.data;
  const pedidos = dados?.pedidos ?? [];
  const dias: DiaEspelho[] = [];
  if (dados) {
    for (let iso = dados.hoje; iso >= dados.desde; iso = somarDias(iso, -1)) {
      // A lista do servidor vem do mais novo para o mais velho; no dia, a primeira batida é a de horário mais cedo.
      const batidas = dados.batidas.filter((batida) => batida.dataIso === iso).reverse();
      dias.push({
        iso,
        batidas,
        semSaida: iso < dados.hoje && batidas.some((batida) => batida.entrada && !batida.saida && !batida.pendenteSaida),
        pedidosPendentes: pedidos.filter((pedido) => pedido.dataIso === iso && pedido.situacao === "Pendente").length,
      });
    }
  }
  // O aviso "ficou faltando a saída" abre direto o dia daquela batida.
  useEffect(() => {
    if (!dados || !batidaInicial || aberto) return;
    const dia = dados.batidas.find((batida) => String(batida.id) === batidaInicial)?.dataIso;
    if (dia) setAberto(dia);
  }, [dados, batidaInicial, aberto]);
  const atencao = dias.filter((dia) => dia.semSaida);
  const linhaDoDia = (dia: DiaEspelho) => (
    <LinhaDia key={dia.iso} dia={dia} aberto={aberto === dia.iso} aoAbrir={() => setAberto(aberto === dia.iso ? null : dia.iso)} aoEnviar={() => setAberto(null)} />
  );
  return (
    <>
      <Voltar aoVoltar={aoVoltar} />
      <Card className="hover:translate-y-0">
        <h2 className="text-lg font-bold">Pedir ajuste no ponto</h2>
        <p className="mt-1 text-sm text-muted">Toque no dia para corrigir um horário ou incluir o que você esqueceu de bater. A empresa precisa aprovar.</p>
        {lista.isLoading ? <p className="mt-4 text-sm text-muted">Carregando…</p> : null}
        {lista.isError ? <div className="mt-4"><Alerta>{erroGeral(lista.error, "Não foi possível carregar suas batidas.")}</Alerta></div> : null}
        {atencao.length ? (
          <div className="mt-4 grid gap-2">
            <p className="text-xs font-bold uppercase tracking-wide text-warning">Precisa de atenção</p>
            <ul className="grid gap-2">{atencao.map(linhaDoDia)}</ul>
          </div>
        ) : null}
        {dias.length ? (
          <div className="mt-4 grid gap-2">
            <p className="text-xs font-bold uppercase tracking-wide text-subtle">Seus dias</p>
            <ul className="grid gap-2">{dias.slice(0, mostrar).filter((dia) => !dia.semSaida).map(linhaDoDia)}</ul>
            {mostrar < dias.length ? (
              <Button type="button" variant="secondary" onClick={() => setMostrar(mostrar + POR_PAGINA)}>Ver dias anteriores</Button>
            ) : <p className="text-center text-xs text-subtle">Dá para pedir ajuste dos últimos 60 dias.</p>}
          </div>
        ) : null}
      </Card>
      <Card className="hover:translate-y-0">
        <h2 className="font-bold">Meus pedidos</h2>
        {!pedidos.length ? <p className="mt-3 text-sm text-muted">Nenhum pedido ainda.</p> : (
          <ul className="mt-3 grid gap-3">
            {pedidos.map((pedido) => (
              <li key={pedido.chave} className="grid gap-1 border-t border-line pt-3 text-sm first:border-0 first:pt-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{pedido.data} · {pedido.titulo}</span>
                  <Badge value={pedido.situacao.toLowerCase()}>{pedido.situacao}</Badge>
                </div>
                <span className="text-muted">{pedido.detalhe} · {pedido.motivo}</span>
                {pedido.resposta ? <span className="text-muted">Resposta da empresa: {pedido.resposta}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

/** Linha do espelho: data, dia da semana e os períodos (entrada–saída). Aberta, mostra o editor do dia. */
function LinhaDia({ dia, aberto, aoAbrir, aoEnviar }: { dia: DiaEspelho; aberto: boolean; aoAbrir: () => void; aoEnviar: () => void }) {
  const fimDeSemana = ["Sáb", "Dom"].includes(diaDaSemana(dia.iso));
  return (
    <li className={`overflow-hidden rounded-[16px] ring-1 ${aberto ? "ring-primary" : dia.semSaida ? "ring-warning/40" : "ring-line"} ${dia.semSaida ? "bg-warning-bg" : "bg-surface"}`}>
      <button type="button" onClick={aoAbrir} aria-expanded={aberto}
        className="grid w-full grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left transition hover:bg-hover">
        <span className={`grid leading-tight ${fimDeSemana ? "text-subtle" : ""}`}>
          <span className="text-xs font-semibold uppercase">{diaDaSemana(dia.iso)}</span>
          <span className="text-sm font-bold tabular-nums">{dataCurta(dia.iso)}</span>
        </span>
        <span className="flex flex-wrap gap-1.5">
          {dia.batidas.length ? dia.batidas.map((batida) => (
            <span key={batida.id} className="inline-flex items-center gap-1 rounded-md bg-sunken px-2 py-1 text-xs font-semibold tabular-nums text-ink">
              {hhmm(batida.entrada) || "—"}
              <span className="text-subtle">→</span>
              {batida.saida ? hhmm(batida.saida) : <span className="text-warning">sem saída</span>}
            </span>
          )) : <span className="text-xs text-subtle">Sem batidas</span>}
        </span>
        <span className="flex items-center gap-1.5">
          {dia.pedidosPendentes ? <Badge value="pendente">{dia.pedidosPendentes === 1 ? "1 pedido" : `${dia.pedidosPendentes} pedidos`}</Badge> : null}
          <ChevronDown size={16} className={`text-subtle transition ${aberto ? "rotate-180" : ""}`} />
        </span>
      </button>
      {aberto ? <EditorDia dia={dia} aoEnviar={aoEnviar} /> : null}
    </li>
  );
}

/**
 * Editor do dia: cada período com a entrada e a saída já preenchidas; a pessoa muda só o que está errado (vira pedido
 * de ajuste) e pode incluir períodos que não bateu (vira pedido de inclusão). Um motivo só para tudo.
 */
function EditorDia({ dia, aoEnviar }: { dia: DiaEspelho; aoEnviar: () => void }) {
  const queryClient = useQueryClient();
  const [horarios, setHorarios] = useState<Record<string, string>>(() =>
    Object.fromEntries(dia.batidas.flatMap((batida) => [[`${batida.id}-entrada`, hhmm(batida.entrada)], [`${batida.id}-saida`, hhmm(batida.saida)]])));
  const [novos, setNovos] = useState<Array<{ entrada: string; saida: string }>>(() => (dia.batidas.length ? [] : [{ entrada: "", saida: "" }]));
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const [enviado, setEnviado] = useState(false);
  const mudancas = dia.batidas.flatMap((batida) => (["entrada", "saida"] as const)
    .filter((tipo) => horarios[`${batida.id}-${tipo}`] && horarios[`${batida.id}-${tipo}`] !== hhmm(batida[tipo]))
    .map((tipo) => ({ idPonto: batida.id, tipo, hora: horarios[`${batida.id}-${tipo}`] })));
  const inclusoes = novos.filter((novo) => novo.entrada || novo.saida);
  const enviar = useMutation({
    mutationFn: async () => {
      // Um pedido por horário mudado e um por período incluído; para no primeiro erro e diz qual foi.
      for (const mudanca of mudancas) {
        await api("/api/v1/ponto/solicitacoes", { method: "POST", body: JSON.stringify({ ...mudanca, motivo }) })
          .catch((error) => { throw new Error(`${mudanca.tipo === "entrada" ? "Entrada" : "Saída"} ${mudanca.hora}: ${erroGeral(error, "não foi possível enviar.")}`); });
      }
      for (const novo of inclusoes) {
        await api("/api/v1/ponto/inclusoes", { method: "POST", body: JSON.stringify({ data: dia.iso, entrada: novo.entrada, saida: novo.saida, motivo }) })
          .catch((error) => { throw new Error(`Período ${novo.entrada || "?"}–${novo.saida || "?"}: ${erroGeral(error, "não foi possível enviar.")}`); });
      }
    },
    onSuccess: () => setEnviado(true),
    onError: (error) => setErro(error instanceof Error ? error.message : "Não foi possível enviar."),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: ["ponto-solicitacoes"] });
      await queryClient.invalidateQueries({ queryKey: ["sessao-ponto"] });
    },
  });
  if (enviado) {
    return (
      <div className="grid gap-3 border-t border-line px-3 py-3">
        <Alerta tom="ok">Pedido enviado. O ponto muda só depois que a empresa aprovar; acompanhe em "Meus pedidos".</Alerta>
        <Button type="button" variant="secondary" onClick={aoEnviar}>Fechar</Button>
      </div>
    );
  }
  const nada = !mudancas.length && !inclusoes.length;
  const campoHora = (chave: string, original: string, pendente: boolean, rotulo: string) => {
    const valor = horarios[chave] ?? "";
    const mudou = valor !== original;
    return (
      <label className="grid gap-1 text-xs font-semibold text-muted">
        {rotulo}
        <Input type="time" aria-label={`${rotulo} ${dataCurta(dia.iso)}`} disabled={pendente} value={valor}
          className={mudou ? "border-primary ring-2 ring-primary/25" : !original ? "border-warning" : ""}
          onChange={(event) => { setErro(""); setHorarios({ ...horarios, [chave]: event.target.value }); }} />
        <span className="min-h-4 font-normal">
          {pendente ? <span className="text-warning">pedido esperando a empresa</span>
            : mudou ? <span className="text-link">antes: {original || "sem horário"}</span>
            : !original ? <span className="text-warning">não registrada</span> : null}
        </span>
      </label>
    );
  };
  return (
    <form className="grid gap-3 border-t border-line px-3 py-3" onSubmit={(event) => { event.preventDefault(); setErro(""); enviar.mutate(); }}>
      {dia.batidas.map((batida, indice) => (
        <div key={batida.id} className="grid gap-1">
          <p className="text-xs font-bold text-muted">{dia.batidas.length > 1 ? `${indice + 1}º período` : "Período"}</p>
          <div className="grid grid-cols-2 gap-3">
            {campoHora(`${batida.id}-entrada`, hhmm(batida.entrada), batida.pendenteEntrada, "Entrada")}
            {campoHora(`${batida.id}-saida`, hhmm(batida.saida), batida.pendenteSaida, "Saída")}
          </div>
        </div>
      ))}
      {novos.map((novo, indice) => (
        <div key={indice} className="grid gap-1 rounded-[12px] bg-orange-50 p-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-link">Período que não bati</p>
            <button type="button" className="text-xs font-semibold text-muted hover:text-danger" onClick={() => setNovos(novos.filter((_, i) => i !== indice))}>Remover</button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {(["entrada", "saida"] as const).map((tipo) => (
              <label key={tipo} className="grid gap-1 text-xs font-semibold text-muted">
                {tipo === "entrada" ? "Entrada" : "Saída"}
                <Input type="time" required aria-label={`${tipo === "entrada" ? "Entrada" : "Saída"} do período incluído`} value={novo[tipo]}
                  onChange={(event) => { setErro(""); setNovos(novos.map((item, i) => (i === indice ? { ...item, [tipo]: event.target.value } : item))); }} />
              </label>
            ))}
          </div>
        </div>
      ))}
      <button type="button" className="inline-flex w-fit items-center gap-1 text-sm font-semibold text-link hover:underline"
        onClick={() => setNovos([...novos, { entrada: "", saida: "" }])}>
        <Plus size={15} /> Incluir período que não bati
      </button>
      <Field label="Motivo">
        <Textarea required maxLength={255} rows={2} placeholder="Ex.: esqueci de bater a saída; o celular ficou sem internet." value={motivo} onChange={(event) => setMotivo(event.target.value)} />
      </Field>
      {erro ? <Alerta>{erro}</Alerta> : null}
      <Button type="submit" className="h-11" disabled={enviar.isPending || nada}>
        {enviar.isPending ? "Enviando…" : nada ? "Mude um horário ou inclua um período" : `Enviar ${mudancas.length + inclusoes.length === 1 ? "pedido" : `${mudancas.length + inclusoes.length} pedidos`}`}
      </Button>
    </form>
  );
}

function mascaraCpf(valor: string) {
  const digitos = valor.replace(/\D/g, "").slice(0, 11);
  return digitos
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
}

/** Quanto o relógio do celular está atrás (+) ou adiantado (-) da hora oficial do servidor, em ms. */
let diferencaDoServidor = 0;

/** Relógio da tela de bater ponto: a hora oficial do servidor (Hora Legal), com segundos (Portaria 671, Anexo IX). */
function horaSp() {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(new Date(Date.now() + diferencaDoServidor));
}

/** Baixa o Comprovante de Registro de Ponto (PDF assinado) de uma marcação. */
function BaixarComprovante({ nsr, className = "", compacto = false }: { nsr: number; className?: string; compacto?: boolean }) {
  const baixando = useMutation({ mutationFn: () => baixar(`/api/v1/ponto/comprovante/${nsr}`, `comprovante-${nsr}.pdf`) });
  return (
    <div className={className}>
      <Button type="button" variant="secondary" className={compacto ? "h-9 px-3" : "h-10"} onClick={() => baixando.mutate()} disabled={baixando.isPending}>
        <FileDown size={16} /> {baixando.isPending ? "Gerando..." : compacto ? "PDF" : "Baixar comprovante (PDF)"}
      </Button>
      {baixando.isError ? <p className="mt-1 text-xs font-semibold text-danger">{baixando.error instanceof ApiError ? baixando.error.message : "Não foi possível baixar."}</p> : null}
    </div>
  );
}

/** Comprovantes das marcações recentes (a Portaria 671 garante pelo menos as últimas 48 horas). */
function Comprovantes() {
  const lista = useQuery({
    queryKey: ["ponto-comprovantes"],
    queryFn: () => api<{ dias: number; marcacoes: Array<{ nsr: number; quando: string }> }>("/api/v1/ponto/comprovantes"),
  });
  const dados = lista.data?.data;
  if (!dados) return null;
  return (
    <Card className="hover:translate-y-0">
      <h2 className="font-bold">Comprovantes</h2>
      <p className="mt-1 text-sm text-muted">Suas marcações dos últimos {dados.dias} dias. Cada comprovante é um PDF assinado digitalmente.</p>
      {dados.marcacoes.length ? (
        <ul className="mt-3 divide-y divide-line">
          {dados.marcacoes.map((marcacao) => (
            <li key={marcacao.nsr} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span><span className="font-semibold tabular-nums">{marcacao.quando}</span> <span className="text-muted">· NSR {marcacao.nsr}</span></span>
              <BaixarComprovante nsr={marcacao.nsr} compacto />
            </li>
          ))}
        </ul>
      ) : <p className="py-3 text-sm text-muted">Nenhuma marcação nesse período.</p>}
    </Card>
  );
}

/** Espelho de ponto do mês (Portaria 671, art. 84: o trabalhador acessa pelo sistema, ao menos mensalmente). */
function EspelhoDoMes() {
  const meses = (() => {
    const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    const [ano, mes] = hoje.split("-").map(Number);
    return Array.from({ length: 12 }, (_, i) => {
      const data = new Date(Date.UTC(ano, mes - 1 - i, 1));
      const de = data.toISOString().slice(0, 10);
      const fim = new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
      const rotulo = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(data);
      return { de, ate: i === 0 ? hoje : fim, rotulo: rotulo.charAt(0).toUpperCase() + rotulo.slice(1) };
    });
  })();
  const [escolhido, setEscolhido] = useState(0);
  const baixando = useMutation({ mutationFn: () => baixar(`/api/v1/ponto/espelho?de=${meses[escolhido].de}&ate=${meses[escolhido].ate}`, "espelho-ponto.pdf") });
  return (
    <Card className="hover:translate-y-0">
      <h2 className="font-bold">Espelho de ponto</h2>
      <p className="mt-1 text-sm text-muted">Todas as suas marcações do mês, com a jornada e as horas, em PDF.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Select aria-label="Mês do espelho" className="w-auto" value={escolhido} onChange={(event) => setEscolhido(Number(event.target.value))}>
          {meses.map((mes, i) => <option key={mes.de} value={i}>{mes.rotulo}</option>)}
        </Select>
        <Button type="button" variant="secondary" className="h-10" onClick={() => baixando.mutate()} disabled={baixando.isPending}>
          <FileDown size={16} /> {baixando.isPending ? "Gerando..." : "Baixar espelho"}
        </Button>
      </div>
      {baixando.isError ? <p className="mt-1 text-xs font-semibold text-danger">{baixando.error instanceof ApiError ? baixando.error.message : "Não foi possível gerar o espelho."}</p> : null}
    </Card>
  );
}
