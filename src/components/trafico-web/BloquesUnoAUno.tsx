import { useState, type ReactNode } from "react";
import { useIsBelow } from "@/hooks/use-mobile";
import { Paginador } from "./Paginador";

/**
 * Varios bloques en rejilla; en el móvil (< 768 px), uno cada vez con «‹ 1 / 3 ›» encima, para que quepan sin
 * scroll (regla del dueño, 10/12/2026: «NO quiero scroll ni vertical ni lateral en Tráfico web»).
 */
export function BloquesUnoAUno({
  bloques,
  etiqueta,
  className,
  "data-testid": testId,
}: {
  bloques: ReactNode[];
  /** Qué se pagina, para el lector de pantalla. */
  etiqueta: string;
  /** Clases de la rejilla (tablet y escritorio). */
  className: string;
  "data-testid"?: string;
}) {
  const movil = useIsBelow(768);
  const [indice, setIndice] = useState(0);
  if (!movil || bloques.length <= 1) {
    return (
      <div className={className} data-testid={testId}>
        {bloques}
      </div>
    );
  }
  const actual = Math.min(indice, bloques.length - 1);
  return (
    <div className="space-y-1" data-testid={testId}>
      <div className="flex justify-end">
        <Paginador pagina={actual} paginas={bloques.length} onCambio={setIndice} etiqueta={etiqueta} />
      </div>
      {bloques[actual]}
    </div>
  );
}
