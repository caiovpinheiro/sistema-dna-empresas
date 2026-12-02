import type { ReactNode } from "react";
import { DnaWorkLogo } from "./dna-work-logo";
import { CheckSucesso, TextoDesfoque, duracaoDesfoque } from "./sucesso-animado";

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

/** Confirmação animada de acesso, a mesma do fim do cadastro: check laranja que salta e texto que sai do desfoque. */
export function ConfirmacaoAcesso({ titulo, texto }: { titulo: string; texto?: string }) {
  return (
    <div className="grid w-full max-w-sm justify-items-center rounded-[24px] border border-line bg-surface px-6 py-9 text-center shadow-pop" role="status" aria-live="polite">
      <CheckSucesso rotulo={titulo} />
      <p className="mt-5 font-display text-[22px] font-bold leading-[28px] text-ink"><TextoDesfoque texto={titulo} atraso={900} /></p>
      {texto ? <p className="mt-1 text-[15px] text-muted"><TextoDesfoque texto={texto} atraso={1250} /></p> : null}
    </div>
  );
}

/** Quanto esperar (ms) antes de seguir para a próxima tela, para a animação terminar e ainda dar para ler. */
export function tempoConfirmacao(titulo: string, texto?: string) {
  return Math.max(duracaoDesfoque(titulo, 900), texto ? duracaoDesfoque(texto, 1250) : 0) + 700;
}
