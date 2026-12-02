/**
 * Animação de entrada usada no fim do cadastro e em todos os logins: um halo laranja se espalha, o círculo laranja
 * "salta", o check se desenha e o texto sai do desfoque palavra por palavra. SVG + CSS, nas cores da DNA Work.
 */
export function CheckSucesso({ rotulo }: { rotulo: string }) {
  return (
    <div className="sucesso-check mx-auto" role="img" aria-label={rotulo}>
      <span className="sucesso-halo" aria-hidden="true" />
      <svg viewBox="0 0 120 120" className="sucesso-circulo" aria-hidden="true">
        <circle cx="60" cy="60" r="52" fill="var(--primary)" />
        <path className="sucesso-traco" d="M36 62 l16 16 l33 -35" fill="none" stroke="var(--on-brand)" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

/** Texto que sai do desfoque palavra por palavra (estilo "Blur Text" do React Bits). `atraso` em ms. */
export function TextoDesfoque({ texto, atraso = 0 }: { texto: string; atraso?: number }) {
  const palavras = texto.split(" ");
  return (
    <span aria-label={texto}>
      {palavras.map((palavra, i) => (
        <span key={`${palavra}-${i}`} aria-hidden="true" className="texto-desfoque" style={{ animationDelay: `${atraso + i * 110}ms` }}>
          {palavra}{i < palavras.length - 1 ? " " : ""}
        </span>
      ))}
    </span>
  );
}

/** Tempo (ms) até a animação terminar para um texto de `palavras` palavras que começa em `atraso`. */
export function duracaoDesfoque(texto: string, atraso: number) {
  return atraso + (texto.split(" ").length - 1) * 110 + 650;
}
