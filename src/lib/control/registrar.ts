// ============================================================================
//  Registro de «Control» (Auditoría → Control), 19/12/2026
// ----------------------------------------------------------------------------
//  Lo que pasa en el navegador y no deja rastro en la base de datos: el lector
//  de etiquetas de vino (si leyó bien, qué foto se le dio, qué datos sacó) y la
//  subida de una foto de carta (qué foto se subió, si se le quitó el fondo y qué
//  foto ha quedado). Va a audit_log con la RPC `registrar_control_panel`
//  (20270104100000_auditoria_control): el autor lo pone el servidor.
//
//  Nunca lanza ni retrasa lo que hace el usuario: si falla, solo deja un aviso
//  en la consola.
// ============================================================================

export type TipoControl = "lector_etiqueta_vino" | "foto_carta";

/** Lado mayor de la miniatura que se guarda para verla en el control (px). */
export const LADO_MINIATURA = 320;
/** Tope de la miniatura en base64 (el SQL descarta las de más de 150 000). */
export const MAX_MINIATURA = 140_000;

/**
 * Miniatura JPEG (data URL) de una foto, para enseñar en el control qué foto se
 * subió. null si el navegador no puede (o pesa demasiado).
 */
export async function miniaturaDeFoto(foto: Blob | null | undefined, lado = LADO_MINIATURA): Promise<string | null> {
  if (!foto || typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  try {
    const bmp = await createImageBitmap(foto);
    try {
      const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height, 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bmp.width * escala));
      canvas.height = Math.max(1, Math.round(bmp.height * escala));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#ffffff"; // un PNG con transparencia no queda negro en JPEG
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      for (const calidad of [0.72, 0.55, 0.4]) {
        const url = canvas.toDataURL("image/jpeg", calidad);
        if (url.startsWith("data:image/jpeg") && url.length <= MAX_MINIATURA) return url;
      }
      return null;
    } finally {
      bmp.close?.();
    }
  } catch {
    return null;
  }
}

/** Manda un registro de control. No espera ni lanza. */
export function registrarControl(tipo: TipoControl, registro: string | null, detalles: Record<string, unknown>): void {
  void (async () => {
    try {
      const { supabase } = await import("@/integrations/supabase/client");
      const { error } = await supabase.rpc("registrar_control_panel" as never, {
        p_tipo: tipo,
        p_registro: registro,
        p_detalles: detalles,
      } as never);
      if (error) console.warn("[control] no se pudo registrar", tipo, error.message);
    } catch (e) {
      console.warn("[control] no se pudo registrar", tipo, e);
    }
  })();
}

// ─── Lecturas de etiqueta → foto del vino guardado ─────────────────────────────
// Identificador de traza (21/12/2026, Pablo: «un trace-id entre la subida de
// vino y la lectura para poder unirlas»). Cada lectura de etiqueta tiene un id;
// al guardar el vino, la foto lleva el id de la lectura de la que salió. La unión
// es siempre por la propia foto, nunca por cercanía en el tiempo:
//   · la foto que se leyó tal cual;
//   · una copia suya (en el móvil se lee una copia reducida de la foto elegida):
//     `enlazarCopiaDeFoto(original, copia)`;
//   · la foto encuadrada que sale de la lectura en el lote: `asociarFotoALectura`.
// Si se vuelve a leer la misma foto, vale la última lectura.

const porFoto = new WeakMap<Blob, string>();
/** Copia (reducida) → foto original de la que sale. */
const originalDe = new WeakMap<Blob, Blob>();

export function nuevoIdLectura(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `l-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** `copia` es la misma foto que `original` (reducida para leerla o recortarla). */
export function enlazarCopiaDeFoto(original: Blob, copia: Blob): void {
  if (original === copia) return;
  originalDe.set(copia, original);
  const id = porFoto.get(copia);
  if (id) porFoto.set(original, id);
}

/** Apunta que estas fotos (y las originales de las que son copia) son de la lectura `id`. */
export function apuntarLectura(id: string, ...fotos: (Blob | null | undefined)[]): void {
  for (const f of fotos) {
    if (!f) continue;
    porFoto.set(f, id);
    const original = originalDe.get(f);
    if (original) porFoto.set(original, id);
  }
}

/** Otra foto que sale de la misma lectura (la encuadrada del lote). */
export function asociarFotoALectura(deFoto: Blob, nueva: Blob): void {
  const id = porFoto.get(deFoto);
  if (id) porFoto.set(nueva, id);
}

/** El id de la lectura de la que sale esta foto, o null si no se leyó. */
export function lecturaDeFoto(foto: Blob | null | undefined): string | null {
  return (foto && porFoto.get(foto)) || null;
}
