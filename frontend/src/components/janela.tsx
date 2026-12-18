import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";

/**
 * Janela (diálogo) por cima da página. Fecha no X, no Esc e clicando fora. No celular sobe de baixo e ocupa a largura.
 */
export function Janela({ titulo, descricao, aberta, onFechar, larga = false, children }: {
  titulo: string;
  descricao?: string;
  aberta: boolean;
  onFechar: () => void;
  /** Mais espaço no computador (ex.: a grade de dias da jornada). */
  larga?: boolean;
  children: ReactNode;
}) {
  const idTitulo = useId();
  const caixa = useRef<HTMLDivElement>(null);
  const fechar = useRef(onFechar);
  fechar.current = onFechar;

  useEffect(() => {
    if (!aberta) return;
    const anterior = document.activeElement as HTMLElement | null;
    const rolagem = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Primeiro campo que dá para mudar (somente leitura fica de fora) ou o botão de fechar recebe o foco.
    const primeiro = caixa.current?.querySelector<HTMLElement>("input:not([readonly]):not([disabled]), select:not([disabled]), textarea:not([readonly])")
      ?? caixa.current?.querySelector<HTMLElement>("button");
    primeiro?.focus();
    const tecla = (event: KeyboardEvent) => {
      if (event.key === "Escape") fechar.current();
      // Tab fica dentro da janela: do último volta ao primeiro (e Shift+Tab ao contrário), sem ir para a página de trás.
      if (event.key !== "Tab" || !caixa.current) return;
      const focaveis = [...caixa.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])")];
      if (!focaveis.length) return;
      const [inicio, fim] = [focaveis[0], focaveis[focaveis.length - 1]];
      const atual = document.activeElement;
      if (event.shiftKey && (atual === inicio || !caixa.current.contains(atual))) { event.preventDefault(); fim.focus(); }
      else if (!event.shiftKey && (atual === fim || !caixa.current.contains(atual))) { event.preventDefault(); inicio.focus(); }
    };
    window.addEventListener("keydown", tecla);
    return () => {
      window.removeEventListener("keydown", tecla);
      document.body.style.overflow = rolagem;
      anterior?.focus?.();
    };
  }, [aberta]);

  if (!aberta) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--overlay)] sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onFechar();
      }}
    >
      <div
        ref={caixa}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        className={`grid max-h-[92vh] w-full gap-5 overflow-y-auto rounded-t-[24px] border border-line bg-surface p-5 shadow-pop sm:max-h-[90vh] sm:rounded-[24px] sm:p-6 ${larga ? "sm:max-w-5xl" : "sm:max-w-3xl"}`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-1">
            <h2 id={idTitulo} className="font-display text-[22px] font-bold leading-7 text-ink">{titulo}</h2>
            {descricao ? <p className="text-[14px] leading-5 text-muted">{descricao}</p> : null}
          </div>
          <button type="button" aria-label="Fechar janela" onClick={onFechar} className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] text-muted transition-colors hover:bg-hover hover:text-ink">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Janela de cadastro ligada ao endereço (?novo=1): o botão "voltar" do navegador fecha, e links antigos de cadastro
 * (ex.: /escalas/nova) abrem a lista já com a janela aberta.
 */
export function useCadastroNaUrl(): [boolean, () => void, () => void] {
  const [busca, setBusca] = useSearchParams();
  const aberta = busca.get("novo") === "1";
  const abrir = () => {
    const proxima = new URLSearchParams(busca);
    proxima.set("novo", "1");
    setBusca(proxima);
  };
  const fecharJanela = () => {
    const proxima = new URLSearchParams(busca);
    proxima.delete("novo");
    setBusca(proxima, { replace: true });
  };
  return [aberta, abrir, fecharJanela];
}
