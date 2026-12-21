import { useCallback, useEffect, useState } from "react";

/** Tarjetas que se pintan de entrada y las que se añaden cada vez que se llega al final. */
export const LOTE_LISTA = 24;

/** Cuántos elementos tocan con `lotes` lotes pintados (nunca más que `total`). */
export function elementosVisibles(total: number, lotes: number, lote = LOTE_LISTA): number {
  return Math.min(total, Math.max(1, lotes) * lote);
}

/**
 * Lista larga que se pinta por tramos (21/12/2026, dueño: «el funcionamiento en móvil ha
 * bajado»). Con los 300 vinos pintados a la vez la página tenía unas 25.000 piezas y en el móvil
 * cada toque (abrir el menú, escribir en el buscador, un interruptor) tardaba segundos. Ahora se
 * pintan los primeros y, al acercarse al final con el dedo, los siguientes.
 *
 * - `visibles`: cuántos elementos pintar.
 * - `centinela`: `ref` de un elemento vacío al final de la lista; al asomar, se pinta otro lote.
 * - `clave`: cuando cambia (otro filtro, otra agrupación) se vuelve al primer lote.
 *
 * Sin `IntersectionObserver` (pruebas en jsdom, navegadores antiguos) se pinta todo, como antes.
 */
export function useListaProgresiva(total: number, clave: string) {
  const conObservador = typeof window !== "undefined" && typeof IntersectionObserver !== "undefined";
  const [estado, setEstado] = useState({ clave, lotes: 1 });
  const lotes = estado.clave === clave ? estado.lotes : 1;
  const visibles = conObservador ? elementosVisibles(total, lotes) : total;
  const [nodo, setNodo] = useState<HTMLElement | null>(null);
  const centinela = useCallback((el: HTMLElement | null) => setNodo(el), []);

  useEffect(() => {
    if (!nodo || !conObservador || visibles >= total) return;
    // El observador se crea de nuevo con cada lote: si el centinela sigue a la vista tras
    // pintar (pantalla alta, tarjetas cortas), avisa otra vez y se pinta el siguiente.
    const observador = new IntersectionObserver(
      (entradas) => {
        if (entradas.some((e) => e.isIntersecting)) setEstado({ clave, lotes: lotes + 1 });
      },
      // Se adelanta dos pantallas para que al llegar ya estén pintadas.
      { rootMargin: "0px 0px 1600px 0px" },
    );
    observador.observe(nodo);
    return () => observador.disconnect();
  }, [nodo, conObservador, visibles, total, clave, lotes]);

  return { visibles, quedan: total - visibles, centinela };
}
