import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { AlertCircle, AlertTriangle, Check, CheckCircle2, Inbox, Info, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";

/*
 * Componentes compartilhados no design system DNA Work (marketing). As cores vêm dos tokens de index.css
 * (bg-surface, text-muted, border-line, bg-primary…); nenhuma cor fica escrita aqui.
 */

/** Junta classes ignorando vazios. */
export function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

type Variante = "primary" | "secondary" | "ghost" | "danger" | "on-brand" | "lixeira";
type Tamanho = "sm" | "md" | "lg" | "icone";

const buttonBase = "inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[12px] font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-55";

const variants: Record<Variante, string> = {
  primary: "border border-transparent bg-primary font-semibold text-on-primary hover:bg-primary-hover active:bg-primary-active",
  secondary: "border-2 border-control bg-surface text-ink hover:border-[var(--hover-border)] hover:bg-hover active:bg-hover-strong",
  ghost: "border border-transparent bg-transparent text-link hover:bg-hover-strong active:bg-hover",
  /** Ação que não volta atrás (ex.: cancelar vaga). */
  danger: "border-2 border-danger bg-surface text-danger hover:bg-danger-bg",
  /** Botão secundário em cima do azul institucional (banner, menu). */
  "on-brand": "border border-white/20 bg-brand-raised text-on-brand hover:bg-white/10",
  /** Ícone de apagar: discreto, vermelho ao passar o mouse. */
  lixeira: "border border-transparent bg-transparent text-muted hover:bg-danger-bg hover:text-danger",
};

const sizes: Record<Tamanho, string> = {
  sm: "px-3.5 py-1.5 text-[14px] leading-[20px] rounded-[10px]",
  md: "px-4 py-2.5 text-[15px] leading-[22px]",
  lg: "px-6 py-3.5 text-[16px] leading-[24px]",
  icone: "p-2 text-[14px] leading-5 rounded-[10px]",
};

export function Button({ variant = "primary", tamanho = "md", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variante; tamanho?: Tamanho }) {
  return <button className={cn(buttonBase, variants[variant], sizes[tamanho], className)} {...props} />;
}

/** Mesmo visual do Button, para links (react-router Link recebe className). */
export function botao(variant: Variante = "primary", extra = "", tamanho: Tamanho = "md") {
  return cn(buttonBase, variants[variant], sizes[tamanho], extra);
}

const campoBase = "w-full min-w-0 rounded-[12px] border-[1.5px] border-control bg-surface text-ink outline-none transition-colors placeholder:text-subtle hover:border-ink focus:border-ink focus:ring-4 focus:ring-[var(--focus-ring)]/10 disabled:cursor-not-allowed disabled:bg-sunken disabled:opacity-70 aria-[invalid=true]:border-danger";

/** Hora e data têm largura mínima própria no navegador: espaço interno menor para caber nas grades compactas. */
const compacto = (tipo?: string) => (tipo === "time" || tipo === "date" || tipo === "month" ? "px-2.5 text-[14px] tabular-nums" : "px-3.5 text-[15px]");

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn("h-11", campoBase, compacto(props.type), className)} />;
}

export function Select({ className = "", ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn("h-11 pl-3.5 pr-9 text-[15px]", campoBase, className)} />;
}

export function Textarea({ className = "", ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn("min-h-24 px-3.5 py-3 text-[15px] leading-6", campoBase, className)} />;
}

/** Escolha em segmentos (ex.: carga semanal no formulário): um selecionado por vez, como um rádio. */
export function Segmentos<T extends string>({ opcoes, valor, onChange, rotulo }: {
  opcoes: Array<{ id: T; rotulo: string }>;
  valor: T;
  onChange: (id: T) => void;
  rotulo: string;
}) {
  return (
    <div role="radiogroup" aria-label={rotulo} className="inline-flex h-11 w-fit items-stretch rounded-[12px] border-[1.5px] border-control bg-surface p-1">
      {opcoes.map((opcao) => {
        const ativo = opcao.id === valor;
        return (
          <button key={opcao.id} type="button" role="radio" aria-checked={ativo} onClick={() => onChange(opcao.id)}
            className={cn("min-w-14 rounded-[8px] px-3 text-[14px] font-semibold transition-colors", ativo ? "bg-ink text-surface" : "text-muted hover:bg-hover hover:text-ink")}>
            {opcao.rotulo}
          </button>
        );
      })}
    </div>
  );
}

export function Field({ label, dica, erro, className = "", children }: { label: string; dica?: string; erro?: string; className?: string; children: ReactNode }) {
  return (
    <label className={cn("grid content-start gap-1.5", className)}>
      <span className="text-[14px] font-medium leading-5 text-ink">{label}{dica ? <span className="ml-1.5 font-normal text-subtle">({dica})</span> : null}</span>
      {children}
      {erro ? <span role="alert" className="inline-flex items-center gap-1.5 text-[13px] font-medium leading-[18px] text-danger"><AlertCircle size={15} className="shrink-0" />{erro}</span> : null}
    </label>
  );
}

export function Card({ className = "", children }: { className?: string; children: ReactNode }) {
  return <section className={cn("rounded-[16px] border border-line bg-surface p-6 shadow-card", className)}>{children}</section>;
}

/** Título de card com ação opcional à direita ("Ver todas →"), como nos cards do painel do marketing. */
export function CardTitulo({ titulo, subtitulo, acao }: { titulo: string; subtitulo?: ReactNode; acao?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="font-display text-[20px] font-medium leading-[26px] text-ink">{titulo}</h2>
        {subtitulo ? <p className="mt-0.5 text-[14px] leading-5 text-muted">{subtitulo}</p> : null}
      </div>
      {acao ? <div className="mt-0.5 shrink-0">{acao}</div> : null}
    </div>
  );
}

/** Link de texto com seta, para "Ver todas", "Abrir" etc. */
export function LinkAcao({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1.5 whitespace-nowrap text-[14px] font-medium leading-5 text-link hover:underline">
      {children}
      <span aria-hidden="true">→</span>
    </Link>
  );
}

/** Cabeçalho das telas: título, uma frase do que a tela faz e as ações principais à direita. */
export function CabecalhoPagina({ titulo, descricao, acoes, children }: { titulo: string; descricao?: ReactNode; acoes?: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div className="grid min-w-0 gap-1">
        <h1 className="font-display text-[28px] font-bold leading-[34px] text-ink sm:text-[32px] sm:leading-[38px]">{titulo}</h1>
        {descricao ? <p className="max-w-2xl text-[15px] leading-[22px] text-muted">{descricao}</p> : null}
        {children}
      </div>
      {acoes ? <div className="flex flex-wrap items-center gap-3">{acoes}</div> : null}
    </header>
  );
}

/** Filtro em abas (sublinhado laranja na aba ativa), com contagem opcional. Um selecionado por vez. */
export function FiltroChips<T extends string>({ opcoes, valor, onChange, rotulo }: {
  opcoes: Array<{ id: T; rotulo: string; contagem?: number }>;
  valor: T;
  onChange: (id: T) => void;
  rotulo: string;
}) {
  return (
    <div className="flex max-w-full items-center gap-1 overflow-x-auto border-b border-line" role="group" aria-label={rotulo}>
      {opcoes.map((opcao) => {
        const ativo = opcao.id === valor;
        return (
          <button
            key={opcao.id}
            type="button"
            aria-pressed={ativo}
            onClick={() => onChange(opcao.id)}
            className={cn(
              "relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2.5 text-[15px] leading-[22px] transition-colors",
              ativo ? "font-semibold text-ink" : "font-medium text-muted hover:text-ink",
            )}
          >
            {opcao.rotulo}
            {opcao.contagem != null ? (
              <span className={cn("rounded-full px-2 py-0.5 text-[12px] font-semibold leading-4 tabular-nums", ativo ? "bg-orange-100 text-link" : "bg-sunken text-muted")}>{opcao.contagem}</span>
            ) : null}
            {ativo ? <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] rounded-t-full bg-primary" /> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Quantos resultados a lista mostra. */
export function Resumo({ total, singular, plural, carregando }: { total: number; singular: string; plural: string; carregando?: boolean }) {
  return (
    <p className="text-[14px] text-muted" aria-live="polite">
      {carregando ? "Carregando…" : <><span className="font-semibold tabular-nums text-ink">{total.toLocaleString("pt-BR")}</span> {total === 1 ? singular : plural}</>}
    </p>
  );
}

const alertas: Record<"erro" | "aviso" | "info" | "ok", { caixa: string; icone: string; Icone: LucideIcon }> = {
  erro: { caixa: "border-danger bg-danger-bg", icone: "text-danger", Icone: AlertCircle },
  aviso: { caixa: "border-warning bg-warning-bg", icone: "text-warning", Icone: AlertTriangle },
  info: { caixa: "border-info bg-info-bg", icone: "text-info", Icone: Info },
  ok: { caixa: "border-success bg-success-bg", icone: "text-success", Icone: CheckCircle2 },
};

/** Mensagem de erro, aviso, informação ou sucesso, no mesmo formato em todas as telas. */
export function Alerta({ children, tom = "erro" }: { children: ReactNode; tom?: "erro" | "aviso" | "info" | "ok" }) {
  const { caixa, icone, Icone } = alertas[tom];
  return (
    <div role={tom === "erro" ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-[12px] border px-4 py-3 text-[14px] leading-5 text-ink", caixa)}>
      <Icone size={18} className={cn("mt-px shrink-0", icone)} aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

type Tom = "info" | "brand" | "neutral" | "success" | "warning" | "danger" | "forte";

const tons: Record<Tom, string> = {
  info: "bg-info-bg text-info",
  brand: "bg-orange-100 text-link",
  neutral: "bg-sunken text-muted",
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  /** Alerta que precisa saltar aos olhos (ex.: almoço perto da entrada). */
  forte: "bg-danger text-white",
};

const tomDoValor: Record<string, Tom> = {
  aberta: "success",
  ativo: "success",
  paga: "success",
  aprovada: "success",
  pausada: "warning",
  pendente: "warning",
  "fora do ponto": "warning",
  contratada: "info",
  ferias: "info",
  recesso: "info",
  clt: "info",
  estagio: "brand",
  fechada: "neutral",
  encerrado: "neutral",
  inativo: "neutral",
  desligado: "neutral",
  vencida: "danger",
  recusada: "danger",
  almoco: "forte",
  // Candidatos encaminhados para entrevista (interno e CRM).
  agendada: "info",
  remarcada: "warning",
  encaminhado: "info",
  compareceu: "success",
  aprovado: "success",
  cancelada: "neutral",
  faltou: "danger",
  reprovado: "danger",
};

/** Selo de situação ou modalidade. O tom sai do texto normalizado (Aberta, Estágio, CLT…) ou de `tom`. */
export function Badge({ value, tom, children }: { value?: string | null; tom?: Tom; children: ReactNode }) {
  const escolhido = tom ?? tomDoValor[chave(value)] ?? "neutral";
  return <span className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-medium leading-[18px]", tons[escolhido])}>{children}</span>;
}

export function chave(valor?: string | null) {
  const texto = (valor ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  if (texto.startsWith("estagi")) return "estagio";
  if (texto.includes("clt") || texto.includes("efetiv")) return "clt";
  return texto;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={cn("animate-pulse rounded-[16px] bg-sunken", className)} />;
}

/** Lista vazia: ícone num círculo laranja claro, título, texto e ação opcional. */
export function Empty({ titulo, texto, acao, icone: Icone = Inbox }: { titulo: string; texto: string; acao?: ReactNode; icone?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center rounded-[16px] border border-dashed border-line bg-surface px-6 py-10 text-center">
      <div className="mb-4 grid h-16 w-16 place-items-center rounded-full bg-orange-100 text-link"><Icone size={26} aria-hidden="true" /></div>
      <h3 className="font-display text-[18px] font-medium leading-6 text-ink">{titulo}</h3>
      <p className="mt-1.5 max-w-md text-[14px] leading-5 text-muted">{texto}</p>
      {acao ? <div className="mt-5">{acao}</div> : null}
    </div>
  );
}

/** Bloco numerado de formulário: número laranja no passo atual e azul com ✓ quando o passo já está completo. */
export function Bloco({ numero, titulo, texto, feito = false, children }: { numero: number; titulo: string; texto: string; feito?: boolean; children: ReactNode }) {
  return (
    <section className="grid gap-5 rounded-[16px] border border-line bg-surface p-5 shadow-card md:p-6">
      <header className="flex items-start gap-3">
        <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-full text-[14px] font-bold", feito ? "bg-ink text-surface" : "bg-primary text-on-primary")}>
          {feito ? <Check size={16} /> : numero}
        </span>
        <div>
          <h2 className="font-display text-[18px] font-medium leading-6 text-ink">{titulo}</h2>
          <p className="text-[14px] leading-5 text-muted">{texto}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

/** Iniciais num círculo (azul institucional ou laranja claro). */
export function Avatar({ nome, tom = "laranja", tamanho = "md", className = "" }: { nome: string; tom?: "azul" | "laranja"; tamanho?: "sm" | "md" | "lg"; className?: string }) {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  const iniciais = ((partes[0]?.[0] ?? "") + (partes.length > 1 ? partes[partes.length - 1][0] : "")).toUpperCase() || "?";
  const medida = tamanho === "sm" ? "h-9 w-9 text-[13px]" : tamanho === "lg" ? "h-14 w-14 text-[18px]" : "h-11 w-11 text-[14px]";
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 select-none items-center justify-center rounded-full font-display font-bold", medida, tom === "azul" ? "bg-ink text-surface" : "bg-orange-200 text-ink", className)}>
      {iniciais}
    </span>
  );
}

/** Indicador do painel: rótulo, ícone em quadrado laranja claro, número grande e contexto. Vira link com `to`. */
export function StatCard({ rotulo, valor, contexto, icone: Icone, to }: { rotulo: string; valor: ReactNode; contexto?: ReactNode; icone: LucideIcon; to?: string }) {
  const conteudo = (
    <div className="flex h-full flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-3">
        <span className="text-[14px] font-medium leading-5 text-muted">{rotulo}</span>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-orange-100 text-link"><Icone size={20} aria-hidden="true" /></span>
      </div>
      <div>
        <div className="font-display text-[40px] font-bold leading-[44px] tabular-nums text-ink">{valor}</div>
        {contexto ? <p className="mt-1.5 text-[14px] leading-5 text-muted">{contexto}</p> : null}
      </div>
    </div>
  );
  const classe = "block rounded-[16px] border border-line bg-surface p-6 text-left shadow-card transition-colors";
  return to
    ? <Link to={to} className={cn(classe, "hover:border-[var(--hover-border)] hover:bg-hover")}>{conteudo}</Link>
    : <div className={classe}>{conteudo}</div>;
}

/** Barra de progresso fina (laranja sobre trilho cinza azulado). */
export function Progresso({ valor, total, rotulo }: { valor: number; total: number; rotulo: string }) {
  const pct = total > 0 ? Math.min(100, Math.round((valor / total) * 100)) : 0;
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-label={rotulo} aria-valuemin={0} aria-valuemax={total} aria-valuenow={valor}>
      <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
    </div>
  );
}
