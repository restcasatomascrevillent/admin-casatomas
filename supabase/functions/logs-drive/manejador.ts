// ============================================================================
//  logs-drive · lógica (sin Deno.env: los tests la llaman directa)
// ----------------------------------------------------------------------------
//  14/12/2026, petición del dueño: «crear en su Drive una carpeta de LOGS, para
//  que en Auditoría se pueda consultar directamente desde el admin, con años /
//  mes / semana dentro».
//
//  Carpeta: LOGS_DRIVE_CARPETA_ID (si existe) o, si no, «LOGS» en la raíz de
//  «Mi unidad» de la cuenta de Google del panel (la de las facturas; en la
//  demo, «LOGS (demo)»). La crea la propia función, así que vale también con
//  el permiso limitado drive.file. Dentro:
//      LOGS › 2026 › 12 Diciembre › Semana 2026-12-07 › tareas-programadas.log
//                                                       auditoria.log
//                                                       web.log
//                                                       admin.log
//  La semana va en el mes de su lunes (como hasta ahora en la Biblioteca).
//
//    POST { accion: "exportar", semana: "AAAA-MM-DD" (lunes), fuente }
//      fuente: tareas | auditoria | web | admin. Lee la semana de la base de
//      datos por lotes (logs_drive_lote), comprueba que el número de líneas
//      coincide con logs_drive_contar y lo sube a Drive. Si el fichero ya
//      existe, cambia su contenido (mismo enlace): repetir no duplica.
//      → { ok, fichero: { id, nombre, url, lineas, bytes, reemplazado }, carpeta_url }
//    POST { accion: "listar" }
//      → { ok, carpeta_url, anios: [{ nombre, id, meses: [{ nombre, id,
//          semanas: [{ nombre, id, url, ficheros: [{ id, nombre, bytes, url }] }] }] }] }
//    POST { accion: "leer", id, pagina?, buscar? }
//      Solo ficheros que estén dentro de LOGS (año › mes › semana). Devuelve
//      200 líneas de la página pedida (de las que contienen `buscar`, sin
//      distinguir mayúsculas, si se da).
//      → { ok, nombre, url, total_lineas, coincidencias, pagina, paginas, lineas: [{ n, texto }] }
//
//  Autenticación: pg_cron con el secreto (x-ocr-secret = OCR_TRABAJOS_SECRET,
//  como Telegram) o SUPER ADMIN con su JWT. No escribe en la base de datos.
// ============================================================================

import { ErrorDrive, esIdDrive, type ClienteDrive, type FicheroDrive } from "../_shared/google-drive.ts";
import type { ResultadoAutorizacion } from "../_shared/autorizacion.ts";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-ocr-secret, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

export const FUENTES = {
  tareas: "tareas-programadas.log",
  auditoria: "auditoria.log",
  web: "web.log",
  admin: "admin.log",
} as const;
export type Fuente = keyof typeof FUENTES;
export const esFuente = (v: unknown): v is Fuente => typeof v === "string" && Object.hasOwn(FUENTES, v);

/** Filas por llamada a logs_drive_lote (unos 2 MB de texto). */
export const LOTE = 5000;
/** Líneas por página al leer un log en el panel. */
export const POR_PAGINA = 200;
/** Un log semanal pesa unos 20 MB; más de esto no se abre desde el panel (se abre en Drive). */
export const MAX_BYTES_LEER = 80 * 1024 * 1024;

const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

/** «2026-12-07» si es un lunes válido; null si no. */
export function lunesValido(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v || d.getUTCDay() !== 1) return null;
  return v;
}

/** «2026-12-07» → ["2026", "12 Diciembre", "Semana 2026-12-07"]. */
export function tramosSemana(lunes: string): [string, string, string] {
  const [anio, mes] = lunes.split("-");
  return [anio, `${mes} ${MESES[Number(mes) - 1]}`, `Semana ${lunes}`];
}

export const urlFichero = (id: string) => `https://drive.google.com/file/d/${id}/view`;
export const urlCarpeta = (id: string) => `https://drive.google.com/drive/folders/${id}`;

type Drive = Pick<
  ClienteDrive,
  "configurado" | "buscarCarpeta" | "asegurarCarpeta" | "asegurarRuta" | "listarHijos" | "buscarEnCarpeta" | "subirReanudable" | "metadatos" | "descargar"
>;

export interface ConfigLogsDrive {
  /** pg_cron (secreto) o super admin. */
  autorizar: (req: Request) => Promise<ResultadoAutorizacion>;
  drive: Drive;
  /** Llamada a una función de la base de datos con service_role. */
  rpc: (nombre: string, args: Record<string, unknown>) => Promise<unknown>;
  /** LOGS_DRIVE_CARPETA_ID: carpeta raíz de los logs, si se quiere una concreta. */
  carpetaLogs?: string;
  /** false en la demo: la carpeta se llama «LOGS (demo)». */
  produccion: boolean;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const error = (msg: string, status: number) => json({ ok: false, error: msg }, status);

export const nombreRaiz = (produccion: boolean) => (produccion ? "LOGS" : "LOGS (demo)");

/** Id de la carpeta LOGS. Con `crear`, la crea en la raíz de «Mi unidad» si no existe; sin él, null si no hay. */
async function raiz(cfg: ConfigLogsDrive, crear: boolean): Promise<string | null> {
  const propia = (cfg.carpetaLogs ?? "").trim();
  if (esIdDrive(propia)) return propia;
  const nombre = nombreRaiz(cfg.produccion);
  return crear ? await cfg.drive.asegurarCarpeta(nombre, "root") : await cfg.drive.buscarCarpeta(nombre, "root");
}

async function exportar(cfg: ConfigLogsDrive, semana: string, fuente: Fuente, quien: string): Promise<Response> {
  const nombre = FUENTES[fuente];
  const partes: string[] = [];
  let lineas = 0;
  let bytes = 0;
  const cod = new TextEncoder();
  for (let desde = 0; ; desde += LOTE) {
    const lote = (await cfg.rpc("logs_drive_lote", { p_fuente: fuente, p_semana: semana, p_desde: desde, p_limite: LOTE })) as { filas?: number; texto?: string } | null;
    const filas = Number(lote?.filas ?? 0);
    if (filas > 0) {
      const texto = `${lote?.texto ?? ""}\n`;
      partes.push(texto);
      lineas += filas;
      bytes += cod.encode(texto).byteLength;
    }
    if (filas < LOTE) break;
  }
  const esperadas = Number(await cfg.rpc("logs_drive_contar", { p_fuente: fuente, p_semana: semana }));
  if (esperadas !== lineas) {
    return error(`${nombre} (${semana}): salen ${lineas} líneas y la base de datos tiene ${esperadas}; no se sube`, 500);
  }

  const base = await raiz(cfg, true);
  if (!base) return error("No se pudo crear la carpeta LOGS en Drive", 502);
  const carpeta = await cfg.drive.asegurarRuta(base, tramosSemana(semana));
  const previo = (await cfg.drive.buscarEnCarpeta(carpeta, nombre)).find((f) => f.name === nombre);
  const descripcion = `Casa Tomás · ${nombre} · semana del ${semana} (lunes a lunes, hora de Madrid) · ${lineas} líneas`;
  const f = await cfg.drive.subirReanudable({
    ...(previo ? { reemplazarId: previo.id } : { carpeta }),
    nombre,
    tipo: "text/plain",
    datos: new Blob(partes, { type: "text/plain" }),
    descripcion,
  });
  console.log(`[logs-drive] ${quien} · ${semana} · ${nombre} · ${lineas} líneas · ${bytes} B · ${previo ? "reemplazado" : "nuevo"}`);
  return json({
    ok: true,
    fichero: { id: f.id, nombre, url: urlFichero(f.id), lineas, bytes, reemplazado: !!previo },
    carpeta_url: urlCarpeta(carpeta),
  });
}

const porNombre = (a: FicheroDrive, b: FicheroDrive) => a.name.localeCompare(b.name, "es", { numeric: true });
const hijosDe = (lista: FicheroDrive[], padre: string) => lista.filter((f) => f.parents?.includes(padre)).sort(porNombre);

async function listar(cfg: ConfigLogsDrive): Promise<Response> {
  const base = await raiz(cfg, false);
  if (!base) return json({ ok: true, carpeta_url: null, anios: [] });
  const anios = await cfg.drive.listarHijos([base], "carpetas");
  const meses = anios.length ? await cfg.drive.listarHijos(anios.map((a) => a.id), "carpetas") : [];
  const semanas = meses.length ? await cfg.drive.listarHijos(meses.map((m) => m.id), "carpetas") : [];
  const ficheros = semanas.length ? await cfg.drive.listarHijos(semanas.map((s) => s.id), "ficheros") : [];
  // Lo más reciente arriba: años, meses y semanas al revés; los ficheros, por nombre.
  return json({
    ok: true,
    carpeta_url: urlCarpeta(base),
    anios: [...anios].sort(porNombre).reverse().map((a) => ({
      nombre: a.name,
      id: a.id,
      meses: hijosDe(meses, a.id).reverse().map((m) => ({
        nombre: m.name,
        id: m.id,
        semanas: hijosDe(semanas, m.id).reverse().map((s) => ({
          nombre: s.name,
          id: s.id,
          url: urlCarpeta(s.id),
          ficheros: hijosDe(ficheros, s.id).map((f) => ({ id: f.id, nombre: f.name, bytes: f.size ? Number(f.size) : null, url: urlFichero(f.id) })),
        })),
      })),
    })),
  });
}

/** true si el fichero está en LOGS › año › mes › semana. */
async function dentroDeLogs(cfg: ConfigLogsDrive, fichero: FicheroDrive): Promise<boolean> {
  const base = await raiz(cfg, false);
  if (!base) return false;
  let actual: FicheroDrive | null = fichero;
  for (let nivel = 0; nivel < 3; nivel++) {
    const padre = actual?.parents?.[0];
    if (!padre || padre === base) return false;
    actual = await cfg.drive.metadatos(padre);
    if (!actual || actual.trashed) return false;
  }
  return actual?.parents?.includes(base) ?? false;
}

async function leer(cfg: ConfigLogsDrive, cuerpo: Record<string, unknown>): Promise<Response> {
  const { id } = cuerpo;
  if (!esIdDrive(id)) return error("id no válido", 400);
  const pagina = Number.isInteger(cuerpo.pagina) && (cuerpo.pagina as number) >= 0 ? (cuerpo.pagina as number) : 0;
  const buscar = typeof cuerpo.buscar === "string" ? cuerpo.buscar.trim().slice(0, 200).toLowerCase() : "";

  const meta = await cfg.drive.metadatos(id, "id,name,mimeType,size,parents,trashed");
  if (!meta || meta.trashed || !(await dentroDeLogs(cfg, meta))) return error("Ese fichero no está en la carpeta LOGS", 404);
  if (meta.size && Number(meta.size) > MAX_BYTES_LEER) {
    return error(`«${meta.name}» pesa más de ${MAX_BYTES_LEER / 1024 / 1024} MB: ábrelo en Drive`, 413);
  }
  const { bytes } = await cfg.drive.descargar(id);
  const texto = new TextDecoder().decode(bytes);
  const todas = texto.split("\n");
  if (todas.length && todas[todas.length - 1] === "") todas.pop();
  const numeradas = todas.map((t, i) => ({ n: i + 1, texto: t }));
  const filtradas = buscar ? numeradas.filter((l) => l.texto.toLowerCase().includes(buscar)) : numeradas;
  const paginas = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
  const p = Math.min(pagina, paginas - 1);
  return json({
    ok: true,
    nombre: meta.name,
    url: urlFichero(id),
    total_lineas: todas.length,
    coincidencias: filtradas.length,
    pagina: p,
    paginas,
    lineas: filtradas.slice(p * POR_PAGINA, (p + 1) * POR_PAGINA),
  });
}

export function crearManejador(cfg: ConfigLogsDrive): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return error("Solo POST", 405);
    const quien = await cfg.autorizar(req);
    if (!quien.ok) return quien.response;

    let cuerpo: Record<string, unknown>;
    try {
      cuerpo = await req.json();
    } catch {
      return error("El cuerpo no es un JSON válido", 400);
    }
    const accion = cuerpo?.accion;
    if (accion !== "exportar" && accion !== "listar" && accion !== "leer") return error("Acción desconocida (exportar, listar o leer)", 400);
    if (!cfg.drive.configurado) return error("Drive no configurado (faltan los secretos GOOGLE_*)", 503);

    try {
      if (accion === "listar") return await listar(cfg);
      if (accion === "leer") return await leer(cfg, cuerpo);
      const semana = lunesValido(cuerpo.semana);
      if (!semana) return error("semana tiene que ser un lunes (AAAA-MM-DD)", 400);
      if (!esFuente(cuerpo.fuente)) return error(`fuente tiene que ser ${Object.keys(FUENTES).join(", ")}`, 400);
      return await exportar(cfg, semana, cuerpo.fuente, quien.userId === "servidor" ? "pg_cron" : `usuario:${quien.userId}`);
    } catch (e) {
      const msg = e instanceof ErrorDrive || e instanceof Error ? e.message : String(e);
      console.error(`[logs-drive] ${accion}: ${msg}`);
      return error(e instanceof ErrorDrive ? `Google Drive: ${msg}` : msg, 502);
    }
  };
}
