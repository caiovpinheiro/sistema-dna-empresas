import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Briefcase, Building2, CalendarDays, CalendarX, ChevronDown, ClipboardCheck, Clock, FileBarChart, Folder, GraduationCap, IdCard, LayoutDashboard,
  KeyRound, Lock, LogOut, Menu, MessageSquarePlus, Plus, Receipt, Settings, Timer, User, UserCheck, UserCog, UserSearch, Users, Wallet, X, type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { CadastroPage } from "./pages/cadastro";
import { Consulta, Faturas, Ficha, Inicio } from "./pages/consultas";
import { ColaboradorNovo, ColaboradoresPonto, FeriadoNovo, Formulario, Listagem, RelatorioPonto, RelatorioPontoColaborador } from "./pages/ponto";
import { CancelarVaga, VagaNova, VagasPage, linkAbrirVaga, type TipoVaga } from "./pages/vagas";
import { PontoLoginPage, PontoPage } from "./pages/ponto-colaborador";
import { AlterarSenhaPage } from "./pages/senha";
import { JornadasPage } from "./pages/jornadas";
import { SolicitacoesPonto } from "./pages/solicitacoes-ponto";
import { FeriadosPage } from "./pages/feriados";
import { PermissoesColaborador, PermissoesPontoLista } from "./pages/permissoes-ponto";
import { GestaoPonto } from "./pages/gestao-ponto";
import { Alerta, Avatar, Button, CabecalhoPagina, Card, Empty, Field, Input, Skeleton, botao } from "./components/ui";
import { FundoLiquido } from "./components/fundo-liquido";
import { DnaWorkLogo } from "./components/dna-work-logo";
import { ApiError, api, usarGestaoDoPonto } from "./lib/api";

type Empresa = { id: string; nome: string };
type Sessao = {
  nome: string;
  email: string;
  empresaId: string;
  empresas: Empresa[];
  mustChangePassword: boolean;
};
type ItemMenu = { id: string; label: string; link: string | null; children: ItemMenu[] };

const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

/** Gestão do ponto pelo app do colaborador: as telas do ponto com outro endereço de API (ver usarGestaoDoPonto). */
const naGestaoDoPonto = window.location.pathname === "/ponto/gestao" || window.location.pathname.startsWith("/ponto/gestao/");
if (naGestaoDoPonto) usarGestaoDoPonto();

export function App() {
  if (naGestaoDoPonto) {
    return (
      <QueryClientProvider client={client}>
        <BrowserRouter basename="/ponto/gestao">
          <GestaoPonto />
        </BrowserRouter>
      </QueryClientProvider>
    );
  }
  return (
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/cadastro" element={<CadastroPage />} />
          <Route path="/ponto/login" element={<PontoLoginPage />} />
          <Route path="/ponto" element={<PontoPage />} />
          <Route path="/*" element={<Protegido />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

/** Telas do portal. Qualquer outro caminho volta para o /dashboard. */
const ROTAS = [
  "/dashboard", "/colaboradores", "/colaboradores/novo", "/colaboradores/:id",
  "/jornadas", "/escalas", "/escalas/nova", "/escalas/:id", "/cargas", "/cargas/nova", "/cargas/:id",
  "/feriados", "/feriados/novo", "/feriados/:id",
  "/ponto/colaboradores", "/ponto/colaborador/:id", "/ponto/relatorio", "/ponto/solicitacoes", "/ponto/permissoes", "/ponto/permissoes/:id",
  "/vagas", "/vagas/nova", "/vagas/:id", "/faturas", "/faturas/:id",
  "/talentos", "/talentos/novo", "/talentos/:id",
  "/relatorios/encaminhamentos", "/relatorios/encaminhamentos/:id", "/relatorios/documentos", "/relatorios/documentos/:id",
  "/relatorios/seguro", "/relatorios/seguro/:id", "/relatorios/calendario", "/relatorios/calendario/:id",
  "/avaliacoes", "/avaliacoes/:id", "/holerite", "/holerite/:id",
  "/empresa", "/empresa/filial", "/usuarios", "/usuarios/novo", "/usuarios/:id", "/usuarios/colaborador/:id",
  "/contratados", "/contratados/:id", "/opcao", "/senha",
];

function Protegido() {
  const sessao = useQuery({ queryKey: ["sessao-empresa"], queryFn: () => api<Sessao>("/api/v1/empresa/sessao") });
  if (sessao.isLoading) return <TelaCentral>Carregando sessão…</TelaCentral>;
  if (sessao.isError || !sessao.data) return <Navigate to="/login" replace />;
  const dados = sessao.data.data;
  if (dados.mustChangePassword) return <SenhaPage />;
  return (
    <Routes>
      {ROTAS.map((rota) => <Route key={rota} path={rota} element={<Portal sessao={dados} />} />)}
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

function Portal({ sessao }: { sessao: Sessao }) {
  const menu = useQuery({ queryKey: ["menu-empresa", sessao.empresaId], queryFn: () => api<ItemMenu[]>("/api/v1/empresa/menu") });
  const [params] = useSearchParams();
  const [aberto, setAberto] = useState(false);
  const [hover, setHover] = useState(false);
  const link = params.get("link");
  const itens = semCadastroDeUsuario(menu.data?.data ?? []);
  const atual = link ? achar(itens, link) : null;
  const { pathname, search } = useLocation();
  const empresa = sessao.empresas.find((item) => item.id === sessao.empresaId)?.nome;
  const tipos = tiposDeVaga(itens);
  const abrirVaga = linkAbrirVaga(tipos);
  const tipoUrl = new URLSearchParams(search).get("tipo") ?? "2";
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    setAberto(false);
    main.current?.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });
  }, [pathname, search]);

  useEffect(() => {
    if (!aberto) return;
    const tecla = (event: KeyboardEvent) => { if (event.key === "Escape") setAberto(false); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [aberto]);

  const nav = (expandido: boolean, fechar: () => void) => (
    <nav className="menu-sem-barra mt-4 min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-1" aria-label="Menu da empresa">
      <ul className="grid gap-1.5">
        <li>
          <ItemLink href="/dashboard" label="Início" icone={LayoutDashboard} ativo={pathname === "/dashboard"} expandido={expandido} onNavigate={fechar} />
        </li>
        {menu.isLoading ? <li className="px-3 py-2 text-[13px] text-on-brand-muted">{expandido ? "Carregando menu…" : ""}</li> : null}
        {menu.isError && expandido ? <li className="px-3 py-2 text-[13px] text-orange-300">{menu.error instanceof ApiError ? menu.error.message : "Não foi possível carregar o menu."}</li> : null}
        {itens.filter((item) => !(item.link && destinoDoLink(item.link) === "/dashboard")).map(simplificarMenu).map((item) => <Ramo key={item.id} item={item} ativo={link} expandido={expandido} onNavigate={fechar} />)}
      </ul>
    </nav>
  );

  const rodape = (expandido: boolean, fechar: () => void) => (
    <div className="mt-4 grid shrink-0 gap-1 border-t border-white/10 pt-3">
      <ItemLink href="/senha" label="Alterar senha" icone={KeyRound} ativo={pathname === "/senha"} expandido={expandido} onNavigate={fechar} />
      <Sair compacto={!expandido} />
      <p className={`truncate px-3 pt-1 text-[12px] leading-4 text-on-brand-muted transition-opacity duration-300 ${expandido ? "opacity-100" : "opacity-0"}`} aria-hidden={!expandido}>{sessao.email}</p>
    </div>
  );

  const corpoMenu = (expandido: boolean, fechar: () => void, gaveta: boolean) => (
    <div className="on-brand relative flex h-full select-none flex-col bg-brand px-3.5 py-6 text-on-brand">
      <div className="flex h-10 w-full shrink-0 items-center justify-between">
        <Marca expandido={expandido} onNavigate={fechar} />
        {gaveta ? <button type="button" className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] text-on-brand hover:bg-brand-raised" aria-label="Fechar menu" onClick={fechar}><X size={20} /></button> : null}
      </div>
      <div aria-hidden={!expandido} className={`w-full shrink-0 overflow-hidden transition-[max-height,opacity,margin-top] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${expandido ? "mt-5 max-h-24 opacity-100" : "pointer-events-none mt-0 max-h-0 opacity-0"}`}>
        <EmpresaSelect empresas={sessao.empresas} atual={sessao.empresaId} />
      </div>
      {nav(expandido, fechar)}
      {rodape(expandido, fechar)}
    </div>
  );

  return (
    <div className="app-canvas flex min-h-dvh bg-app text-ink">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-[12px] focus:bg-primary focus:px-4 focus:py-2.5 focus:font-semibold focus:text-on-primary">Pular para o conteúdo</a>
      {/* Computador: trilho estreito que abre por cima do conteúdo ao passar o mouse (ou com o foco do teclado). */}
      <div className="relative hidden w-[76px] shrink-0 lg:block">
        <aside
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
          onFocus={() => setHover(true)}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHover(false); }}
          className={`fixed inset-y-0 left-0 z-40 overflow-hidden transition-[width,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${hover ? "w-[272px] shadow-pop" : "w-[76px]"}`}
        >
          {corpoMenu(hover, () => setHover(false), false)}
        </aside>
      </div>

      {/* Celular e tablet: gaveta. */}
      {aberto ? (
        <div className="fixed inset-0 z-50 flex bg-[var(--overlay)] lg:hidden" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAberto(false); }}>
          <aside aria-label="Menu de navegação" className="h-full w-[288px] max-w-[85vw] overflow-y-auto pb-[env(safe-area-inset-bottom)] shadow-pop">
            {corpoMenu(true, () => setAberto(false), true)}
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-16 items-center gap-3 border-b border-line bg-surface px-4 pt-[env(safe-area-inset-top)] sm:px-8">
          <button className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] border border-line text-ink hover:border-[var(--hover-border)] hover:bg-hover lg:hidden" aria-label="Abrir menu" onClick={() => setAberto(true)}><Menu size={20} /></button>
          <p className="min-w-0 flex-1 truncate font-display text-[18px] font-medium leading-6 text-ink">{tituloDaRota(pathname, atual?.label)}</p>
          <div className="flex min-w-0 shrink-0 items-center gap-2.5" title={sessao.nome}>
            <Avatar nome={sessao.nome} tom="azul" tamanho="sm" />
            <div className="hidden min-w-0 leading-tight sm:block">
              <p className="max-w-[220px] truncate text-[14px] font-semibold leading-[18px] text-ink">{sessao.nome}</p>
              <p className="max-w-[220px] truncate text-[12px] leading-4 text-muted">{empresa}</p>
            </div>
          </div>
        </header>
        <main id="conteudo" tabIndex={-1} ref={main} className="mx-auto w-full max-w-[1264px] flex-1 overflow-x-hidden px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] pt-5 focus:outline-none sm:px-6 sm:pt-6 lg:px-8 lg:pt-8">
          <div key={pathname} className="motion-pop min-w-0">
          {pathname === "/dashboard" ? <Inicio acessos={acessosLiberados(itens)} nome={sessao.nome} abrirVaga={abrirVaga} /> : null}
          {pathname === "/colaboradores" ? <Consulta titulo="Colaboradores" descricao="Quem trabalha ou já trabalhou na empresa pela DNA Work. Clique no nome para ver a ficha." caminho="/api/v1/empresa/colaboradores" filtroStatus singular="colaborador" plural="colaboradores" acoes={temLink(itens, "cadastrar-colaborador.php") ? <Link to="/colaboradores/novo" className={botao("primary", "botao")}><Plus size={16} /> Cadastrar colaborador</Link> : null} linkNome={(linha) => linha.id_candidato ? `/colaboradores/${linha.id_candidato}` : null} colunas={[{ chave: "nome", titulo: "Colaborador" }, { chave: "datainicio", titulo: "Contratação" }, { chave: "departamento", titulo: "Departamento" }, { chave: "cargo", titulo: "Cargo" }, { chave: "modalidade", titulo: "Modalidade" }, { chave: "situacao", titulo: "Situação" }]} /> : null}
          {pathname === "/colaboradores/novo" ? <ColaboradorNovo /> : null}
          {pathname === "/jornadas" ? <JornadasPage /> : null}
          {/* Escala e carga horária viraram uma coisa só: links antigos vão para as jornadas. */}
          {/^\/(escalas|cargas)(\/|$)/.test(pathname) ? <Navigate to={/\/nova$/.test(pathname) ? "/jornadas?novo=1" : "/jornadas"} replace /> : null}
          {pathname === "/feriados" ? <FeriadosPage /> : null}
          {pathname === "/feriados/novo" ? <Navigate to="/feriados?novo=1" replace /> : null}
          {pathname === "/ponto/colaboradores" ? <ColaboradoresPonto /> : null}
          {pathname.startsWith("/ponto/colaborador/") ? <RelatorioPontoColaborador id={decodeURIComponent(pathname.slice("/ponto/colaborador/".length))} /> : null}
          {pathname === "/ponto/relatorio" ? <RelatorioPonto /> : null}
          {pathname === "/ponto/solicitacoes" ? <SolicitacoesPonto /> : null}
          {/* As permissões do ponto ficam em Usuários: links antigos vão para lá. */}
          {pathname === "/ponto/permissoes" ? <Navigate to="/usuarios" replace /> : null}
          {pathname.startsWith("/ponto/permissoes/") ? <Navigate to={`/usuarios/colaborador/${pathname.slice("/ponto/permissoes/".length)}`} replace /> : null}
          {pathname === "/vagas/nova" && tipoUrl !== "4" ? <VagaNova key={tipoUrl} tipo={tipoUrl} tipos={tipos} /> : null}
          {pathname === "/vagas/nova" && tipoUrl === "4" ? <Navigate to="/vagas" replace /> : null}
          {pathname === "/talentos" ? <Listagem titulo="Banco de talentos" descricao="Pessoas cadastradas pela empresa para futuras vagas." caminho="/api/v1/empresa/talentos" novo="/talentos/novo" rotuloNovo="Cadastrar talento" singular="talento" plural="talentos" linkNome={(linha) => linha.id ? `/talentos/${linha.id}` : null} colunas={[{ chave: "nome", titulo: "Nome" }, { chave: "cidade", titulo: "Cidade" }, { chave: "bairro", titulo: "Bairro" }, { chave: "estado", titulo: "Estado" }, { chave: "ensino", titulo: "Ensino" }, { chave: "curso", titulo: "Curso" }, { chave: "datacadastro", titulo: "Cadastro" }]} /> : null}
          {pathname === "/talentos/novo" ? <Formulario titulo="Cadastrar talento" destino="/api/v1/empresa/talentos" voltar="/talentos" campos={[["nome", "Nome", "text"], ["cpf", "CPF", "text"], ["email", "E-mail", "email"], ["celular", "Celular", "text"], ["cidade", "Cidade", "text"]]} /> : null}
          {pathname === "/relatorios/encaminhamentos" ? <Listagem titulo="Candidatos encaminhados" descricao="Pessoas que a DNA Work enviou para entrevista nas vagas da empresa." caminho="/api/v1/empresa/encaminhamentos" singular="encaminhamento" plural="encaminhamentos" linkNome={(linha) => linha.id ? `/relatorios/encaminhamentos/${linha.id}` : null} colunas={[{ chave: "nome", titulo: "Candidato" }, { chave: "cargo", titulo: "Vaga" }, { chave: "data", titulo: "Convocação" }, { chave: "data_entrevista", titulo: "Entrevista" }, { chave: "hora", titulo: "Hora" }, { chave: "situacao", titulo: "Situação" }]} /> : null}
          {pathname === "/relatorios/documentos" ? <Listagem titulo="Documentos" descricao="Contratos e documentos de cada colaborador." caminho="/api/v1/empresa/documentos" singular="documento" plural="documentos" linkNome={(linha) => linha.id ? `/relatorios/documentos/${linha.id}` : null} colunas={[{ chave: "nome", titulo: "Colaborador" }, { chave: "documentos", titulo: "Contrato" }, { chave: "inicio", titulo: "Início" }, { chave: "situacao", titulo: "Situação" }]} /> : null}
          {pathname === "/relatorios/seguro" ? <Listagem titulo="Seguro de vida" descricao="Colaboradores cobertos pelo seguro e a vigência de cada um." caminho="/api/v1/empresa/seguro" singular="pessoa" plural="pessoas" linkNome={(linha) => linha.id ? `/relatorios/seguro/${linha.id}` : null} colunas={[{ chave: "nome", titulo: "Nome" }, { chave: "cargo", titulo: "Cargo" }, { chave: "cpf", titulo: "CPF" }, { chave: "inicio", titulo: "Início" }, { chave: "fim", titulo: "Fim" }]} /> : null}
          {pathname === "/relatorios/calendario" ? <Listagem titulo="Calendário" descricao="Entrevistas e compromissos marcados nas vagas." caminho="/api/v1/empresa/calendario" singular="compromisso" plural="compromissos" linkNome={(linha) => linha.id ? `/relatorios/calendario/${linha.id}` : null} colunas={[{ chave: "nome", titulo: "Compromisso" }, { chave: "cargo", titulo: "Vaga" }, { chave: "data", titulo: "Data" }, { chave: "hora", titulo: "Início" }, { chave: "termino", titulo: "Término" }]} /> : null}
          {pathname === "/avaliacoes" ? <Listagem titulo="Avaliações" descricao="Avaliações de desempenho dos colaboradores." caminho="/api/v1/empresa/avaliacoes" singular="avaliação" plural="avaliações" linkNome={(linha) => linha.id ? `/avaliacoes/${linha.id}` : null} colunas={[{ chave: "nome", titulo: "Colaborador" }, { chave: "ciclo", titulo: "Ciclo" }, { chave: "area", titulo: "Área" }, { chave: "data", titulo: "Data" }, { chave: "situacao", titulo: "Situação" }]} /> : null}
          {pathname === "/holerite" ? <Listagem titulo="Holerites" descricao="Folha de pagamento por colaborador e competência." caminho="/api/v1/empresa/holerites" singular="holerite" plural="holerites" linkNome={(linha) => linha.id ? `/holerite/${linha.id}` : null} colunas={[{ chave: "nome", titulo: "Nome" }, { chave: "cargo", titulo: "Cargo" }, { chave: "competencia", titulo: "Competência" }, { chave: "bruto", titulo: "Bruto" }, { chave: "liquido", titulo: "Líquido" }]} /> : null}
          {pathname === "/usuarios" ? <Listagem titulo="Usuários" descricao="O acesso da empresa ao portal é único. Para alguém ajudar no ponto, dê permissões a um colaborador na lista abaixo; ele usa o app do ponto com o CPF e a senha dele." caminho="/api/v1/empresa/usuarios" singular="usuário" plural="usuários" linkNome={(linha) => linha.id ? `/usuarios/${linha.id}` : null} colunas={[{ chave: "nome", titulo: "Nome" }, { chave: "email", titulo: "E-mail" }, { chave: "tipo", titulo: "Tipo" }, { chave: "situacao", titulo: "Situação" }]} /> : null}
          {pathname === "/usuarios" ? <div className="mt-8"><PermissoesPontoLista /></div> : null}
          {pathname.startsWith("/usuarios/colaborador/") ? <PermissoesColaborador id={decodeURIComponent(pathname.slice("/usuarios/colaborador/".length))} /> : null}
          {pathname === "/usuarios/novo" ? <Navigate to="/usuarios" replace /> : null}
          {pathname === "/empresa/filial" ? <Formulario titulo="Cadastrar filial" destino="/api/v1/empresa/filiais" voltar="/empresa" campos={[["nome", "Nome", "text"], ["cnpj", "CNPJ", "text"], ["email", "E-mail", "email"], ["cidade", "Cidade", "text"]]} /> : null}
          {pathname === "/empresa" ? <EmpresaDados /> : null}
          {pathname === "/senha" ? <AlterarSenhaPage /> : null}
          {pathname === "/faturas" ? <Faturas /> : null}
          {pathname === "/vagas" ? <VagasPage tipos={tipos} /> : null}
          {pathname === "/contratados" ? <Consulta titulo="Contratados" descricao="Todas as contratações feitas pela DNA Work para a empresa." caminho="/api/v1/empresa/contratados" singular="contratação" plural="contratações" linkNome={(linha) => linha.id ? `/contratados/${linha.id}` : null} colunas={[{ chave: "nome", titulo: "Colaborador" }, { chave: "inicio", titulo: "Contratação" }, { chave: "departamento", titulo: "Departamento" }, { chave: "cargo", titulo: "Cargo" }, { chave: "contrato", titulo: "Modalidade" }, { chave: "situacao", titulo: "Situação" }]} /> : null}
          {telaInterna(pathname)}
          {pathname === "/opcao" && link && !atual ? <Painel titulo="Opção não liberada" texto="Esta tela não faz parte das opções deste usuário." /> : null}
          {pathname === "/opcao" && atual ? <Painel titulo={atual.label} texto="Esta opção ainda está sendo preparada no portal novo. Se precisar dela agora, fale com a DNA Work." /> : null}
          </div>
        </main>
      </div>
    </div>
  );
}

function Marca({ expandido, onNavigate }: { expandido: boolean; onNavigate?: () => void }) {
  return (
    <Link to="/dashboard" onClick={onNavigate} aria-label="DNA Work, página inicial" className="inline-flex min-w-0 items-center">
      <span className="flex w-12 shrink-0 items-center justify-center"><DnaWorkLogo altura={20} comNome={false} /></span>
      <span className={`overflow-hidden whitespace-nowrap font-display text-[20px] font-bold leading-none tracking-tight text-primary transition-[opacity,max-width,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${expandido ? "ml-1 max-w-[160px] opacity-100" : "ml-0 max-w-0 opacity-0"}`}>
        DNA Work
      </span>
    </Link>
  );
}

const rotuloMenu = (expandido: boolean) =>
  `min-w-0 flex-1 truncate whitespace-nowrap pr-3 text-left transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${expandido ? "translate-x-0 opacity-100" : "pointer-events-none -translate-x-2 opacity-0"}`;

function ItemLink({ href, label, icone: Icone, ativo, expandido, onNavigate, nivel = 0 }: { href: string; label: string; icone: LucideIcon; ativo: boolean; expandido: boolean; onNavigate: () => void; nivel?: number }) {
  if (nivel > 0) {
    return (
      <Link to={href} onClick={onNavigate} title={label} aria-current={ativo ? "page" : undefined}
        className={`flex h-10 w-full items-center gap-2.5 rounded-[10px] px-3 text-[14px] leading-5 transition-colors duration-200 ${ativo ? "bg-brand-raised font-semibold text-on-brand" : "font-medium text-on-brand-muted hover:bg-white/[0.08] hover:text-on-brand"}`}>
        <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${ativo ? "bg-primary" : "bg-on-brand-muted/60"}`} />
        <span className="min-w-0 truncate">{label}</span>
      </Link>
    );
  }
  return (
    <Link to={href} onClick={onNavigate} title={expandido ? undefined : label} aria-label={expandido ? undefined : label} aria-current={ativo ? "page" : undefined}
      className={`relative flex h-12 w-full shrink-0 items-center rounded-[12px] transition-colors duration-200 ${ativo ? "bg-brand-raised text-on-brand" : "text-on-brand-muted hover:bg-white/[0.08] hover:text-on-brand"}`}>
      <span className={`grid h-12 w-12 shrink-0 place-items-center ${ativo ? "text-primary" : ""}`}><Icone size={20} /></span>
      <span className={`${rotuloMenu(expandido)} text-[15px] font-medium leading-[22px]`}>{label}</span>
    </Link>
  );
}

function Ramo({ item, ativo, expandido, onNavigate, nivel = 0 }: { item: ItemMenu; ativo: string | null; expandido: boolean; onNavigate: () => void; nivel?: number }) {
  const { pathname, search } = useLocation();
  const marcadoEm = (ramo: ItemMenu): boolean => {
    if (ramo.link) {
      const href = destinoDoLink(ramo.link);
      if (href.startsWith("/opcao")) return ativo === ramo.link;
      if (href.includes("?")) return pathname + search === href;
      return pathname === href || (href !== "/" && pathname.startsWith(`${href}/`) && !ramo.children.length && !irmaoMaisExato(href, pathname));
    }
    return ramo.children.some(marcadoEm);
  };
  const [open, setOpen] = useState(() => !item.link && marcadoEm(item));
  const Icon = iconeDe(item.label);
  if (item.link) {
    return <li><ItemLink href={destinoDoLink(item.link)} label={item.label} icone={Icon} ativo={marcadoEm(item)} expandido={expandido} onNavigate={onNavigate} nivel={nivel} /></li>;
  }
  const temAtivo = marcadoEm(item);
  return (
    <li className="grid gap-1">
      <button type="button" aria-expanded={open && expandido} title={expandido ? undefined : item.label} aria-label={expandido ? undefined : item.label} onClick={() => setOpen((value) => !value)}
        className={`flex h-12 w-full items-center rounded-[12px] transition-colors duration-200 hover:bg-white/[0.08] hover:text-on-brand ${temAtivo ? "text-on-brand" : "text-on-brand-muted"}`}>
        <span className={`grid h-12 w-12 shrink-0 place-items-center ${temAtivo ? "text-primary" : ""}`}><Icon size={20} /></span>
        <span className={`${rotuloMenu(expandido)} text-[15px] font-medium leading-[22px]`}>{item.label}</span>
        <ChevronDown size={16} className={`mr-3 shrink-0 transition duration-200 ${expandido ? "opacity-100" : "w-0 opacity-0"} ${open ? "" : "-rotate-90"}`} />
      </button>
      {open && expandido ? (
        <ul className="nav-sub ml-6 grid gap-0.5 border-l border-white/10 pl-2.5">
          {item.children.map((filho) => <Ramo key={filho.id} item={filho} ativo={ativo} expandido={expandido} onNavigate={onNavigate} nivel={nivel + 1} />)}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * Cada submenu vira um link só, para a lista: "Usuários › Consultar / Cadastrar" vira "Usuários", e o cadastro fica num
 * botão na própria lista (como no ponto). Submenus com várias telas diferentes (ex.: Relatórios) continuam abrindo.
 * As permissões não mudam: o menu da API continua o mesmo, só o desenho muda.
 */
function simplificarMenu(item: ItemMenu): ItemMenu {
  const ehCadastro = (filho: ItemMenu) => /^(cadastrar|abrir|criar)\b/i.test(filho.label) || /\/(nova|novo|filial)(\?|$)/.test(destinoDoLink(filho.link ?? ""));
  const achatar = (grupo: ItemMenu): ItemMenu => {
    if (grupo.link || !grupo.children.length || grupo.children.some((filho) => filho.children.length)) return grupo;
    const listas = grupo.children.filter((filho) => !ehCadastro(filho));
    if (listas.length > 1) return grupo;
    const principal = listas[0] ?? grupo.children[0];
    const label = grupo.label.replace(/^configurar\s+/i, "");
    return { ...grupo, label: label.charAt(0).toUpperCase() + label.slice(1), link: principal.link, children: [] };
  };
  const filhos = item.children.map(achatar);
  // Grupo do topo com um link só (ex.: Financeiro › Financeiro) vira o próprio link.
  if (!item.link && filhos.length === 1 && filhos[0].link) return { ...item, link: filhos[0].link, children: [] };
  return simplificarPonto({ ...item, children: filhos });
}

/** Ponto Inteligente: pedidos de ajuste e permissões junto dos colaboradores, e escala + carga horária viram "Jornadas". */
function simplificarPonto(item: ItemMenu): ItemMenu {
  if (!/ponto/i.test(item.label)) return item;
  let temJornada = false;
  return {
    ...item,
    children: item.children.flatMap((grupo) => {
      // Os pedidos de ajuste ficam logo depois da lista de colaboradores do ponto (quem vê o ponto, vê os pedidos).
      if (grupo.link && destinoDoLink(grupo.link) === "/ponto/colaboradores") {
        return [
          grupo,
          { id: `${grupo.id}-solicitacoes`, label: "Solicitações de ajuste", link: "/ponto/solicitacoes", children: [] },
        ];
      }
      // Escala e carga horária viraram um cadastro só: um item "Jornadas de trabalho" no lugar dos dois.
      if (!grupo.link || destinoDoLink(grupo.link) !== "/jornadas") return [grupo];
      if (temJornada) return [];
      temJornada = true;
      return [{ ...grupo, label: "Jornadas de trabalho" }];
    }),
  };
}

/** /vagas não fica marcado em /vagas/nova quando "Abrir vaga" também está no menu. */
/** O acesso da empresa ao portal é único: o "Cadastrar" de Usuários do menu antigo some. */
function semCadastroDeUsuario(itens: ItemMenu[]): ItemMenu[] {
  return itens
    .filter((item) => !(item.link && destinoDoLink(item.link) === "/usuarios/novo"))
    .map((item) => ({ ...item, children: semCadastroDeUsuario(item.children) }));
}

function irmaoMaisExato(href: string, pathname: string) {
  return pathname.endsWith("/nova") || pathname.endsWith("/novo") || (href === "/empresa" && pathname === "/empresa/filial");
}

function EmpresaSelect({ empresas, atual }: { empresas: Empresa[]; atual: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const trocar = useMutation({
    mutationFn: (empresaId: string) => api("/api/v1/empresa/sessao/empresa", { method: "POST", body: JSON.stringify({ empresaId }) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      navigate("/dashboard");
    },
  });
  const nomeAtual = empresas.find((empresa) => empresa.id === atual)?.nome ?? empresas[0]?.nome;
  if (empresas.length < 2) {
    return nomeAtual ? (
      <div className="flex h-[62px] flex-col justify-center rounded-[12px] border border-white/10 bg-brand-raised px-3.5">
        <span className="text-[12px] leading-4 text-on-brand-muted">Empresa</span>
        <span className="mt-0.5 truncate text-[15px] font-semibold leading-[22px] text-on-brand" title={nomeAtual}>{nomeAtual}</span>
      </div>
    ) : null;
  }
  return (
    <label className="relative flex h-[62px] flex-col justify-center rounded-[12px] border border-white/10 bg-brand-raised px-3.5 focus-within:border-potential">
      <span className="text-[12px] leading-4 text-on-brand-muted">Empresa · trocar</span>
      <select className="mt-0.5 w-full cursor-pointer appearance-none truncate bg-transparent pr-6 text-[15px] font-semibold leading-[22px] text-on-brand outline-none [color-scheme:dark]" value={atual} onChange={(event) => trocar.mutate(event.target.value)} aria-label="Empresa" disabled={trocar.isPending}>
        {empresas.map((empresa) => <option key={empresa.id} value={empresa.id} className="bg-brand text-on-brand">{empresa.nome}</option>)}
      </select>
      <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute bottom-3.5 right-3 text-on-brand-muted" />
    </label>
  );
}

function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [erro, setErro] = useState("");
  const [entrou, setEntrou] = useState("");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const login = useMutation({
    mutationFn: () => api<{ nome?: string }>("/api/v1/empresa/login", { method: "POST", body: JSON.stringify({ email, password }) }),
    onSuccess: async (resposta) => {
      await queryClient.invalidateQueries({ queryKey: ["sessao-empresa"] });
      setEntrou(resposta.data.nome || email);
    },
    onError: (error) => setErro(error instanceof ApiError ? error.message : "Falha no login."),
  });
  useEffect(() => {
    if (!entrou) return;
    const timer = window.setTimeout(() => navigate("/dashboard"), 8000);
    return () => window.clearTimeout(timer);
  }, [entrou, navigate]);
  if (entrou) {
    return (
      <FundoLiquido>
        <div className="grid w-full max-w-xs justify-items-center rounded-[2rem] bg-white px-6 py-8 text-center shadow-2xl" role="status">
          <video
            className="h-40 w-40 rounded-2xl object-contain sm:h-44 sm:w-44"
            src="/login-sucesso.webm"
            autoPlay
            muted
            playsInline
            aria-label={`Login realizado, ${entrou}`}
            onEnded={() => navigate("/dashboard")}
          />
          <p className="mt-4 text-lg font-extrabold text-[#1c1524]">Login realizado</p>
          <p className="text-sm text-[#6f6578]">{entrou}</p>
        </div>
        </FundoLiquido>
    );
  }
  return (
    <FundoLiquido>
      <form className="relative w-full max-w-md rounded-[2rem] bg-white px-5 pb-8 pt-16 shadow-[0_24px_50px_rgb(49_10_80_/_18%)] sm:px-8" onSubmit={(event) => { event.preventDefault(); setErro(""); login.mutate(); }}>
        <span className="absolute left-1/2 top-0 z-10 flex h-24 w-32 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-2xl bg-white px-3 shadow-[0_14px_28px_rgb(49_10_80_/_18%)]">
          <img src="/logo-mono.png" alt="DNA Work" className="h-12 w-full object-contain" />
        </span>
        <label className="relative block">
          <User size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-500" />
          <input className="h-12 w-full rounded-full bg-[#eceff3] pl-11 pr-4 text-sm outline-none focus:ring-4 focus:ring-[#7c3aed]/20" type="text" autoComplete="username" required placeholder="E-mail" aria-label="E-mail" value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="relative mt-4 block">
          <Lock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-500" />
          <input className="h-12 w-full rounded-full bg-[#eceff3] pl-11 pr-4 text-sm outline-none focus:ring-4 focus:ring-[#7c3aed]/20" type="password" autoComplete="current-password" required placeholder="Senha" aria-label="Senha" value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        {erro ? <p className="mt-3 text-sm text-rose-600" role="alert">{erro}</p> : null}
        <button className="mt-6 h-12 w-full rounded-full bg-[#7c3aed] text-sm font-bold tracking-wide text-white transition duration-200 hover:bg-[#6d28d9] active:scale-[0.98] disabled:opacity-60" disabled={login.isPending}>
          {login.isPending ? "ENTRANDO…" : "ENTRAR"}
        </button>
        <Link to="/cadastro" className="mt-4 block text-center text-sm font-semibold text-[#5b21b6]">Cadastrar minha empresa</Link>
        <Link to="/ponto/login" className="mt-2 block text-center text-sm font-semibold text-[#5b21b6]">Sou colaborador e quero bater ponto</Link>
      </form>
      </FundoLiquido>
  );
}

function SenhaPage() {
  const [password, setPassword] = useState("");
  const [confirma, setConfirma] = useState("");
  const [erro, setErro] = useState("");
  const queryClient = useQueryClient();
  const salvar = useMutation({
    mutationFn: () => api("/api/v1/empresa/senha", { method: "POST", body: JSON.stringify({ password }) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["sessao-empresa"] });
    },
    onError: (error) => setErro(error instanceof ApiError ? error.message : "Não foi possível atualizar a senha."),
  });
  return (
    <TelaCentral>
      <Card className="w-full max-w-md p-6 sm:p-8">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-violet-50 text-violet-700"><Lock size={20} /></span>
        <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-ink">Crie uma senha nova</h1>
        <p className="mt-1 text-sm text-slate-500">É o primeiro acesso ou a senha foi redefinida. Use pelo menos 6 caracteres.</p>
        <form className="mt-6 grid gap-4" onSubmit={(event) => {
          event.preventDefault();
          if (password !== confirma) { setErro("As senhas não conferem."); return; }
          setErro("");
          salvar.mutate();
        }}>
          <Field label="Nova senha"><Input type="password" autoComplete="new-password" minLength={6} required value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
          <Field label="Repita a senha"><Input type="password" autoComplete="new-password" minLength={6} required value={confirma} onChange={(event) => setConfirma(event.target.value)} /></Field>
          {erro ? <Alerta>{erro}</Alerta> : null}
          <Button type="submit" className="h-11" disabled={salvar.isPending}>{salvar.isPending ? "Salvando…" : "Salvar senha"}</Button>
        </form>
      </Card>
    </TelaCentral>
  );
}

function Sair({ compacto = false }: { compacto?: boolean }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const sair = useMutation({
    mutationFn: () => api("/api/v1/empresa/logout", { method: "POST" }),
    onSettled: async () => {
      queryClient.clear();
      navigate("/login");
    },
  });
  return (
    <button type="button" className="flex h-12 w-full items-center rounded-[12px] text-on-brand-muted transition-colors duration-200 hover:bg-white/[0.08] hover:text-on-brand" onClick={() => sair.mutate()} title={compacto ? "Sair" : undefined} aria-label={compacto ? "Sair" : undefined}>
      <span className="grid h-12 w-12 shrink-0 place-items-center"><LogOut size={20} /></span>
      <span className={`${rotuloMenu(!compacto)} text-[15px] font-medium leading-[22px]`}>Sair</span>
    </button>
  );
}

function Painel({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <CabecalhoPagina titulo={titulo} />
      <Empty titulo="Em preparação" texto={texto} acao={<Link to="/dashboard" className={botao("secondary", "botao")}>Voltar ao início</Link>} />
    </div>
  );
}

function TelaCentral({ children }: { children: ReactNode }) {
  return <FundoRoxo>{children}</FundoRoxo>;
}

function FundoRoxo({ children, className = "", papel }: { children: ReactNode; className?: string; papel?: "status" }) {
  return (
    <div className={`login-fundo ${className}`} role={papel}>
      <span className="login-orb login-orb-a" aria-hidden="true" />
      <span className="login-orb login-orb-b" aria-hidden="true" />
      <span className="login-orb login-orb-c" aria-hidden="true" />
      <div className="login-fundo-conteudo">{children}</div>
    </div>
  );
}

function EmpresaDados() {
  const dados = useQuery({ queryKey: ["empresa-dados"], queryFn: () => api<{ nome: string; razao_social: string | null; cnpj: string | null; email: string | null; telefone: string | null; cidade: string | null; uf: string | null; responsavel: string | null; filiais: Array<{ nome: string; cnpj: string | null; cidade: string | null }> }>("/api/v1/empresa/empresa") });
  const empresa = dados.data?.data;
  const campos: Array<[string, string | null | undefined]> = [
    ["Razão social", empresa?.razao_social], ["CNPJ", empresa?.cnpj], ["Cidade", [empresa?.cidade, empresa?.uf].filter(Boolean).join("/")],
    ["Telefone", empresa?.telefone], ["E-mail", empresa?.email], ["Responsável", empresa?.responsavel],
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <CabecalhoPagina titulo={empresa?.nome || "Empresa"} descricao="Dados cadastrais da empresa e das filiais." acoes={<Link to="/empresa/filial" className={botao("primary", "botao")}><Plus size={16} /> Cadastrar filial</Link>} />
      {dados.isLoading ? <Skeleton className="h-40" /> : null}
      {dados.isError ? <Alerta>{dados.error instanceof ApiError ? dados.error.message : "Não foi possível carregar os dados da empresa."}</Alerta> : null}
      {empresa ? (
        <Card className="p-0">
          <dl className="grid sm:grid-cols-2 lg:grid-cols-3">
            {campos.map(([rotulo, valor]) => (
              <div key={rotulo} className="border-b border-slate-100 px-4 py-3">
                <dt className="text-xs font-medium text-slate-500">{rotulo}</dt>
                <dd className="mt-0.5 truncate text-sm font-semibold text-ink">{valor || "—"}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}
      {empresa ? (
        <section className="grid gap-3">
          <h2 className="text-base font-bold text-ink">Filiais</h2>
          {empresa.filiais.length ? (
            <Card className="p-0">
              <ul className="divide-y divide-slate-100">
                {empresa.filiais.map((filial) => (
                  <li key={`${filial.nome}-${filial.cnpj}`} className="flex items-center gap-3 px-4 py-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600"><Building2 size={16} /></span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">{filial.nome}</p>
                      <p className="text-xs text-slate-500">{[filial.cnpj, filial.cidade].filter(Boolean).join(" · ") || "Sem CNPJ e cidade"}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ) : <Empty titulo="Nenhuma filial cadastrada" texto="Cadastre as filiais para separar colaboradores e vagas por unidade." />}
        </section>
      ) : null}
    </div>
  );
}

function telaInterna(pathname: string) {
  const regras: Array<[RegExp, string, string]> = [
    [/^\/colaboradores\/(?!novo$)([^/]+)$/, "colaborador", "/colaboradores"],
    [/^\/contratados\/([^/]+)$/, "contratado", "/contratados"],
    [/^\/vagas\/(?!nova$)([^/]+)$/, "vaga", "/vagas"],
    [/^\/talentos\/(?!novo$)([^/]+)$/, "talento", "/talentos"],
    [/^\/feriados\/(?!novo$)([^/]+)$/, "feriado", "/feriados"],
    [/^\/usuarios\/(?!novo$)([^/]+)$/, "usuario", "/usuarios"],
    [/^\/holerite\/([^/]+)$/, "holerite", "/holerite"],
    [/^\/faturas\/([^/]+)$/, "fatura", "/faturas"],
    [/^\/relatorios\/encaminhamentos\/([^/]+)$/, "encaminhamento", "/relatorios/encaminhamentos"],
    [/^\/relatorios\/documentos\/([^/]+)$/, "documento", "/relatorios/documentos"],
    [/^\/relatorios\/seguro\/([^/]+)$/, "seguro", "/relatorios/seguro"],
    [/^\/relatorios\/calendario\/([^/]+)$/, "calendario", "/relatorios/calendario"],
    [/^\/avaliacoes\/([^/]+)$/, "avaliacao", "/avaliacoes"],
  ];
  for (const [regra, tipo, voltar] of regras) {
    const achou = pathname.match(regra);
    if (achou?.[1]) {
      const id = achou[1];
      return (
        <Ficha
          caminho={`/api/v1/empresa/detalhe/${tipo}/${encodeURIComponent(id)}`}
          voltar={voltar}
          rotuloVoltar={tituloDaRota(voltar)}
          acao={tipo === "vaga" ? (situacao) => <CancelarVaga id={id} situacao={situacao} /> : undefined}
        />
      );
    }
  }
  return null;
}

function acessosLiberados(itens: ItemMenu[]) {
  const nomes = new Map<string, string>([
    ["/colaboradores", "Colaboradores"],
    ["/vagas", "Vagas"],
    ["/ponto/relatorio", "Ponto"],
    ["/faturas", "Faturas"],
    ["/relatorios/encaminhamentos", "Encaminhados"],
    ["/relatorios/documentos", "Documentos"],
    ["/relatorios/seguro", "Seguro"],
    ["/relatorios/calendario", "Calendário"],
  ]);
  const achados: Array<{ href: string; label: string }> = [];
  const visitar = (lista: ItemMenu[]) => {
    for (const item of lista) {
      if (item.link) {
        const href = destinoDoLink(item.link);
        const label = nomes.get(href);
        if (label && !achados.some((acesso) => acesso.href === href)) achados.push({ href, label });
      }
      if (item.children.length) visitar(item.children);
    }
  };
  visitar(itens);
  return achados;
}

function destinoDoLink(link: string): string {
  const [base, query] = link.split("?");
  const tipo = new URLSearchParams(query ?? "").get("Tipo");
  // Itens que só existem no portal novo já vêm com o caminho.
  if (base.startsWith("/")) return link;
  if (base === "principal.php") return "/dashboard";
  if (base === "buscar-candidato-ponto.php") return "/ponto/colaboradores";
  if (base === "cadastrar-colaborador.php") return "/colaboradores/novo";
  if (base === "buscar-escala.php" || base === "buscar-carga-horaria.php") return "/jornadas";
  if (base === "cadastrar-escala.php" || base === "cadastrar-carga-horaria.php") return "/jornadas?novo=1";
  if (base === "buscar-feriado.php") return "/feriados";
  if (base === "cadastrar-feriado.php") return "/feriados/novo";
  if (base === "relatorio-ponto-em-massa.php") return "/ponto/relatorio";
  if (base === "buscar-faturas.php") return "/faturas";
  if (base === "buscar-contratados.php") return "/contratados";
  if (base === "buscar-vagas.php") return "/vagas";
  if (base === "cadastrar-vaga-estagio.php") return "/vagas/nova?tipo=1";
  if (base === "buscar-candidato.php") return "/colaboradores";
  if (base === "banco-de-talentos.php") return "/talentos";
  if (base === "cadastrar-candidato.php") return "/talentos/novo";
  if (base === "relatorio-encaminhamento.php") return "/relatorios/encaminhamentos";
  if (base === "relatorio-documento-pendente.php") return "/relatorios/documentos";
  if (base === "relatorio-seguro-de-vida.php") return "/relatorios/seguro";
  if (base === "calendario-operador.php") return "/relatorios/calendario";
  if (base === "criar-avaliacao.php") return "/avaliacoes";
  if (base === "holerite.php") return "/holerite";
  if (base === "buscar-empresa.php") return "/empresa";
  if (base === "cadastrar-empresa-filial.php") return "/empresa/filial";
  if (base === "buscar-usuario.php") return "/usuarios";
  if (base === "cadastrar-usuario.php") return "/usuarios/novo";
  if (base === "cadastrar-vaga.php" && tipo === "4") return "/vagas";
  if (base === "cadastrar-vaga.php") return "/vagas/nova?tipo=2";
  return `/opcao?link=${encodeURIComponent(link)}`;
}

/** Ícone de cada menu e submenu pelo nome. As regras mais específicas vêm primeiro; sem regra, um ícone de pasta. */
const ICONES: Array<[RegExp, LucideIcon]> = [
  [/dashboard|in[ií]cio/, LayoutDashboard],
  [/jornada|carga hor/, Timer],
  [/solicita/, MessageSquarePlus],
  [/escala/, CalendarDays],
  [/feriado/, CalendarX],
  [/relat/, FileBarChart],
  [/holerite/, Receipt],
  [/fatura|financ/, Wallet],
  [/talento/, UserSearch],
  [/contratad/, UserCheck],
  [/usu[aá]rio/, UserCog],
  [/colaborador/, Users],
  [/vaga/, Briefcase],
  [/avalia/, ClipboardCheck],
  [/ponto/, Clock],
  [/treinamento/, GraduationCap],
  [/recrut/, UserSearch],
  [/pessoal/, IdCard],
  [/empresa/, Building2],
  [/setup|configura/, Settings],
];

function iconeDe(label: string): LucideIcon {
  const texto = label.toLowerCase();
  return ICONES.find(([regra]) => regra.test(texto))?.[1] ?? Folder;
}

function achar(itens: ItemMenu[], link: string): ItemMenu | null {
  for (const item of itens) {
    if (item.link === link) return item;
    const filho = achar(item.children, link);
    if (filho) return filho;
  }
  return null;
}

function temLink(itens: ItemMenu[], arquivo: string): boolean {
  return itens.some((item) => (item.link?.split("?")[0] === arquivo) || temLink(item.children, arquivo));
}

/** Modalidades de vaga que o menu deste usuário libera: 1 = estágio, 2 = CLT. */
function tiposDeVaga(itens: ItemMenu[]): TipoVaga[] {
  const tipos = new Set<TipoVaga>();
  const visitar = (lista: ItemMenu[]) => {
    for (const item of lista) {
      if (item.link) {
        const destino = destinoDoLink(item.link);
        if (destino === "/vagas/nova?tipo=1") tipos.add("1");
        if (destino === "/vagas/nova?tipo=2") tipos.add("2");
      }
      visitar(item.children);
    }
  };
  visitar(itens);
  return [...tipos].sort();
}

const TITULOS: Array<[RegExp, string]> = [
  [/^\/dashboard$/, "Início"],
  [/^\/senha$/, "Alterar senha"],
  [/^\/vagas\/nova$/, "Abrir vaga"],
  [/^\/vagas/, "Vagas"],
  [/^\/colaboradores\/novo$/, "Cadastrar colaborador"],
  [/^\/colaboradores/, "Colaboradores"],
  [/^\/contratados/, "Contratados"],
  [/^\/ponto\/relatorio$/, "Relatório de ponto"],
  [/^\/ponto\/solicitacoes$/, "Solicitações de ajuste"],
  [/^\/usuarios\/colaborador\//, "Permissões do ponto"],
  [/^\/ponto\/colaboradores$/, "Colaboradores"],
  [/^\/ponto/, "Ponto do colaborador"],
  [/^\/jornadas/, "Jornadas de trabalho"],
  [/^\/feriados/, "Feriados"],
  [/^\/faturas/, "Faturas"],
  [/^\/talentos/, "Banco de talentos"],
  [/^\/relatorios\/encaminhamentos/, "Candidatos encaminhados"],
  [/^\/relatorios\/documentos/, "Documentos"],
  [/^\/relatorios\/seguro/, "Seguro de vida"],
  [/^\/relatorios\/calendario/, "Calendário"],
  [/^\/avaliacoes/, "Avaliações"],
  [/^\/holerite/, "Holerites"],
  [/^\/empresa\/filial$/, "Cadastrar filial"],
  [/^\/empresa/, "Empresa"],
  [/^\/usuarios/, "Usuários"],
];

function tituloDaRota(pathname: string, opcao?: string) {
  if (pathname === "/opcao") return opcao ?? "Opção";
  return TITULOS.find(([regra]) => regra.test(pathname))?.[1] ?? "Portal da empresa";
}
