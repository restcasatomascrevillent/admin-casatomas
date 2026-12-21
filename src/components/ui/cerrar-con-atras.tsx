import { useEffect, useRef } from "react";

/**
 * «Atrás» del móvil (19/12/2026, Susana con Android): la flecha de la barra del
 * sistema cierra la ventana, el panel o el menú que haya abierto, en vez de
 * salirse de la sección y llevar a la pantalla de antes (a menudo, Inicio).
 *
 * Cómo: al abrirse una capa (Dialog, AlertDialog, Sheet) se apila una entrada
 * en el historial con la MISMA URL y una marca de la capa. «Atrás» quita esa
 * entrada y la capa se cierra como con Escape, así que los diálogos que no se
 * dejan cerrar mientras guardan (`onEscapeKeyDown` con `preventDefault`) siguen
 * sin cerrarse, y entonces se vuelve a apilar la marca. Si la capa se cierra de
 * otra forma (la X, «Guardar», tocar fuera), se quita su entrada para que el
 * siguiente «Atrás» no tenga que pulsarse dos veces.
 *
 * Solo con dedo (`pointer: coarse`): móviles y tabletas. En escritorio y en las
 * pruebas (matchMedia simulado a `false`) no hace nada.
 */

const CLAVE = "__capasAbiertas";
let contador = 0;
/** Capas abiertas en esta carga de la página. */
const abiertas = new Set<string>();
let limpiezaInstalada = false;

type EstadoHistorial = Record<string, unknown> | null | undefined;

export function capasDelEstado(estado: unknown): string[] {
  const capas = (estado as EstadoHistorial)?.[CLAVE];
  return Array.isArray(capas) ? capas.filter((c): c is string => typeof c === "string") : [];
}

function capaSuperior(): string | undefined {
  const capas = capasDelEstado(window.history.state);
  return capas[capas.length - 1];
}

function conDedo(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
}

/**
 * Una entrada que quedó de una capa ya cerrada (se navegó desde dentro de la
 * ventana, o se recargó la página) se salta sola: tiene la misma URL que la de
 * debajo y, si no, «Atrás» parecería no hacer nada.
 */
function instalarLimpieza() {
  if (limpiezaInstalada) return;
  limpiezaInstalada = true;
  window.addEventListener("popstate", () => {
    const superior = capaSuperior();
    if (superior && !abiertas.has(superior)) window.history.back();
  });
}

function apilar(id: string) {
  const estado = (window.history.state as EstadoHistorial) ?? {};
  window.history.pushState({ ...estado, [CLAVE]: [...capasDelEstado(estado), id] }, "");
}

/** Va dentro del contenido de la capa (solo está montado mientras se ve). */
export function CerrarConAtras() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!conDedo()) return;
    instalarLimpieza();
    const id = `${Date.now().toString(36)}-${++contador}`;
    abiertas.add(id);
    apilar(id);
    let reapilar: number | undefined;

    const alVolver = () => {
      if (capasDelEstado(window.history.state).includes(id)) return;
      // Radix cierra solo la capa de más arriba con Escape (una lista desplegable abierta
      // dentro de la ventana se cierra antes que la ventana, como en Android).
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      window.clearTimeout(reapilar);
      reapilar = window.setTimeout(() => {
        const sigueAbierta = ref.current?.parentElement?.getAttribute("data-state") === "open";
        if (sigueAbierta && !capasDelEstado(window.history.state).includes(id)) apilar(id);
      }, 120);
    };
    window.addEventListener("popstate", alVolver);

    return () => {
      window.removeEventListener("popstate", alVolver);
      window.clearTimeout(reapilar);
      abiertas.delete(id);
      // Después de lo que haga el mismo toque (p. ej. «Guardar» y navegar a otra página):
      // si ya se navegó, la entrada queda debajo y se salta sola al volver.
      window.setTimeout(() => {
        if (capaSuperior() === id) window.history.back();
      }, 0);
    };
  }, []);

  return <span ref={ref} hidden aria-hidden="true" data-cerrar-con-atras="" />;
}
