// Capturas de Super Admin › Auditoría › «Logs en Drive» (21/12/2026) con el Supabase falso de esta carpeta: nada sale
// a Supabase, a Google Drive ni a Internet. Datos sintéticos: dos semanas guardadas (una completa y otra a la que le
// falta un fichero), la auditoría de un día y unas líneas de cada log.
//
//   VITE_SUPABASE_URL=https://e2e-falso.supabase.co VITE_SUPABASE_ANON_KEY=anon-falsa npx vite build
//   npx vite preview --port 4173 --strictPort --host 127.0.0.1 &
//   node tests/e2e-movil/logs-drive.capturas.mjs [carpeta-de-capturas]
//
// Saca móvil (390×844) y escritorio (1440×900) de: las subpestañas de Auditoría, la pantalla de Logs en Drive, la
// auditoría de un día leída de Drive y un log abierto con «solo fallos». Sale con código 1 si algo se desborda en
// horizontal o la página da un error. No entra en `npm test`.
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { instalarSupabaseFalso } from "./supabase-falso.mjs";
import { tablas, rpcSinteticas, funcionesSinteticas } from "./datos-sinteticos.mjs";

const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4173";
const URL_SUPABASE = process.env.E2E_SUPABASE_URL ?? "https://e2e-falso.supabase.co";
const SALIDA = process.argv[2] ?? "capturas-logs-drive";
// Lunes 21/12/2026 a las 09:00 de Madrid: la última semana terminada es la del 14.
const AHORA = "2026-12-21T09:00:00+01:00";

const fichero = (id, nombre, bytes, lineas, guardado) => ({ id, nombre, bytes, lineas, guardado, url: `https://drive.sim.test/file/${id}` });
const semana = (lunes, guardado, ficheros) => ({ nombre: `Semana ${lunes}`, id: `sem_${lunes}`, url: `https://drive.sim.test/folders/sem_${lunes}`, ficheros: ficheros.map(([n, b, l]) => fichero(`${n.split(".")[0]}_${lunes}`, n, b, l, guardado)) });
const ARBOL = {
  ok: true,
  carpeta_url: "https://drive.sim.test/folders/LOGS",
  anios: [{ nombre: "2026", id: "anio_2026", meses: [{ nombre: "12 Diciembre", id: "mes_12", semanas: [
    semana("2026-12-14", "2026-12-20T23:05:41Z", [["admin.log", 7_200, 9], ["auditoria.log", 4_720_000, 6421], ["tareas-programadas.log", 20_030_000, 46328], ["web.log", 26_400_000, 24752]]),
    semana("2026-12-07", "2026-12-13T23:05:38Z", [["admin.log", 11_000, 13], ["auditoria.log", 4_610_000, 6012], ["web.log", 21_300_000, 21980]]),
  ] }] }],
};

const persona = (id, hora, quien, extra) => ({ id, created_at: `2026-12-16T${hora}+00:00`, actor_user_id: `u-${quien}`, actor_email: `${quien.toLowerCase()}@sim.casatomas.test`, actor_label: quien, actor_origin: "usuario", user_agent: "Mozilla/5.0 (Macintosh)", device_id: "dev-1", registro_id: id, ...extra });
const DIA = [
  persona("a6", "19:42:10", "Antxon", { accion: "actualizar", tabla: "Platos", detalles: { antes: { nombre: "Ostra con caviar", precio_eur: 9 }, despues: { nombre: "Ostra con caviar", precio_eur: 9.5 } } }),
  persona("a5", "17:05:33", "Marta", { accion: "crear", tabla: "reservas", detalles: { despues: { nombre: "Familia Ejemplo", fecha: "2026-12-24", hora: "14:00:00", personas: 8, estado: "confirmada" } } }),
  persona("a4", "12:20:00", "Marta", { accion: "actualizar", tabla: "reservas", detalles: { antes: { nombre: "Cliente Ejemplo", personas: 4 }, despues: { nombre: "Cliente Ejemplo", personas: 6 } } }),
  persona("a3", "10:02:11", "Antxon", { accion: "eliminar", tabla: "novedades", detalles: { antes: { titulo: "Jornadas de la trufa", activado: false } } }),
  persona("a2", "09:15:40", "Marta", { accion: "login", tabla: null, detalles: null }),
  persona("a1", "08:58:02", "Antxon", { accion: "login", tabla: null, detalles: null }),
  ...Array.from({ length: 14 }, (_, i) => ({ id: `s${i}`, created_at: `2026-12-16T0${i % 8}:00:06+00:00`, actor_user_id: null, actor_email: null, actor_label: "Tarea automática", actor_origin: "base_de_datos", accion: "actualizar", tabla: "reservas", registro_id: `r${i}`, detalles: { antes: { estado: "confirmada" }, despues: { estado: "finalizada" } }, user_agent: null })),
];
const tarea = (hora, jobname, ok, ms, msg = "1 row") => JSON.stringify({ jobname, jobid: 31, runid: 1, status: ok ? "succeeded" : "failed", return_message: msg, start_time: `2026-12-16T${hora}.000+00:00`, end_time: `2026-12-16T${hora}.${String(ms).padStart(3, "0")}+00:00` });
const TAREAS = [
  tarea("08:00:00", "avisos-telegram-resumen", true, 42), tarea("08:00:00", "facturas-alertas-recalculo", true, 310), tarea("08:01:00", "reanudar-trabajos-ocr", true, 18),
  tarea("08:05:00", "instagram-programador", true, 95), tarea("08:05:00", "avisos-telegram-vigilante", false, 800, "ERROR:  canceling statement due to statement timeout"),
  tarea("08:10:00", "reservas-web-keep-warm", true, 12), tarea("08:15:00", "clasificar-productos", true, 140), tarea("08:20:00", "vinos-precio-compra", true, 51),
];
const paginaDe = (lineas, cuerpo) => {
  const numeradas = lineas.map((texto, i) => ({ n: i + 1, texto }));
  const filtradas = cuerpo.buscar ? numeradas.filter((l) => l.texto.toLowerCase().includes(String(cuerpo.buscar).toLowerCase())) : numeradas;
  return { ok: true, nombre: "tareas-programadas.log", url: "https://drive.sim.test/file/x", total_lineas: cuerpo.dia ? lineas.length : 46328, coincidencias: filtradas.length, pagina: 0, paginas: 1, lineas: filtradas };
};
const logsDrive = (req) => {
  const cuerpo = JSON.parse(req.postData() || "{}");
  if (cuerpo.accion === "listar") return ARBOL;
  if (cuerpo.accion === "dia") return { ok: true, dia: cuerpo.dia, total: cuerpo.dia === "2026-12-16" ? DIA.length : 0, truncado: false, entradas: cuerpo.dia === "2026-12-16" ? DIA : [] };
  if (cuerpo.accion === "leer") return paginaDe(TAREAS, cuerpo);
  return { ok: true };
};

const VISTAS = [
  { nombre: "movil", viewport: { width: 390, height: 844 }, movil: true },
  { nombre: "escritorio", viewport: { width: 1440, height: 900 } },
];
const irALogs = async (page) => { await page.getByRole("tab", { name: "Logs en Drive" }).click(); await page.getByText("Semanas guardadas").waitFor({ timeout: 15_000 }); };
// En el móvil solo está desplegada la última semana: la pantalla tiene que caber en poco más de dos pantallas.
const ALTO_MAXIMO_MOVIL = 2.2;
const PANTALLAS = [
  { id: "1-subpestanas-registro", ir: async () => {} },
  { id: "2-logs-en-drive", entera: true, ir: irALogs },
  { id: "3-auditoria-de-un-dia", ir: async (page) => { await irALogs(page); await page.getByRole("button", { name: "Ver la auditoría del miércoles, 16 de diciembre de 2026" }).click(); await page.getByText(/acciones de 2 personas/).waitFor({ timeout: 15_000 }); } },
  { id: "4-tareas-solo-fallos", ir: async (page) => { await irALogs(page); await page.getByRole("button", { name: "Abrir Tareas automáticas" }).first().click(); await page.getByText("avisos-telegram-resumen").waitFor({ timeout: 15_000 }); await page.getByRole("dialog").getByRole("button", { name: "mié 16", exact: true }).click(); await page.getByRole("button", { name: "Solo las que fallaron" }).click(); await page.getByText(/Falló/).waitFor({ timeout: 15_000 }); } },
];

await mkdir(SALIDA, { recursive: true });
const navegador = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
let fallos = 0;
for (const v of VISTAS) {
  for (const p of PANTALLAS) {
    const context = await navegador.newContext({ viewport: v.viewport, deviceScaleFactor: 2, isMobile: !!v.movil, hasTouch: !!v.movil, locale: "es-ES", timezoneId: "Europe/Madrid" });
    await context.addInitScript((fija) => {
      const DateReal = Date;
      const t = new DateReal(fija).valueOf();
      // eslint-disable-next-line no-global-assign
      Date = class extends DateReal { constructor(...a) { super(...(a.length ? a : [t])); } static now() { return t; } };
    }, AHORA);
    await instalarSupabaseFalso(context, { urlSupabase: URL_SUPABASE, tablas: tablas(), rpc: rpcSinteticas, funciones: { ...funcionesSinteticas, "logs-drive": logsDrive } });
    const page = await context.newPage();
    const errores = [];
    page.on("pageerror", (e) => errores.push(e.message));
    await page.goto(`${BASE}/super-admin/auditoria`);
    await page.getByRole("tab", { name: "Registro" }).waitFor({ timeout: 20_000 });
    try { await p.ir(page); } catch (e) { fallos++; console.log(`${v.nombre}/${p.id}: no se pudo llegar a la pantalla (${e.message.split("\n")[0]})`); }
    await page.waitForTimeout(700);
    const nombre = path.join(SALIDA, `${p.id}-${v.nombre}`);
    await page.screenshot({ path: `${nombre}.png` });
    const [ancho, visible] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    if (ancho > visible) { fallos++; console.log(`${v.nombre}/${p.id}: la página se desborda en horizontal (${ancho} px de ${visible})`); }
    if (p.entera && v.movil) {
      const alto = await page.evaluate(() => { const c = document.querySelector(".overflow-y-auto"); return (c ? c.scrollHeight : 0) + (c ? c.getBoundingClientRect().top : 0); });
      if (alto > v.viewport.height * ALTO_MAXIMO_MOVIL) { fallos++; console.log(`${v.nombre}/${p.id}: la pantalla mide ${Math.round(alto)} px, más de ${ALTO_MAXIMO_MOVIL} pantallas`); }
      else console.log(`${v.nombre}/${p.id}: ${Math.round(alto)} px de alto (${(alto / v.viewport.height).toFixed(1)} pantallas)`);
    }
    if (p.entera) {
      // Página entera: se quita el alto fijo y el scroll propio de cada región.
      await page.evaluate(() => {
        document.querySelectorAll("[style*='height']").forEach((e) => { e.style.height = "auto"; });
        document.querySelectorAll(".overflow-y-auto").forEach((e) => { e.style.overflow = "visible"; e.style.flex = "none"; });
      });
      await page.screenshot({ path: `${nombre}-entera.png`, fullPage: true });
    }
    if (errores.length) { fallos++; console.log(`${v.nombre}/${p.id}: errores de la página: ${errores.join(" | ")}`); }
    await context.close();
  }
}
await navegador.close();
console.log(fallos ? `${fallos} problema(s)` : `Capturas en ${SALIDA}`);
process.exit(fallos ? 1 : 0);
