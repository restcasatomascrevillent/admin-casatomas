import { useLayoutEffect, useState } from "react";
import { useTamanoElemento } from "@/hooks/useAlturaDisponible";

/**
 * Parte una lista en páginas de las filas que CABEN en `contenedor` (regla del dueño, 10/12/2026: «sin scroll ni
 * vertical ni lateral en Tráfico web»). Mide el alto del contenedor, el de su cabecera (`[data-cabecera]`, p. ej. el
 * `<thead>`) y el de la primera fila (`[data-fila]`), y devuelve solo las filas de la página actual.
 *
 * Sin medida (jsdom, primer pintado, contenedor sin alto fijo) devuelve todas las filas en una sola página, así que
 * el llamador cae a su lista de siempre. Si la página actual deja de existir (cambian los datos o la ventana crece),
 * se queda en la última que hay.
 */
export function usePaginaQueCabe<T>(filas: T[], contenedor: HTMLElement | null) {
  const tam = useTamanoElemento(contenedor);
  const [medidas, setMedidas] = useState<{ cabecera: number; fila: number } | null>(null);
  const [pagina, setPagina] = useState(0);

  useLayoutEffect(() => {
    if (!contenedor || !tam) return;
    const fila = contenedor.querySelector<HTMLElement>("[data-fila]")?.getBoundingClientRect().height ?? 0;
    const cabecera = contenedor.querySelector<HTMLElement>("[data-cabecera]")?.getBoundingClientRect().height ?? 0;
    if (fila <= 0) return;
    setMedidas((m) => (m && m.fila === fila && m.cabecera === cabecera ? m : { cabecera, fila }));
  }, [contenedor, tam, filas.length]);

  const porPagina =
    tam && medidas ? Math.max(1, Math.floor((tam.alto - medidas.cabecera) / medidas.fila)) : Math.max(1, filas.length);
  const paginas = Math.max(1, Math.ceil(filas.length / porPagina));
  const actual = Math.min(pagina, paginas - 1);

  return {
    visibles: filas.slice(actual * porPagina, (actual + 1) * porPagina),
    pagina: actual,
    paginas,
    setPagina,
  };
}
