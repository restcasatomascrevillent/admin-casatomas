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
// Para unir en el control «qué foto se leyó» con «qué foto ha quedado» en la
// ficha del vino. Si el formulario guarda la misma foto que se leyó (lote), se
// encuentra por la foto; si no (en el móvil se lee la foto reducida), se usa la
// lectura más reciente aún sin usar de los últimos 30 minutos.

const MS_LECTURA_VIGENTE = 30 * 60_000;
const porFoto = new WeakMap<Blob, string>();
const recientes: { id: string; en: number; usada: boolean }[] = [];

export function nuevoIdLectura(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `l-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Apunta que estas fotos son de la lectura `id`. */
export function apuntarLectura(id: string, ...fotos: (Blob | null | undefined)[]): void {
  for (const f of fotos) if (f) porFoto.set(f, id);
  recientes.push({ id, en: Date.now(), usada: false });
  while (recientes.length > 20) recientes.shift();
}

/** Otra foto que sale de la misma lectura (la encuadrada del lote), sin contarla como lectura nueva. */
export function asociarFotoALectura(deFoto: Blob, nueva: Blob): void {
  const id = porFoto.get(deFoto);
  if (id) porFoto.set(nueva, id);
}

/** La lectura de la que sale esta foto (y la marca como usada), o null. */
export function lecturaDeFoto(foto: Blob | null | undefined, ahora = Date.now()): string | null {
  const directa = foto ? porFoto.get(foto) : undefined;
  const elegida = directa
    ? recientes.find((r) => r.id === directa)
    : [...recientes].reverse().find((r) => !r.usada && ahora - r.en <= MS_LECTURA_VIGENTE);
  if (elegida) elegida.usada = true;
  return directa ?? elegida?.id ?? null;
}

/** Solo para las pruebas. */
export function _olvidarLecturas(): void {
  recientes.length = 0;
}
