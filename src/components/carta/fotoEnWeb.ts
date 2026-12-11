/**
 * ¿Ve el cliente esta foto en la web de Casa Tomás? Lo que dice la etiqueta
 * «Activa en web» / «No activa en web» que va sobre la foto de cada plato y
 * vino del panel (el dueño, 11/12/2026).
 *
 * Copia las reglas de la web (repo web-casatomas), no las inventa:
 *  - Platos y vinos solo salen con `activado` y `restaurante` a true
 *    (`activado=eq.true&restaurante=is.true` en scripts/carta-ssg.mjs y en
 *    CartaPlatos/CartaVinos).
 *  - Los platos enseñan foto solo si el interruptor «Fotos de platos en Casa
 *    Tomás» está encendido (useMostrarFotosPlatos en la web; sin fila o sin
 *    tabla, encendido).
 *  - `SIN_FOTO` de src/lib/fotos-carta-fondo.ts: fotos de plato que la web
 *    oculta a mano («Ajo y tomate»). Hasta que se suba otra foto para ese
 *    plato (el `?t=` crece o cambia el fichero), no se enseña.
 * Si cambia alguna de esas reglas en la web, hay que cambiarla aquí también.
 */

export type MotivoFotoNoActiva =
  | "plato_desactivado"
  | "vino_desactivado"
  | "fuera_de_carta"
  | "fotos_platos_apagadas"
  | "oculta_en_web";

/** `motivo` es `null` cuando la foto se ve. */
export type EstadoFotoWeb = { activa: boolean; motivo: MotivoFotoNoActiva | null };

const ACTIVA: EstadoFotoWeb = { activa: true, motivo: null };
const noActiva = (motivo: MotivoFotoNoActiva): EstadoFotoWeb => ({ activa: false, motivo });

/** Copia de `SIN_FOTO` de la web: fichero en Storage (`platos/<fichero>`) → `?t=` de la foto oculta. */
const SIN_FOTO_WEB: Readonly<Record<string, number>> = {
  "5af47fc0-d403-4c7e-9483-755fce9df0f4-carta-webp.webp": 1794253638434, // Ajo y tomate
};

const RE_FICHERO_STORAGE = /(?:^|\/)platos\/([^/?#]+)(?:\?([^#]*))?/;

/** Misma comprobación que `fotoConFondoNuevo` de la web para `SIN_FOTO`. */
export function fotoOcultaEnWeb(url: string): boolean {
  const m = RE_FICHERO_STORAGE.exec(url.trim());
  if (!m) return false;
  const oculta = SIN_FOTO_WEB[m[1]];
  if (oculta === undefined) return false;
  const t = m[2] ? new URLSearchParams(m[2]).get("t") : null;
  const n = t === null ? NaN : Number(t);
  return !Number.isFinite(n) || n <= oculta;
}

interface FilaCarta {
  activado?: boolean | null;
  restaurante?: boolean | null;
}

export function estadoFotoWebPlato(plato: FilaCarta & { imagen_url: string }, fotosPlatosEncendidas: boolean): EstadoFotoWeb {
  if (plato.activado !== true) return noActiva("plato_desactivado");
  if (plato.restaurante !== true) return noActiva("fuera_de_carta");
  if (!fotosPlatosEncendidas) return noActiva("fotos_platos_apagadas");
  if (fotoOcultaEnWeb(plato.imagen_url)) return noActiva("oculta_en_web");
  return ACTIVA;
}

export function estadoFotoWebVino(vino: FilaCarta): EstadoFotoWeb {
  if (vino.activado !== true) return noActiva("vino_desactivado");
  if (vino.restaurante !== true) return noActiva("fuera_de_carta");
  return ACTIVA;
}

export const EXPLICACION_FOTO_NO_ACTIVA: Record<MotivoFotoNoActiva, string> = {
  plato_desactivado: "El plato está desactivado: no sale en la web.",
  vino_desactivado: "El vino no está publicado: no sale en la web.",
  fuera_de_carta: "No está en la carta de la web de Casa Tomás.",
  fotos_platos_apagadas: "El interruptor «Fotos de platos en Casa Tomás» está apagado: la web no enseña fotos de platos.",
  oculta_en_web: "Esta foto se ocultó a mano en la web. Sube otra foto para que se vea.",
};
