import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * «‹ 2 / 3 ›» para las listas de Tráfico web que se parten en las filas que caben (sin scroll). No pinta nada
 * con una sola página. Va en la cabecera de la tarjeta para no quitarle alto a la lista.
 */
export function Paginador({
  pagina,
  paginas,
  onCambio,
  etiqueta,
}: {
  pagina: number;
  paginas: number;
  onCambio: (p: number) => void;
  /** Qué se pagina, para el lector de pantalla (p. ej. «páginas más vistas»). */
  etiqueta: string;
}) {
  if (paginas <= 1) return null;
  return (
    <nav aria-label={`Paginación de ${etiqueta}`} className="flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 pointer-coarse:h-11 pointer-coarse:w-11"
        onClick={() => onCambio(pagina - 1)}
        disabled={pagina === 0}
        aria-label="Página anterior"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </Button>
      <span aria-live="polite">
        {pagina + 1} / {paginas}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 pointer-coarse:h-11 pointer-coarse:w-11"
        onClick={() => onCambio(pagina + 1)}
        disabled={pagina >= paginas - 1}
        aria-label="Página siguiente"
      >
        <ChevronRight className="h-4 w-4" aria-hidden />
      </Button>
    </nav>
  );
}
