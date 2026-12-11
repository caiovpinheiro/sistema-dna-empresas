import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { Janela } from "./janela";

export type BlocoTermo = { antes?: string; rotulo?: string; texto: string; item?: boolean };
export type SecaoTermo = { titulo: string; grupo: string | null; blocos: BlocoTermo[] };
export const POLITICA_DE_PRIVACIDADE = "https://dnawork.ai/politica-de-privacidade";

/** Texto completo dos Termos e do Anexo I, por seção (o título do Anexo aparece antes da primeira seção dele). */
export function TextoDosTermos({ secoes }: { secoes: SecaoTermo[] }) {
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

type TermosVigentes = { versao: string; titulo: string; secoes: SecaoTermo[] };

/** Termos vigentes para consulta dentro do portal (mesmo texto aceito no cadastro). Só carrega quando a janela abre. */
export function JanelaTermos({ aberta, onFechar }: { aberta: boolean; onFechar: () => void }) {
  const termos = useQuery({
    queryKey: ["termos-vigentes"],
    queryFn: async () => (await api<TermosVigentes>("/api/v1/publico/cadastro/termos")).data,
    enabled: aberta,
    staleTime: Infinity,
  });
  return (
    <Janela
      titulo={termos.data?.titulo ?? "Termos e compromissos"}
      descricao={termos.data ? `Versão ${termos.data.versao}` : undefined}
      aberta={aberta}
      onFechar={onFechar}
    >
      {termos.isPending ? <p className="text-sm text-muted">Carregando os termos…</p> : null}
      {termos.isError ? <p className="text-sm text-danger">Não foi possível carregar os termos. Tente de novo em instantes.</p> : null}
      {termos.data ? (
        <div>
          <a className="text-sm font-bold text-link underline" href={POLITICA_DE_PRIVACIDADE} target="_blank" rel="noreferrer">Ler a Política de Privacidade</a>
          <TextoDosTermos secoes={termos.data.secoes} />
        </div>
      ) : null}
    </Janela>
  );
}
