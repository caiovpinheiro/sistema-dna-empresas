import { MapPin } from "lucide-react";
import { cn } from "./ui";

export type SituacaoLocal = "ok" | "fora" | "sem_local" | "sem_referencia";
export type LocalMarcacao = { situacao: SituacaoLocal; lat: number | null; lng: number | null; distancia: number | null };

export const linkMapa = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;

function metros(distancia: number) {
  return distancia >= 1000 ? `${(distancia / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km` : `${distancia} m`;
}

/** Alfinete ao lado do horário: abre o ponto no mapa. Laranja quando a batida foi fora do local de trabalho. */
export function PinoLocal({ local }: { local: LocalMarcacao | null | undefined }) {
  if (!local || local.lat === null || local.lng === null) return null;
  const fora = local.situacao === "fora";
  const dica = local.situacao === "sem_referencia"
    ? "Sem local de trabalho definido para comparar. Clique para ver no mapa."
    : fora
      ? `A ${metros(local.distancia ?? 0)} do local de trabalho. Clique para ver no mapa.`
      : "Dentro do local de trabalho. Clique para ver no mapa.";
  return (
    <a href={linkMapa(local.lat, local.lng)} target="_blank" rel="noreferrer" title={dica} aria-label={dica}
      className={cn("ml-1 inline-flex align-[-2px]", fora ? "text-warning" : "text-subtle hover:text-ink")}>
      <MapPin size={14} aria-hidden="true" />
    </a>
  );
}
