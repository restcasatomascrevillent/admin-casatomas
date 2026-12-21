import { useEffect } from "react";

/** Por encima de esto (px) el teclado en pantalla está abierto: no se toca el scroll. */
const ALTO_MINIMO_TECLADO = 80;
/** Espera (ms) tras el último evento: el teclado y el rebote de iOS ya han terminado. */
const ESPERA_MS = 250;

export interface MedidasScroll {
  /** `window.scrollY`. */
  scrollY: number;
  /** Alto total del documento (`documentElement.scrollHeight`). */
  altoDocumento: number;
  /** Alto de la ventana (`window.innerHeight`). */
  altoVentana: number;
  /** Alto del viewport visual (`visualViewport.height`); sin soporte, el de la ventana. */
  altoVisible: number;
}

/**
 * Cuentas puras: a qué `scrollY` hay que volver, o `null` si la página está bien.
 *
 * La página está «atascada» cuando está desplazada más allá de su final: el documento no da para
 * ese scroll y debajo solo queda hueco en blanco. Con el teclado abierto no se corrige (iOS
 * desplaza la página a propósito para que se vea el campo en el que se escribe).
 */
export function scrollCorregido({ scrollY, altoDocumento, altoVentana, altoVisible }: MedidasScroll): number | null {
  if (scrollY <= 0) return null;
  if (altoVentana - altoVisible > ALTO_MINIMO_TECLADO) return null;
  const maximo = Math.max(0, Math.round(altoDocumento - altoVentana));
  return scrollY > maximo + 1 ? maximo : null;
}

/**
 * iPhone (21/12/2026, captura del dueño en Gestor Web › Vinos): la página se quedaba desplazada
 * hacia arriba, con las pestañas escondidas bajo la cabecera, la lista cortada y un hueco en
 * blanco debajo. Al abrir el teclado, iOS sube la página aunque no tenga scroll, y al cerrarlo
 * (o al cerrar una ventana con el teclado abierto) no siempre la devuelve a su sitio. Como las
 * páginas del panel miden su alto para caber justas en la pantalla, no se podía bajar con el dedo.
 *
 * Aquí se vigila: cuando la página queda desplazada más allá de su final sin teclado abierto ni
 * dedo en la pantalla, vuelve a su sitio.
 */
export function useScrollAtascado() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    let temporizador: number | undefined;
    let tocando = false;

    const corregir = () => {
      temporizador = undefined;
      if (tocando) return;
      const vv = window.visualViewport;
      const destino = scrollCorregido({
        scrollY: window.scrollY,
        altoDocumento: document.documentElement.scrollHeight,
        altoVentana: window.innerHeight,
        altoVisible: vv ? vv.height : window.innerHeight,
      });
      if (destino !== null) window.scrollTo(0, destino);
    };
    const programar = () => {
      window.clearTimeout(temporizador);
      temporizador = window.setTimeout(corregir, ESPERA_MS);
    };
    const alTocar = () => {
      tocando = true;
    };
    const alSoltar = () => {
      tocando = false;
      programar();
    };

    const vv = window.visualViewport;
    const pasivo = { passive: true } as const;
    window.addEventListener("scroll", programar, pasivo);
    window.addEventListener("focusout", programar);
    window.addEventListener("popstate", programar);
    window.addEventListener("pageshow", programar);
    document.addEventListener("visibilitychange", programar);
    window.addEventListener("touchstart", alTocar, pasivo);
    window.addEventListener("touchend", alSoltar, pasivo);
    window.addEventListener("touchcancel", alSoltar, pasivo);
    vv?.addEventListener("resize", programar);
    vv?.addEventListener("scroll", programar);
    return () => {
      window.clearTimeout(temporizador);
      window.removeEventListener("scroll", programar);
      window.removeEventListener("focusout", programar);
      window.removeEventListener("popstate", programar);
      window.removeEventListener("pageshow", programar);
      document.removeEventListener("visibilitychange", programar);
      window.removeEventListener("touchstart", alTocar);
      window.removeEventListener("touchend", alSoltar);
      window.removeEventListener("touchcancel", alSoltar);
      vv?.removeEventListener("resize", programar);
      vv?.removeEventListener("scroll", programar);
    };
  }, []);
}
