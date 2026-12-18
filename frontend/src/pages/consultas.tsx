import { ArrowLeft, ArrowRight, Briefcase, CalendarDays, ChevronRight, Clock, Download, ExternalLink, FileText, Plus, Search, ShieldCheck, UserCheck, Users, Wallet, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, api, baixar } from "../lib/api";
import { filtrar } from "../lib/busca";
import { dataBr, dinheiro, haQuantoTempo, primeiroNome } from "../lib/formato";
import { Alerta, Badge, Button, CabecalhoPagina, Card, CardTitulo, Empty, Field, FiltroChips, Input, LinkAcao, Resumo, Skeleton, StatCard, Textarea, botao, chave, cn } from "../components/ui";

type Linha = Record<string, string | number | null>;
export type Acesso = { href: string; label: string };
export type VagaLinha = { id: string; codigo: string | null; cargo: string | null; contrato: string | null; vagas: number | string | null; salario: string | null; cidade: string | null; periodo: string | null; situacao: string; dataabertura: string | null; aceita_medio?: boolean | null; empresa?: string };
type PainelDados = { empresa: string; cnpj: string; colaboradoresAtivos: number; vagasAbertas: number; contratos: number; batidasMes: number; pontoAtivo: boolean; responsavelPonto?: { nome: string } | null };

const ICONES: Record<string, LucideIcon> = {
  "/colaboradores": Users,
  "/vagas": Briefcase,
  "/contratados": UserCheck,
  "/ponto/relatorio": Clock,
  "/faturas": Wallet,
  "/relatorios/encaminhamentos": ArrowRight,
  "/relatorios/documentos": FileText,
  "/relatorios/seguro": ShieldCheck,
  "/relatorios/calendario": CalendarDays,
};

export function Inicio({ acessos = [], nome, abrirVaga }: { acessos?: Acesso[]; nome: string; abrirVaga: string | null }) {
  const painel = useQuery({ queryKey: ["painel-empresa"], queryFn: () => api<PainelDados>("/api/v1/empresa/painel") });
  const liberado = (href: string) => acessos.some((acesso) => acesso.href === href);
  const vagas = useQuery({
    queryKey: ["/api/v1/empresa/vagas", ""],
    queryFn: () => api<VagaLinha[]>("/api/v1/empresa/vagas?q="),
    enabled: liberado("/vagas"),
  });
  const saudacao = (() => {
    const hora = Number(new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
    return hora < 12 ? "Bom dia" : hora < 18 ? "Boa tarde" : "Boa noite";
  })();
  const hoje = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "long" }).format(new Date());

  if (painel.isLoading) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6" role="status" aria-label="Carregando o painel">
        <Skeleton className="h-48 rounded-[24px]" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-40" />)}</div>
        <Skeleton className="h-72" />
      </div>
    );
  }
  if (painel.isError || !painel.data) return <Alerta>Não foi possível carregar o início desta empresa. Atualize a página em instantes.</Alerta>;
  const dados = painel.data.data;
  const indicadores: Array<{ titulo: string; valor: number; href: string; icone: LucideIcon; texto: string }> = [
    { titulo: "Colaboradores ativos", valor: dados.colaboradoresAtivos, href: "/colaboradores", icone: Users, texto: "Pessoas trabalhando hoje" },
    { titulo: "Vagas em aberto", valor: dados.vagasAbertas, href: "/vagas", icone: Briefcase, texto: "Em seleção com a DNA Work" },
    { titulo: "Contratações", valor: dados.contratos, href: "/contratados", icone: UserCheck, texto: "Desde o início da parceria" },
  ];
  if (dados.pontoAtivo) indicadores.push({ titulo: "Batidas no mês", valor: dados.batidasMes, href: "/ponto/relatorio", icone: Clock, texto: "Registros de ponto" });
  const abertas = (vagas.data?.data ?? []).filter((vaga) => chave(vaga.situacao) === "aberta").slice(0, 5);
  const atalhos = acessos.filter((acesso) => !indicadores.some((item) => item.href === acesso.href));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <section aria-label="Boas-vindas" className="on-brand hero-banner-bg rounded-[24px] p-6 text-on-brand shadow-card sm:p-8">
        <div className="flex flex-col justify-between gap-6 xl:flex-row xl:items-center">
          <div className="min-w-0 max-w-xl">
            <p className="text-[12px] font-semibold uppercase leading-4 tracking-[1px] text-orange-400">{hoje}</p>
            <h1 className="mt-2 font-display text-[28px] font-bold leading-[34px] text-on-brand [text-wrap:balance] sm:text-[36px] sm:leading-[40px]">
              {saudacao}{primeiroNome(nome) ? `, ${primeiroNome(nome)}` : ""}!
            </h1>
            <p className="mt-2.5 text-[15px] leading-[22px] text-on-brand-muted sm:text-[16px] sm:leading-6">
              {[dados.empresa, dados.cnpj].filter(Boolean).join(" · ")}
            </p>
          </div>
          {abrirVaga || liberado("/vagas") ? (
            <div className="flex shrink-0 flex-wrap items-center gap-3">
              {abrirVaga ? <Link to={abrirVaga} className={botao("primary", "botao")}><Plus size={18} /> Abrir nova vaga</Link> : null}
              {liberado("/vagas") ? <Link to="/vagas" className={botao("on-brand", "botao")}>Ver vagas</Link> : null}
            </div>
          ) : null}
        </div>
      </section>

      <section className={`grid gap-4 sm:grid-cols-2 ${indicadores.length > 3 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`} aria-label="Números da empresa">
        {indicadores.map((item) => (
          <StatCard key={item.href} rotulo={item.titulo} valor={item.valor.toLocaleString("pt-BR")} contexto={item.texto} icone={item.icone} to={liberado(item.href) ? item.href : undefined} />
        ))}
      </section>

      {!dados.pontoAtivo ? <LigarPonto pedirResponsavel={!dados.responsavelPonto} /> : null}
      {dados.pontoAtivo && dados.responsavelPonto === null ? <ResponsavelPonto /> : null}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {liberado("/vagas") ? (
          <Card className="p-0">
            <div className="px-6 pb-2 pt-6">
              <CardTitulo titulo="Vagas em aberto" subtitulo="As mais recentes. Abra para ver os detalhes." acao={<LinkAcao to="/vagas">Ver todas as vagas</LinkAcao>} />
            </div>
            {vagas.isLoading ? <div className="grid gap-2 p-6 pt-2">{Array.from({ length: 3 }).map((_, index) => <Skeleton key={index} className="h-14" />)}</div> : null}
            {vagas.isError ? <div className="p-6 pt-2"><Alerta>Não foi possível carregar as vagas.</Alerta></div> : null}
            {!vagas.isLoading && !vagas.isError && abertas.length === 0 ? (
              <div className="p-6 pt-2">
                <Empty icone={Briefcase} titulo="Nenhuma vaga em aberto" texto="Quando precisar contratar, abra uma vaga e a DNA Work começa a seleção." acao={abrirVaga ? <Link to={abrirVaga} className={botao("primary", "botao")}><Plus size={18} /> Abrir nova vaga</Link> : null} />
              </div>
            ) : null}
            {abertas.length ? (
              <ul className="divide-y divide-line px-2 pb-2">
                {abertas.map((vaga) => (
                  <li key={vaga.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[12px] px-4 py-4 transition-colors hover:bg-hover">
                    <div className="min-w-0 flex-1 basis-full sm:basis-0">
                      <p className="truncate text-[15px] font-semibold leading-[22px] text-ink">{vaga.cargo || "Vaga"}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        {vaga.contrato ? <Badge value={vaga.contrato}>{vaga.contrato}</Badge> : null}
                        <span className="text-[13px] text-muted">{[vaga.cidade, haQuantoTempo(vaga.dataabertura) ? `aberta ${haQuantoTempo(vaga.dataabertura)}` : null].filter(Boolean).join(" · ")}</span>
                      </div>
                    </div>
                    <div className="mr-auto text-left sm:mr-0 sm:text-right">
                      <p className="font-display text-[18px] font-bold leading-6 tabular-nums text-ink">{vaga.vagas ?? "—"}</p>
                      <p className="text-[12px] leading-4 text-muted">{Number(vaga.vagas) === 1 ? "posição" : "posições"}</p>
                    </div>
                    <Link to={`/vagas/${vaga.id}`} className={botao("secondary", "botao", "sm")}>Abrir vaga</Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        ) : <div className="hidden lg:block" />}

        {atalhos.length ? (
          <Card className="p-0">
            <div className="px-6 pb-2 pt-6"><CardTitulo titulo="Acesso rápido" /></div>
            <ul className="grid gap-1 p-3 pt-1">
              {atalhos.map((acesso) => {
                const Icone = ICONES[acesso.href] ?? FileText;
                return (
                  <li key={acesso.href}>
                    <Link to={acesso.href} className="flex items-center gap-3 rounded-[12px] px-3 py-2.5 text-[15px] font-medium text-ink transition-colors hover:bg-hover">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-orange-100 text-link"><Icone size={18} /></span>
                      <span className="flex-1">{acesso.label}</span>
                      <ChevronRight size={16} className="text-subtle" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Campo de busca igual em todas as listas: fechado é só a lupa; ao clicar, abre deslizando até a largura toda, com a
 * seta para voltar. Com texto digitado ele fica aberto (a lista está filtrada); voltar limpa a busca e fecha.
 * Esc limpa (e, vazio, fecha); clicar fora só fecha se estiver vazio.
 */
export function CampoBusca({ valor, onChange, placeholder }: { valor: string; onChange: (valor: string) => void; placeholder: string }) {
  const [aberto, setAberto] = useState(() => valor.trim() !== "");
  const caixa = useRef<HTMLDivElement>(null);
  const lupa = useRef<HTMLButtonElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  // Fechando: o campo continua na tela, encolhendo e sumindo, até a caixa voltar ao tamanho da lupa.
  const [fechando, setFechando] = useState(false);
  const [lupaVoltou, setLupaVoltou] = useState(false);
  const aberta = aberto || valor.trim() !== "";
  const focarLupa = useRef(false);

  useEffect(() => {
    if (!aberta) return;
    const fora = (evento: PointerEvent) => {
      if (!caixa.current?.contains(evento.target as Node) && !campo.current?.value.trim()) recolher(false);
    };
    document.addEventListener("pointerdown", fora);
    return () => document.removeEventListener("pointerdown", fora);
  }, [aberta]);

  // Segurança: se a transição não terminar (aba em segundo plano, por exemplo), a lupa volta mesmo assim.
  useEffect(() => {
    if (!fechando) return;
    const timer = window.setTimeout(terminarDeFechar, 600);
    return () => window.clearTimeout(timer);
  }, [fechando]);

  function recolher(devolverFoco: boolean) {
    focarLupa.current = devolverFoco;
    setAberto(false);
    setFechando(true);
  }

  function terminarDeFechar() {
    setFechando(false);
    setLupaVoltou(true);
    // Devolve o foco para a lupa (quem usa teclado não se perde).
    if (focarLupa.current) window.requestAnimationFrame(() => lupa.current?.focus());
  }

  function fechar() {
    onChange("");
    recolher(true);
  }

  return (
    <div ref={caixa} className="campo-busca min-w-0" style={{ width: aberta ? "100%" : "2.75rem" }}
      onTransitionEnd={(evento) => { if (fechando && evento.target === evento.currentTarget && evento.propertyName === "width") terminarDeFechar(); }}>
      {aberta || fechando ? (
        <div className={cn("flex items-center gap-1.5", fechando ? "campo-busca-saindo" : "campo-busca-aberto")}>
          <button type="button" onClick={fechar} aria-label="Fechar a busca"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] text-muted transition-colors hover:bg-sunken hover:text-ink focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)]/10 active:scale-[0.97]">
            <ArrowLeft size={18} />
          </button>
          <div className="relative min-w-0 flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
            <Input ref={campo} className="pl-9" type="search" autoFocus aria-label={placeholder} placeholder={placeholder} value={valor}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                if (valor) onChange(""); else fechar();
              }} />
          </div>
        </div>
      ) : (
        <button ref={lupa} type="button" onClick={() => { setLupaVoltou(false); setAberto(true); }} aria-label={placeholder} title={placeholder} aria-expanded={false}
          className={cn("grid h-11 w-11 place-items-center rounded-[12px] border-[1.5px] border-control bg-surface text-muted transition-colors hover:border-ink hover:text-ink focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--focus-ring)]/10 active:scale-[0.97]", lupaVoltou ? "campo-busca-lupa-volta" : "")}>
          <Search size={18} />
        </button>
      )}
    </div>
  );
}

/** Valor de célula: situação e modalidade viram selo; datas ficam no formato brasileiro. */
export function Celula({ chave: coluna, valor }: { chave: string; valor: string | number | null | undefined }) {
  const texto = valor === null || valor === undefined || String(valor).trim() === "" ? "—" : String(valor);
  if (texto === "—") return <span className="text-subtle">—</span>;
  if (["situacao", "modalidade", "contrato"].includes(coluna)) return <Badge value={texto}>{texto}</Badge>;
  if (/^data|inicio$|^fim$|abertura|datainicio|datacadastro|data_entrevista/.test(coluna)) return <span className="whitespace-nowrap tabular-nums">{dataBr(texto)}</span>;
  return <>{texto}</>;
}

export function Consulta({ titulo, descricao, caminho, colunas, linkNome, linkColuna = "nome", filtroStatus = false, rotuloInativos = "Inativos", singular = "registro", plural = "registros", acoes }: {
  titulo: string;
  descricao?: string;
  caminho: string;
  colunas: Array<{ chave: string; titulo: string }>;
  linkNome?: (linha: Linha) => string | null;
  linkColuna?: string;
  filtroStatus?: boolean;
  rotuloInativos?: string;
  singular?: string;
  plural?: string;
  acoes?: ReactNode;
}) {
  // Busca inteligente: a lista vem inteira e filtra enquanto digita (sem acento, várias palavras, CPF, datas).
  const [busca, setBusca] = useState("");
  const [status, setStatus] = useState<"todos" | "ativo" | "inativo">(filtroStatus ? "ativo" : "todos");
  const lista = useQuery({
    queryKey: [caminho, filtroStatus ? status : ""],
    queryFn: () => api<Linha[]>(`${caminho}${filtroStatus ? `?status=${status}` : ""}`),
  });
  const linhas = filtrar(lista.data?.data ?? [], busca);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <CabecalhoPagina titulo={titulo} descricao={descricao} acoes={acoes} />
      <Card className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-[16rem] flex-1">
          <CampoBusca valor={busca} onChange={setBusca} placeholder="Buscar por nome, cargo, CPF, jornada…" />
        </div>
        {filtroStatus ? (
          <FiltroChips rotulo="Situação" valor={status} onChange={setStatus} opcoes={[{ id: "ativo", rotulo: "Ativos" }, { id: "inativo", rotulo: rotuloInativos }, { id: "todos", rotulo: "Todos" }]} />
        ) : null}
      </Card>
      <Resumo total={linhas.length} singular={singular} plural={plural} carregando={lista.isLoading} />
      {lista.isError ? <Alerta>{lista.error instanceof ApiError ? lista.error.message : "Não foi possível carregar esta lista."}</Alerta> : null}
      {lista.isLoading ? <Skeleton className="h-64" /> : null}
      {!lista.isLoading && !lista.isError && linhas.length === 0 ? (
        <Empty titulo={busca ? "Nada encontrado" : "Nenhum registro ainda"} texto={busca ? "Confira a grafia ou limpe a busca para ver tudo." : filtroStatus && status !== "todos" ? "Não há ninguém nesta situação. Veja a aba Todos." : "Assim que houver registros desta empresa, eles aparecem aqui."} />
      ) : null}
      {!lista.isLoading && linhas.length ? <TabelaLinhas linhas={linhas} colunas={colunas} linkNome={linkNome} linkColuna={linkColuna} /> : null}
    </div>
  );
}

/** Tabela no computador e cartões no celular, com as mesmas informações. */
export function TabelaLinhas({ linhas, colunas: colunasRecebidas, linkNome, linkColuna = "nome", acao }: {
  linhas: Array<Record<string, string | number | null>>;
  colunas: Array<{ chave: string; titulo: string }>;
  linkNome?: (linha: Record<string, string | number | null>) => string | null;
  linkColuna?: string;
  /** Botões no fim de cada linha (ex.: apagar). */
  acao?: (linha: Record<string, string | number | null>) => ReactNode;
}) {
  // Grupo de empresas: a lista vem de todas e cada linha diz de qual empresa é (coluna logo após o nome).
  if (linhas.some((linha) => linha.empresa) && !colunasRecebidas.some((coluna) => coluna.chave === "empresa")) {
    const posicao = Math.max(colunasRecebidas.findIndex((coluna) => coluna.chave === linkColuna), 0) + 1;
    colunasRecebidas = [...colunasRecebidas.slice(0, posicao), { chave: "empresa", titulo: "Empresa" }, ...colunasRecebidas.slice(posicao)];
  }
  const colunas = colunasRecebidas;
  const [principal, ...resto] = [colunas.find((coluna) => coluna.chave === linkColuna) ?? colunas[0], ...colunas.filter((coluna) => coluna.chave !== linkColuna)];
  return (
    <Card className="p-0">
      <div className="hidden overflow-x-auto md:block">
        <table className="data-table">
          <thead><tr>{colunas.map((coluna) => <th key={coluna.chave}>{coluna.titulo}</th>)}<th><span className="sr-only">Abrir</span></th></tr></thead>
          <tbody>
            {linhas.map((linha, index) => {
              const href = linkNome?.(linha) ?? null;
              return (
                <tr key={String(linha.id ?? linha.id_candidato ?? index)}>
                  {colunas.map((coluna) => (
                    <td key={coluna.chave} className={coluna.chave === linkColuna ? "max-w-72" : ""}>
                      {coluna.chave === linkColuna && href ? <Link className="block truncate" to={href}>{String(linha[coluna.chave] ?? "Abrir")}</Link> : <Celula chave={coluna.chave} valor={linha[coluna.chave]} />}
                    </td>
                  ))}
                  <td className="w-px whitespace-nowrap text-right">
                    <div className="flex items-center justify-end gap-1">
                      {href ? <Link to={href} aria-label="Abrir" className="inline-flex items-center gap-1 rounded-[12px] px-2 py-1 text-xs">Abrir <ChevronRight size={14} /></Link> : null}
                      {acao?.(linha)}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-line md:hidden">
        {linhas.map((linha, index) => {
          const href = linkNome?.(linha) ?? null;
          const titulo = String(linha[principal.chave] ?? "—");
          return (
            <li key={String(linha.id ?? linha.id_candidato ?? index)} className="grid gap-2 px-4 py-3">
              {href ? <Link to={href} className="flex items-center justify-between gap-2 font-semibold text-link">{titulo}<ChevronRight size={16} className="shrink-0 text-subtle" /></Link> : <p className="font-semibold text-ink">{titulo}</p>}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                {resto.map((coluna) => (
                  <div key={coluna.chave} className="min-w-0">
                    <dt className="text-xs text-muted">{coluna.titulo}</dt>
                    <dd className="truncate text-ink"><Celula chave={coluna.chave} valor={linha[coluna.chave]} /></dd>
                  </div>
                ))}
              </dl>
              {acao ? <div className="flex justify-end">{acao(linha)}</div> : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function Faturas() {
  const [situacao, setSituacao] = useState<"aberta" | "paga" | "todas" | "contestacoes">("aberta");
  const lista = useQuery({
    queryKey: ["faturas-empresa", situacao],
    queryFn: () => api<Array<{ id: string; valor: string | null; vencimento: string | null; pagamento: string | null; link: string | null; situacao: string; competencia: string | null; relatorio?: boolean; contestacao?: string | null; notas?: NotaDaFatura[]; empresa?: string }>>(`/api/v1/empresa/faturas?situacao=${situacao === "contestacoes" ? "todas" : situacao}`),
    enabled: situacao !== "contestacoes",
  });
  const linhas = lista.data?.data ?? [];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <CabecalhoPagina titulo="Faturas" descricao="Boletos da DNA Work para esta empresa. Nas abertas, use Pagar para abrir o boleto ou o Pix. As faturas em conferência ainda não têm boleto: confira o relatório e, se algo estiver errado, conteste." />
      <FiltroChips rotulo="Situação da fatura" valor={situacao} onChange={setSituacao} opcoes={[{ id: "aberta", rotulo: "Abertas" }, { id: "paga", rotulo: "Pagas" }, { id: "todas", rotulo: "Todas" }, { id: "contestacoes", rotulo: "Contestações" }]} />
      {situacao === "contestacoes" ? <MinhasContestacoes /> : null}
      {situacao !== "contestacoes" && lista.isError ? <Alerta>Não foi possível carregar as faturas.</Alerta> : null}
      {situacao !== "contestacoes" && lista.isLoading ? <Skeleton className="h-48" /> : null}
      {situacao !== "contestacoes" && !lista.isLoading && !lista.isError && linhas.length === 0 ? <Empty titulo={situacao === "aberta" ? "Nenhuma fatura em aberto" : "Nenhuma fatura nesta situação"} texto={situacao === "aberta" ? "Tudo em dia por aqui." : "Troque a situação para ver as outras faturas."} /> : null}
      {situacao !== "contestacoes" && linhas.length ? (
        <Card className="p-0">
          <ul className="divide-y divide-line">
            {linhas.map((linha) => (
              <li key={linha.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[16px] bg-orange-50 text-link"><Wallet size={18} /></span>
                <div className="min-w-0 flex-1">
                  <Link to={`/faturas/${linha.id}`} className="block truncate font-semibold text-ink hover:text-link">{linha.competencia || "Fatura"}</Link>
                  {linha.empresa ? <p className="truncate text-xs font-semibold text-muted">{linha.empresa}</p> : null}
                  <p className="text-xs text-muted">{linha.situacao === "Em conferência" ? "Confira o relatório. O boleto vem depois." : <>Vencimento {dataBr(linha.vencimento)}{linha.pagamento ? ` · Pago em ${dataBr(linha.pagamento)}` : ""}</>}</p>
                </div>
                <p className="text-base font-bold tabular-nums text-ink">{linha.valor ? dinheiro(linha.valor) : "—"}</p>
                <Badge value={linha.situacao} tom={linha.situacao === "Em conferência" ? "warning" : undefined}>{linha.situacao}</Badge>
                {linha.contestacao ? <SeloContestacao situacao={linha.contestacao} /> : null}
                {linha.relatorio ? <Link to={`/faturas/${linha.id}`} className={botao(linha.situacao === "Em conferência" ? "primary" : "secondary", "botao", "sm")}>{linha.situacao === "Em conferência" ? "Conferir relatório" : "Relatório"}</Link> : null}
                {linha.situacao === "Paga" ? linha.notas?.map((nota) => <BotoesNota key={nota.id} fatura={linha.id} nota={nota} varias={(linha.notas?.length ?? 0) > 1} />) : null}
                {linha.situacao === "Aberta" && linha.link ? (
                  <a className={botao("primary", "botao h-9")} href={linha.link} target="_blank" rel="noreferrer">Pagar <ExternalLink size={14} /></a>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

type NotaDaFatura = { id: string; tipo: string | null };

/** Nota fiscal de uma fatura paga: abre o PDF numa aba nova ou baixa. Quando há mais de uma nota (CLT e estágio), diz qual é. */
function BotoesNota({ fatura, nota, varias }: { fatura: string; nota: NotaDaFatura; varias: boolean }) {
  const [erro, setErro] = useState("");
  const [baixando, setBaixando] = useState(false);
  const caminho = `/api/v1/empresa/faturas/${encodeURIComponent(fatura)}/notas/${encodeURIComponent(nota.id)}/pdf`;
  const qual = varias && nota.tipo ? ` (${nota.tipo})` : "";
  async function baixarNota() {
    setErro("");
    setBaixando(true);
    try { await baixar(`${caminho}?baixar=1`, "nota-fiscal.pdf"); }
    catch (falha) { setErro(falha instanceof ApiError ? falha.message : "Não foi possível baixar a nota fiscal."); }
    finally { setBaixando(false); }
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <a className={botao("secondary", "botao", "sm")} href={caminho} target="_blank" rel="noreferrer">
        <FileText size={14} /> Exibir nota fiscal{qual}
      </a>
      <button type="button" className={botao("secondary", "botao", "sm")} onClick={baixarNota} disabled={baixando} aria-label={`Baixar nota fiscal${qual}`}>
        <Download size={14} /> {baixando ? "Baixando..." : `Baixar nota fiscal${qual}`}
      </button>
      {erro ? <span role="alert" className="basis-full text-xs text-red-700">{erro}</span> : null}
    </span>
  );
}

type TabelaFicha = { titulo: string; colunas: string[]; linhas: string[][]; total: string };

function celulaCsv(valor: string) {
  const texto = valor.replaceAll("\"", "\"\"");
  return /[;"\r\n]/.test(texto) ? `"${texto}"` : texto;
}

function baixarTabela(nome: string, tabela: TabelaFicha) {
  const conteudo = [tabela.colunas, ...tabela.linhas, [...Array(tabela.colunas.length - 1).fill(""), tabela.total]].map((linha) => linha.map(celulaCsv).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF" + conteudo], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${nome}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function TabelaDaFicha({ tabela, nome }: { tabela: TabelaFicha; nome: string }) {
  return (
    <Card className="p-0">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <h2 className="text-sm font-bold text-ink">{tabela.titulo}</h2>
        <button type="button" className={botao("secondary", "botao", "sm")} onClick={() => baixarTabela(nome, tabela)}>Baixar CSV</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              {tabela.colunas.map((coluna, indice) => <th key={coluna} className={`px-4 py-2 font-medium ${indice === tabela.colunas.length - 1 ? "text-right" : ""}`}>{coluna}</th>)}
            </tr>
          </thead>
          <tbody>
            {tabela.linhas.map((linha, indice) => (
              <tr key={indice} className="border-b border-line last:border-b-0">
                {linha.map((celula, posicao) => {
                  const ultima = posicao === linha.length - 1;
                  const data = tabela.colunas[posicao] === "Início";
                  return <td key={posicao} className={`px-4 py-2 ${ultima ? "text-right font-semibold tabular-nums text-ink" : "text-ink"}`}>{data ? dataBr(celula) : celula || "—"}</td>;
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-line bg-orange-50/40">
              <td colSpan={tabela.colunas.length - 1} className="px-4 py-2 text-right text-xs font-semibold text-muted">Total da cobrança</td>
              <td className="px-4 py-2 text-right font-bold tabular-nums text-ink">{tabela.total}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

type Contestacao = {
  id: string; idCobranca: string; fatura: string | null; valorFatura: number | null; motivo: string; valorEsperado: number | null; valorAceito: number | null;
  situacao: "aberta" | "em_analise" | "aceita" | "recusada"; resposta: string | null; criadoEm: string; respondidoEm: string | null;
  itens: Array<{ nome: string; cargo: string; modalidade: string; valor: number; comentario: string; valorSugerido?: number | null; valorAceito?: number | null }>;
};
const ROTULO_CONTESTACAO: Record<Contestacao["situacao"], { texto: string; tom: "info" | "warning" | "success" | "danger" }> = {
  aberta: { texto: "Contestação enviada", tom: "info" },
  em_analise: { texto: "Contestação em análise", tom: "warning" },
  aceita: { texto: "Contestação aceita", tom: "success" },
  recusada: { texto: "Contestação recusada", tom: "danger" },
};
/** "110", "110,50" ou "1.250,00" → número; vazio → null (sem valor sugerido). */
function valorDigitado(texto: string) {
  const limpo = texto.trim();
  if (!limpo) return null;
  const milhar = /^\d{1,3}(\.\d{3})+$/.test(limpo);
  const numero = Number(limpo.includes(",") || milhar ? limpo.replace(/\./g, "").replace(",", ".") : limpo);
  return Number.isFinite(numero) ? Math.round(numero * 100) / 100 : null;
}
const reaisNum = (valor: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(valor);
const dataHoraBr = (valor: string | null) => (valor ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(valor)) : "");

function SeloContestacao({ situacao }: { situacao: string }) {
  const rotulo = ROTULO_CONTESTACAO[situacao as Contestacao["situacao"]];
  return rotulo ? <Badge tom={rotulo.tom}>{rotulo.texto}</Badge> : null;
}

/** Uma contestação: o que a empresa apontou e a resposta da DNA Work. */
function CartaoContestacao({ item, comFatura = false }: { item: Contestacao; comFatura?: boolean }) {
  return (
    <div className="grid gap-2 rounded-[12px] border border-line p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SeloContestacao situacao={item.situacao} />
          {comFatura ? <Link to={`/faturas/${item.idCobranca}`} className="text-sm font-semibold text-ink hover:text-link">{item.fatura ?? "Fatura"}{item.valorFatura != null ? ` · ${reaisNum(item.valorFatura)}` : ""}</Link> : null}
        </div>
        <span className="text-xs text-muted">Enviada em {dataHoraBr(item.criadoEm)}</span>
      </div>
      {item.motivo ? <p className="whitespace-pre-wrap text-sm text-ink">{item.motivo}</p> : null}
      {item.valorAceito != null ? <p className="text-sm text-muted">Novo valor da fatura: <strong className="text-ink">{reaisNum(item.valorAceito)}</strong></p>
        : item.valorEsperado != null ? <p className="text-sm text-muted">Total que você sugeriu: <strong className="text-ink">{reaisNum(item.valorEsperado)}</strong></p> : null}
      {item.itens.length ? (
        <ul className="grid gap-1 text-sm">
          {item.itens.map((linha, i) => (
            <li key={`${linha.nome}-${i}`} className="rounded-[10px] bg-sunken px-3 py-2">
              <span className="font-semibold text-ink">{linha.nome}</span> <span className="text-muted">· {linha.modalidade} · cobrado {reaisNum(linha.valor)}</span>
              {linha.valorSugerido != null || linha.valorAceito != null ? (
                <span className="block text-muted">
                  {linha.valorSugerido != null ? <>Você sugeriu <strong className="text-ink">{reaisNum(linha.valorSugerido)}</strong></> : null}
                  {linha.valorSugerido != null && linha.valorAceito != null ? " · " : null}
                  {linha.valorAceito != null ? <>DNA Work aceitou <strong className="text-ink">{reaisNum(linha.valorAceito)}</strong></> : null}
                </span>
              ) : null}
              {linha.comentario ? <span className="block text-muted">{linha.comentario}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {item.resposta ? (
        <div className="rounded-[10px] border border-line bg-surface px-3 py-2 text-sm">
          <p className="text-xs font-semibold text-muted">Resposta da DNA Work{item.respondidoEm ? ` · ${dataHoraBr(item.respondidoEm)}` : ""}</p>
          <p className="mt-0.5 whitespace-pre-wrap text-ink">{item.resposta}</p>
        </div>
      ) : item.situacao === "aberta" || item.situacao === "em_analise" ? <p className="text-xs text-muted">A DNA Work vai analisar e responder por aqui.</p> : null}
    </div>
  );
}

/** Aba "Contestações" das faturas: todas as contestações da empresa, para acompanhar. */
function MinhasContestacoes() {
  const lista = useQuery({ queryKey: ["contestacoes-empresa"], queryFn: () => api<Contestacao[]>("/api/v1/empresa/contestacoes") });
  const itens = lista.data?.data ?? [];
  if (lista.isLoading) return <Skeleton className="h-40" />;
  if (lista.isError) return <Alerta>Não foi possível carregar as contestações.</Alerta>;
  if (!itens.length) return <Empty titulo="Nenhuma contestação" texto="Para contestar um valor, abra a fatura e use Contestar valor, no relatório." />;
  return <Card className="grid gap-3">{itens.map((item) => <CartaoContestacao key={item.id} item={item} comFatura />)}</Card>;
}

/**
 * Contestação na ficha da fatura: a empresa marca as linhas do relatório que não concordam, explica o motivo e
 * acompanha a resposta da DNA Work (que responde pelo sistema interno).
 */
export function ContestacaoFatura({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const dados = useQuery({
    queryKey: ["contestacao-fatura", id],
    queryFn: () => api<{ podeContestar: boolean; emConferencia?: boolean; podeAprovar?: boolean; valorFatura: number | null; linhas: Array<{ indice: number; nome: string; cargo: string; modalidade: string; valor: number }>; contestacoes: Contestacao[] }>(`/api/v1/empresa/faturas/${id}/contestacoes`),
  });
  const [aberto, setAberto] = useState(false);
  // Linhas marcadas: o comentário e o valor que a empresa acha certo (texto como digitado, "110" ou "110,50").
  const [marcadas, setMarcadas] = useState<Record<number, { comentario: string; valor: string }>>({});
  const [motivo, setMotivo] = useState("");
  const enviar = useMutation({
    mutationFn: () => api("/api/v1/empresa/faturas/" + id + "/contestacoes", {
      method: "POST",
      body: JSON.stringify({
        motivo,
        linhas: Object.entries(marcadas).map(([indice, linha]) => ({ indice: Number(indice), comentario: linha.comentario, valorSugerido: valorDigitado(linha.valor) })),
      }),
    }),
    onSuccess: async () => {
      setAberto(false); setMarcadas({}); setMotivo("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["contestacao-fatura", id] }),
        queryClient.invalidateQueries({ queryKey: ["faturas-empresa"] }),
        queryClient.invalidateQueries({ queryKey: ["contestacoes-empresa"] }),
      ]);
    },
  });
  const [confirmando, setConfirmando] = useState(false);
  const aprovar = useMutation({
    mutationFn: () => api<{ url: string; vencimento: string | null; valor: number }>(`/api/v1/empresa/faturas/${id}/aprovar`, { method: "POST", body: "{}" }),
    onSuccess: async () => {
      setConfirmando(false);
      await queryClient.invalidateQueries({ queryKey: ["faturas-empresa"] });
    },
  });
  const info = dados.data?.data;
  if (aprovar.data?.data) {
    const boleto = aprovar.data.data;
    return (
      <Card className="grid gap-3">
        <CardTitulo titulo="Boleto gerado" subtitulo={`Relatório aprovado. O boleto de ${reaisNum(boleto.valor)}${boleto.vencimento ? `, com vencimento em ${dataBr(boleto.vencimento)}` : ""}, já está em Faturas. A nota fiscal sai junto.`} />
        <div className="flex flex-wrap gap-2">
          <a href={boleto.url} target="_blank" rel="noreferrer" className={botao("primary", "botao")}><ExternalLink size={15} aria-hidden="true" /> Abrir boleto</a>
          <Link to="/faturas" className={botao("secondary", "botao")}>Ver faturas</Link>
        </div>
      </Card>
    );
  }
  if (!info) return null;
  const erros = enviar.error instanceof ApiError ? enviar.error.campos : undefined;
  return (
    <>
    {info.emConferencia ? (
      <Card className="grid gap-3">
        <CardTitulo
          titulo="Está tudo certo?"
          subtitulo={info.podeAprovar
            ? "Se o relatório está certo, aprove e o boleto sai na hora, com a nota fiscal. Se algo está errado, conteste o valor abaixo."
            : "A sua contestação está com a DNA Work. Depois da resposta, você aprova o relatório aqui e o boleto sai na hora."}
          acao={info.podeAprovar && !confirmando ? <Button type="button" onClick={() => { aprovar.reset(); setConfirmando(true); }}>Está certo, gerar boleto</Button> : undefined}
        />
        {confirmando ? (
          <div className="grid gap-3 rounded-[10px] border border-line bg-sunken p-3">
            <p className="text-sm text-ink">O boleto de <strong>{reaisNum(info.valorFatura ?? 0)}</strong> e a nota fiscal serão emitidos agora, com os valores deste relatório. Depois disso o valor não muda pelo portal.</p>
            {aprovar.isError ? <Alerta>{aprovar.error instanceof ApiError ? aprovar.error.message : "Não foi possível gerar o boleto."}</Alerta> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setConfirmando(false)} disabled={aprovar.isPending}>Cancelar</Button>
              <Button type="button" onClick={() => aprovar.mutate()} disabled={aprovar.isPending}>{aprovar.isPending ? "Gerando boleto…" : "Confirmar e gerar boleto"}</Button>
            </div>
          </div>
        ) : null}
      </Card>
    ) : null}
    <Card className="grid gap-4">
      <CardTitulo
        titulo="Contestação"
        subtitulo="Não concorda com algum valor? Aponte as linhas e explique. A DNA Work analisa e responde aqui."
        acao={info.podeContestar && !aberto ? <Button type="button" variant="secondary" onClick={() => setAberto(true)}>Contestar valor</Button> : undefined}
      />
      {aberto ? (
        <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); enviar.mutate(); }}>
          {info.linhas.length ? (
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-semibold text-ink">Quais linhas você contesta?</legend>
              {erros?.linhas ? <p role="alert" className="text-[13px] font-medium text-danger">{erros.linhas}</p> : null}
              {info.linhas.map((linha) => {
                const marcada = linha.indice in marcadas;
                return (
                  <div key={linha.indice} className="grid gap-2 rounded-[10px] border border-line px-3 py-2">
                    <label className="flex cursor-pointer flex-wrap items-center gap-3 text-sm">
                      <input type="checkbox" checked={marcada} onChange={() => setMarcadas((atual) => {
                        const copia = { ...atual };
                        if (marcada) delete copia[linha.indice]; else copia[linha.indice] = { comentario: "", valor: "" };
                        return copia;
                      })} />
                      <span className="min-w-0 flex-1"><span className="font-semibold text-ink">{linha.nome}</span> <span className="text-muted">· {linha.cargo} · {linha.modalidade}</span></span>
                      <span className="font-semibold tabular-nums text-ink">{reaisNum(linha.valor)}</span>
                    </label>
                    {marcada ? (
                      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_200px]">
                        <Input aria-label={`O que está errado na linha de ${linha.nome}`} value={marcadas[linha.indice].comentario} maxLength={500} placeholder="O que está errado? (ex.: já foi desligado em outubro)"
                          onChange={(event) => setMarcadas((atual) => ({ ...atual, [linha.indice]: { ...atual[linha.indice], comentario: event.target.value } }))} />
                        <Input aria-label={`Valor correto para ${linha.nome}`} inputMode="decimal" value={marcadas[linha.indice].valor} maxLength={12} placeholder="Valor correto (R$)"
                          onChange={(event) => setMarcadas((atual) => ({ ...atual, [linha.indice]: { ...atual[linha.indice], valor: event.target.value.replace(/[^0-9.,]/g, "") } }))} />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </fieldset>
          ) : null}
          {(() => {
            const ajustes = Object.entries(marcadas).map(([indice, linha]) => ({ original: info.linhas.find((item) => item.indice === Number(indice))?.valor ?? 0, novo: valorDigitado(linha.valor) })).filter((linha) => linha.novo !== null);
            if (!ajustes.length || info.valorFatura == null) return null;
            const total = info.valorFatura - ajustes.reduce((soma, linha) => soma + linha.original - (linha.novo ?? 0), 0);
            return <p className="text-sm text-muted">Com os valores que você colocou, a fatura ficaria em <strong className="text-ink">{reaisNum(Math.max(0, total))}</strong> (hoje {reaisNum(info.valorFatura)}).</p>;
          })()}
          <Field label="Observação geral (opcional)" erro={erros?.motivo}>
            <Textarea rows={3} value={motivo} maxLength={2000} onChange={(event) => setMotivo(event.target.value)} placeholder="Se já explicou em cada linha, não precisa repetir. Use aqui só para algo que não está nas linhas." />
          </Field>
          {enviar.isError && !erros ? <Alerta>{enviar.error instanceof ApiError ? enviar.error.message : "Não foi possível enviar a contestação."}</Alerta> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAberto(false)} disabled={enviar.isPending}>Cancelar</Button>
            <Button type="submit" disabled={enviar.isPending}>{enviar.isPending ? "Enviando…" : "Enviar contestação"}</Button>
          </div>
        </form>
      ) : null}
      {info.contestacoes.length ? <div className="grid gap-3">{info.contestacoes.map((item) => <CartaoContestacao key={item.id} item={item} />)}</div>
        : !aberto ? <p className="text-sm text-muted">Nenhuma contestação nesta fatura.</p> : null}
    </Card>
    </>
  );
}

export function Ficha({ caminho, voltar, rotuloVoltar = "Voltar", acao }: {
  caminho: string;
  voltar: string;
  rotuloVoltar?: string;
  /** Botões no cabeçalho da ficha, a partir da situação do registro (ex.: cancelar vaga aberta). */
  acao?: (situacao: string | undefined) => ReactNode;
}) {
  const ficha = useQuery({ queryKey: [caminho], queryFn: () => api<{ titulo: string; subtitulo: string; campos: Array<{ rotulo: string; valor: string }>; tabela?: TabelaFicha }>(caminho) });
  const navigate = useNavigate();
  const bruto = ficha.data?.data;
  const dados = bruto ? { ...bruto, campos: bruto.campos.map((campo) => ({ ...campo, valor: formatarValor(campo.valor) })) } : undefined;
  const situacao = dados?.campos.find((campo) => campo.rotulo === "Situação")?.valor;
  const longos = (campo: { valor: string }) => campo.valor.length > 80 || campo.valor.includes("\n");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <button type="button" onClick={() => navigate(voltar)} className="inline-flex w-fit items-center gap-1 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeft size={16} /> {rotuloVoltar}
      </button>
      {ficha.isLoading ? <Skeleton className="h-72" /> : null}
      {ficha.isError ? <Alerta>{ficha.error instanceof ApiError ? ficha.error.message : "Não foi possível abrir este registro."}</Alerta> : null}
      {dados ? (
        <>
          <CabecalhoPagina titulo={dados.titulo || "Registro"} acoes={acao?.(situacao)}>
            <div className="flex flex-wrap items-center gap-2">
              {dados.subtitulo ? <Badge value={dados.subtitulo}>{dados.subtitulo}</Badge> : null}
              {situacao && situacao !== "—" ? <Badge value={situacao}>{situacao}</Badge> : null}
            </div>
          </CabecalhoPagina>
          <Card className="p-0">
            <dl className="grid sm:grid-cols-2 lg:grid-cols-3">
              {dados.campos.filter((campo) => campo.valor !== "—" && !longos(campo)).map((campo) => (
                <div key={campo.rotulo} className="border-b border-line px-4 py-3">
                  <dt className="text-xs font-medium text-muted">{campo.rotulo}</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-ink">{campo.valor}</dd>
                </div>
              ))}
            </dl>
            {dados.campos.filter((campo) => campo.valor !== "—" && longos(campo)).map((campo) => (
              <div key={campo.rotulo} className="border-b border-line px-4 py-3 last:border-b-0">
                <dt className="text-xs font-medium text-muted">{campo.rotulo}</dt>
                <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-ink">{campo.valor}</dd>
              </div>
            ))}
            {dados.campos.some((campo) => campo.valor === "—") ? (
              <p className="px-4 py-3 text-xs text-subtle">Sem informação: {dados.campos.filter((campo) => campo.valor === "—").map((campo) => campo.rotulo).join(", ")}.</p>
            ) : null}
          </Card>
          {bruto?.tabela ? <TabelaDaFicha tabela={bruto.tabela} nome={dados.titulo || "relatorio"} /> : null}
        </>
      ) : null}
    </div>
  );
}

/** Datas do sistema antigo (2026/11/02) e valores ("R$ 1200,00") no formato brasileiro. */
function formatarValor(valor: string) {
  if (/^\d{4}[/-]\d{2}[/-]\d{2}( |T|$)/.test(valor)) return dataBr(valor);
  if (/^R\$\s*[\d.,]+$/.test(valor)) return dinheiro(valor);
  return valor;
}

/** Ponto desligado: a própria empresa liga. O menu do ponto aparece em seguida e ela já pode cadastrar colaboradores. */
/** CPF com máscara enquanto digita: 000.000.000-00. */
function mascaraCpf(valor: string) {
  const d = valor.replace(/\D/g, "").slice(0, 11);
  return d.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
}

/** Nome e CPF do responsável da empresa: vão no AFD (Portaria 671) como responsável pelas inclusões no ponto. */
function CamposResponsavel({ nome, cpf, aoMudar, erros }: { nome: string; cpf: string; aoMudar: (campo: "nome" | "cpf", valor: string) => void; erros?: Record<string, string> }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Nome do responsável pela empresa" erro={erros?.nomeResponsavel}>
        <Input value={nome} autoComplete="name" onChange={(event) => aoMudar("nome", event.target.value)} />
      </Field>
      <Field label="CPF do responsável" erro={erros?.cpfResponsavel}>
        <Input value={cpf} inputMode="numeric" onChange={(event) => aoMudar("cpf", mascaraCpf(event.target.value))} placeholder="000.000.000-00" />
      </Field>
    </div>
  );
}

/** Ponto desligado: a própria empresa liga. O menu do ponto aparece em seguida e ela já pode cadastrar colaboradores. */
function LigarPonto({ pedirResponsavel }: { pedirResponsavel: boolean }) {
  const queryClient = useQueryClient();
  const [confirmando, setConfirmando] = useState(false);
  const [responsavel, setResponsavel] = useState({ nome: "", cpf: "" });
  const ligar = useMutation({
    mutationFn: () => api<{ ativo: boolean }>("/api/v1/empresa/ponto/ativar", {
      method: "POST",
      body: JSON.stringify(pedirResponsavel ? { nomeResponsavel: responsavel.nome, cpfResponsavel: responsavel.cpf } : {}),
    }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["painel-empresa"] }),
        queryClient.invalidateQueries({ queryKey: ["menu-empresa"] }),
      ]);
    },
  });
  const erros = ligar.error instanceof ApiError ? ligar.error.campos : undefined;
  return (
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-orange-100 text-link"><Clock size={18} /></span>
          <div className="grid min-w-0 gap-0.5">
            <h2 className="text-base font-bold text-ink">Ponto eletrônico desligado</h2>
            <p className="text-sm text-muted">Ligue para cadastrar colaboradores, montar as jornadas e acompanhar as batidas pelo app do ponto. Sem custo para quem usa os serviços da DNA Work.</p>
          </div>
        </div>
        {!confirmando ? <button type="button" className={botao("primary", "botao shrink-0")} onClick={() => setConfirmando(true)}>Ligar o ponto</button> : null}
      </div>
      {confirmando ? (
        <div className="grid gap-3">
          {pedirResponsavel ? (
            <>
              <p className="text-sm text-muted">Informe quem responde pela empresa. O nome e o CPF vão nos registros oficiais do ponto (AFD), como exige a Portaria 671.</p>
              <CamposResponsavel nome={responsavel.nome} cpf={responsavel.cpf} erros={erros} aoMudar={(campo, valor) => setResponsavel((atual) => ({ ...atual, [campo]: valor }))} />
            </>
          ) : null}
          {ligar.isError ? <p className="text-sm font-semibold text-danger">{ligar.error instanceof ApiError ? ligar.error.message : "Não foi possível ligar o ponto. Tente de novo."}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={botao("secondary", "botao")} onClick={() => setConfirmando(false)} disabled={ligar.isPending}>Agora não</button>
            <button type="button" className={botao("primary", "botao")} onClick={() => ligar.mutate()} disabled={ligar.isPending}>{ligar.isPending ? "Ligando..." : "Confirmar e ligar"}</button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

/** Ponto ligado, mas sem o CPF do responsável: completa para os registros oficiais (AFD) saírem certos. */
function ResponsavelPonto() {
  const queryClient = useQueryClient();
  const [responsavel, setResponsavel] = useState({ nome: "", cpf: "" });
  const salvar = useMutation({
    mutationFn: () => api("/api/v1/empresa/ponto/responsavel", { method: "POST", body: JSON.stringify({ nomeResponsavel: responsavel.nome, cpfResponsavel: responsavel.cpf }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["painel-empresa"] }),
  });
  const erros = salvar.error instanceof ApiError ? salvar.error.campos : undefined;
  return (
    <Card className="grid gap-3">
      <div>
        <h2 className="text-base font-bold text-ink">Complete o responsável pelo ponto</h2>
        <p className="text-sm text-muted">Os registros oficiais do ponto (AFD) levam o nome e o CPF de quem responde pela empresa. Informe para eles saírem completos.</p>
      </div>
      <CamposResponsavel nome={responsavel.nome} cpf={responsavel.cpf} erros={erros} aoMudar={(campo, valor) => setResponsavel((atual) => ({ ...atual, [campo]: valor }))} />
      {salvar.isError && !erros ? <p className="text-sm font-semibold text-danger">{salvar.error instanceof ApiError ? salvar.error.message : "Não foi possível salvar."}</p> : null}
      <div className="flex justify-end">
        <button type="button" className={botao("primary", "botao")} onClick={() => salvar.mutate()} disabled={salvar.isPending}>{salvar.isPending ? "Salvando..." : "Salvar"}</button>
      </div>
    </Card>
  );
}
