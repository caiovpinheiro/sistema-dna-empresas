import type { ReactNode } from "react";
import { DnaWorkLogo } from "./dna-work-logo";

/**
 * Fundo das telas de acesso (login da empresa, login do ponto, troca de senha): azul institucional com os brilhos
 * laranja e azul do design system, só em CSS. O nome continua o mesmo para as telas que já usam.
 */
export function FundoLiquido({ children }: { children: ReactNode }) {
  return (
    <div className="login-liquido on-brand">
      <span className="login-orb login-orb-a" aria-hidden="true" />
      <span className="login-orb login-orb-b" aria-hidden="true" />
      <span className="login-orb login-orb-c" aria-hidden="true" />
      <div className="login-fundo-conteudo">{children}</div>
    </div>
  );
}

/** Cartão branco das telas de acesso, com o logotipo em cima. */
export function CartaoAcesso({ titulo, subtitulo, children, className = "" }: { titulo?: string; subtitulo?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`w-full max-w-[440px] rounded-[24px] border border-line bg-surface p-6 text-ink shadow-pop sm:p-8 ${className}`}>
      <DnaWorkLogo altura={28} />
      {titulo ? <h1 className="mt-6 font-display text-[28px] font-bold leading-[34px] text-ink">{titulo}</h1> : null}
      {subtitulo ? <p className="mt-1.5 text-[15px] leading-[22px] text-muted">{subtitulo}</p> : null}
      {children}
    </div>
  );
}

/** Confirmação animada de acesso (substitui o vídeo antigo, que era roxo). */
export function ConfirmacaoAcesso({ titulo, texto }: { titulo: string; texto?: string }) {
  return (
    <div className="grid w-full max-w-xs justify-items-center rounded-[24px] border border-line bg-surface px-6 py-8 text-center shadow-pop" role="status" aria-live="polite">
      <svg viewBox="0 0 120 120" className="acesso-ok-circulo h-32 w-32" aria-hidden="true">
        <circle cx="60" cy="60" r="48" fill="var(--surface-brand)" />
        <circle className="acesso-ok-anel" cx="60" cy="60" r="48" fill="none" stroke="var(--primary)" strokeWidth="6" strokeLinecap="round" transform="rotate(-90 60 60)" />
        <path className="acesso-ok-check" d="M40 61 l13 13 l27 -28" fill="none" stroke="var(--on-brand)" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <p className="mt-4 font-display text-[20px] font-bold leading-[26px] text-ink">{titulo}</p>
      {texto ? <p className="text-[14px] text-muted">{texto}</p> : null}
    </div>
  );
}
