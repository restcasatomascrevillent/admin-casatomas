// logs-drive: autenticación, carpetas año › mes › semana, exportar por lotes (y que repetir no duplica),
// listar y leer solo lo que está dentro de LOGS.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearManejador, fechaDeLinea, lineasDeDescripcion, lunesValido, LOTE, POR_PAGINA, tramoDeFechas, tramosSemana, ventanaDia, type ConfigLogsDrive } from "../manejador.ts";

// ─── Drive simulado: carpetas y ficheros en memoria ─────────────────────────
interface Nodo { id: string; name: string; parent: string; carpeta: boolean; contenido?: string; trashed?: boolean; description?: string }
let nodos: Nodo[];
let siguiente: number;
const nuevoId = () => `id_${String(++siguiente).padStart(8, "0")}`;
const meta = (n: Nodo) => ({ id: n.id, name: n.name, mimeType: n.carpeta ? "application/vnd.google-apps.folder" : "text/plain", parents: [n.parent], trashed: !!n.trashed, description: n.description, modifiedTime: n.carpeta ? undefined : "2026-12-14T23:05:40.000Z", size: n.contenido !== undefined ? String(new TextEncoder().encode(n.contenido).byteLength) : undefined });

const drive = {
  configurado: true,
  buscarCarpeta: vi.fn(async (nombre: string, padre: string) => nodos.find((n) => n.carpeta && n.name === nombre && n.parent === padre)?.id ?? null),
  asegurarCarpeta: vi.fn(async (nombre: string, padre: string) => {
    const ya = nodos.find((n) => n.carpeta && n.name === nombre && n.parent === padre);
    if (ya) return ya.id;
    const n = { id: nuevoId(), name: nombre, parent: padre, carpeta: true };
    nodos.push(n);
    return n.id;
  }),
  asegurarRuta: vi.fn(async (raiz: string, tramos: readonly string[]) => {
    let actual = raiz;
    for (const t of tramos) actual = await drive.asegurarCarpeta(t, actual);
    return actual;
  }),
  listarHijos: vi.fn(async (padres: readonly string[], tipo: string) =>
    nodos.filter((n) => padres.includes(n.parent) && !n.trashed && (tipo === "carpetas" ? n.carpeta : !n.carpeta)).map(meta)),
  buscarEnCarpeta: vi.fn(async (carpeta: string, texto: string) => nodos.filter((n) => n.parent === carpeta && n.name.includes(texto)).map(meta)),
  subirReanudable: vi.fn(async (o: { carpeta?: string; reemplazarId?: string; nombre: string; datos: Blob; descripcion?: string }) => {
    const contenido = await o.datos.text();
    if (o.reemplazarId) {
      const n = nodos.find((x) => x.id === o.reemplazarId)!;
      n.contenido = contenido;
      n.description = o.descripcion;
      return meta(n);
    }
    const n = { id: nuevoId(), name: o.nombre, parent: o.carpeta!, carpeta: false, contenido, description: o.descripcion };
    nodos.push(n);
    return meta(n);
  }),
  metadatos: vi.fn(async (id: string) => {
    const n = nodos.find((x) => x.id === id);
    return n ? meta(n) : null;
  }),
  descargar: vi.fn(async (id: string) => ({ bytes: new TextEncoder().encode(nodos.find((x) => x.id === id)!.contenido ?? ""), tipo: "text/plain" })),
};

// ─── Base de datos simulada: N filas por fuente ─────────────────────────────
let filas: Record<string, number>;
let contarMal = 0;
const rpc = vi.fn(async (nombre: string, a: Record<string, unknown>) => {
  const total = filas[a.p_fuente as string] ?? 0;
  if (nombre === "logs_drive_contar") return total + contarMal;
  const desde = a.p_desde as number;
  const n = Math.max(0, Math.min(a.p_limite as number, total - desde));
  return { filas: n, texto: Array.from({ length: n }, (_, i) => JSON.stringify({ i: desde + i + 1, fuente: a.p_fuente })).join("\n") };
});

const autorizado = async () => ({ ok: true as const, userId: "u1", email: null });
const cfg = (o: Partial<ConfigLogsDrive> = {}): ConfigLogsDrive => ({ autorizar: autorizado, drive, rpc, produccion: true, ...o }) as unknown as ConfigLogsDrive;
const peticion = (cuerpo: unknown) =>
  new Request("http://localhost/logs-drive", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
const llamar = async (cuerpo: unknown, c = cfg()) => {
  const r = await crearManejador(c)(peticion(cuerpo));
  return { status: r.status, body: await r.json() };
};
const ruta = (id: string): string[] => {
  const out: string[] = [];
  let n = nodos.find((x) => x.id === id);
  while (n) {
    out.unshift(n.name);
    const padre = n.parent;
    n = nodos.find((x) => x.id === padre);
  }
  return out;
};

beforeEach(() => {
  nodos = [];
  siguiente = 0;
  filas = { tareas: 12_345, auditoria: 3, web: 0, admin: 1 };
  contarMal = 0;
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("logs-drive · reglas", () => {
  it("solo lunes reales", () => {
    expect(lunesValido("2026-12-07")).toBe("2026-12-07");
    expect(lunesValido("2026-12-08")).toBeNull();
    expect(lunesValido("2026-02-30")).toBeNull();
    expect(lunesValido("../x")).toBeNull();
    expect(lunesValido(20261207)).toBeNull();
  });
  it("año › mes › semana, la semana en el mes de su lunes", () => {
    expect(tramosSemana("2026-12-07")).toEqual(["2026", "12 Diciembre", "Semana 2026-12-07"]);
    expect(tramosSemana("2026-11-30")).toEqual(["2026", "11 Noviembre", "Semana 2026-11-30"]);
  });
});

describe("logs-drive · peticiones", () => {
  it("sin autorización no hace nada", async () => {
    const denegado = async () => ({ ok: false as const, status: 403 as const, response: new Response("no", { status: 403 }) });
    const r = await crearManejador(cfg({ autorizar: denegado }))(peticion({ accion: "listar" }));
    expect(r.status).toBe(403);
    expect(drive.listarHijos).not.toHaveBeenCalled();
  });
  it("valida acción, semana y fuente", async () => {
    expect((await llamar({ accion: "borrar" })).status).toBe(400);
    expect((await llamar({ accion: "exportar", semana: "2026-12-08", fuente: "web" })).status).toBe(400);
    expect((await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "toString" })).status).toBe(400);
    expect((await llamar({ accion: "listar" }, cfg({ drive: { ...drive, configurado: false } as never }))).status).toBe(503);
  });
});

describe("logs-drive · exportar", () => {
  it("crea LOGS en la raíz y sube por lotes a año › mes › semana", async () => {
    const { status, body } = await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "tareas" });
    expect(status).toBe(200);
    expect(body.fichero).toMatchObject({ nombre: "tareas-programadas.log", lineas: 12_345, reemplazado: false });
    expect(ruta(body.fichero.id)).toEqual(["LOGS", "2026", "12 Diciembre", "Semana 2026-12-07", "tareas-programadas.log"]);
    expect(nodos.find((n) => n.name === "LOGS")!.parent).toBe("root");
    const lineas = nodos.find((n) => n.id === body.fichero.id)!.contenido!.split("\n");
    expect(lineas.pop()).toBe(""); // acaba en salto de línea
    expect(lineas.length).toBe(12_345);
    expect(lineas.map((l) => JSON.parse(l).i)).toEqual(Array.from({ length: 12_345 }, (_, i) => i + 1));
    expect(rpc.mock.calls.filter(([n]) => n === "logs_drive_lote").length).toBe(Math.ceil(12_345 / LOTE));
  });
  it("repetir la misma semana cambia el contenido, no duplica", async () => {
    const a = await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "auditoria" });
    filas.auditoria = 5;
    const b = await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "auditoria" });
    expect(b.body.fichero).toMatchObject({ id: a.body.fichero.id, reemplazado: true, lineas: 5 });
    expect(nodos.filter((n) => n.name === "auditoria.log")).toHaveLength(1);
    expect(nodos.filter((n) => n.name === "LOGS")).toHaveLength(1);
  });
  it("no cambia una copia por otra con menos registros (la base de datos ya borró los antiguos)", async () => {
    filas.tareas = 300;
    const { body: buena } = await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "tareas" });
    filas.tareas = 20; // pasados 8 días ya solo queda el final de la semana
    const { body } = await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "tareas" });
    expect(body.fichero).toMatchObject({ id: buena.fichero.id, lineas: 300, conservado: true, reemplazado: false });
    expect(nodos.find((n) => n.id === buena.fichero.id)!.contenido!.split("\n").filter(Boolean)).toHaveLength(300);
    expect(drive.subirReanudable).toHaveBeenCalledTimes(1);
  });
  it("una semana vacía deja el fichero vacío", async () => {
    const { body } = await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "web" });
    expect(body.fichero.lineas).toBe(0);
    expect(nodos.find((n) => n.id === body.fichero.id)!.contenido).toBe("");
  });
  it("si no cuadra con count(*) no sube nada", async () => {
    contarMal = 1;
    const { status, body } = await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "admin" });
    expect(status).toBe(500);
    expect(body.error).toMatch(/no se sube/);
    expect(drive.subirReanudable).not.toHaveBeenCalled();
  });
  it("en la demo la carpeta es «LOGS (demo)»; con LOGS_DRIVE_CARPETA_ID, esa", async () => {
    const demo = await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "admin" }, cfg({ produccion: false }));
    expect(ruta(demo.body.fichero.id)[0]).toBe("LOGS (demo)");
    nodos.push({ id: "propia_123456", name: "Mis logs", parent: "root", carpeta: true });
    const propia = await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "admin" }, cfg({ carpetaLogs: "propia_123456" }));
    expect(ruta(propia.body.fichero.id)).toEqual(["Mis logs", "2026", "12 Diciembre", "Semana 2026-12-07", "admin.log"]);
  });
});

describe("logs-drive · listar y leer", () => {
  it("sin carpeta LOGS, lista vacía y no la crea", async () => {
    const { body } = await llamar({ accion: "listar" });
    expect(body).toEqual({ ok: true, carpeta_url: null, anios: [] });
    expect(nodos).toHaveLength(0);
  });
  it("árbol año › mes › semana, lo más reciente arriba", async () => {
    for (const semana of ["2026-11-30", "2026-12-07", "2026-11-23"]) {
      await llamar({ accion: "exportar", semana, fuente: "auditoria" });
      await llamar({ accion: "exportar", semana, fuente: "admin" });
    }
    const { body } = await llamar({ accion: "listar" });
    expect(body.anios.map((a: { nombre: string }) => a.nombre)).toEqual(["2026"]);
    const meses = body.anios[0].meses;
    expect(meses.map((m: { nombre: string }) => m.nombre)).toEqual(["12 Diciembre", "11 Noviembre"]);
    expect(meses[1].semanas.map((s: { nombre: string }) => s.nombre)).toEqual(["Semana 2026-11-30", "Semana 2026-11-23"]);
    expect(meses[0].semanas[0].ficheros.map((f: { nombre: string }) => f.nombre)).toEqual(["admin.log", "auditoria.log"]);
    expect(meses[0].semanas[0].ficheros[1].url).toMatch(/^https:\/\/drive\.google\.com\/file\/d\//);
    // Cuántos registros tiene cada fichero y cuándo se guardó, para decirlo en la pantalla.
    expect(meses[0].semanas[0].ficheros[1]).toMatchObject({ lineas: 3, guardado: "2026-12-14T23:05:40.000Z" });
  });
  it("lee por páginas y busca sin distinguir mayúsculas", async () => {
    filas.tareas = 450;
    const { body: exp } = await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "tareas" });
    const p0 = (await llamar({ accion: "leer", id: exp.fichero.id })).body;
    expect(p0).toMatchObject({ nombre: "tareas-programadas.log", total_lineas: 450, coincidencias: 450, pagina: 0, paginas: 3 });
    expect(p0.lineas).toHaveLength(POR_PAGINA);
    expect(p0.lineas[0]).toEqual({ n: 1, texto: '{"i":1,"fuente":"tareas"}' });
    const ultima = (await llamar({ accion: "leer", id: exp.fichero.id, pagina: 99 })).body;
    expect(ultima.pagina).toBe(2);
    expect(ultima.lineas.at(-1).n).toBe(450);
    const busca = (await llamar({ accion: "leer", id: exp.fichero.id, buscar: '"I":44' })).body;
    expect(busca.lineas.map((l: { n: number }) => l.n)).toEqual([44, 440, 441, 442, 443, 444, 445, 446, 447, 448, 449]);
    expect(busca.total_lineas).toBe(450);
  });
  it("no lee ficheros de fuera de LOGS", async () => {
    await llamar({ accion: "exportar", semana: "2026-12-07", fuente: "admin" });
    nodos.push({ id: "facturas_0001", name: "Facturas", parent: "root", carpeta: true });
    nodos.push({ id: "factura_00001", name: "secreto.pdf", parent: "facturas_0001", carpeta: false, contenido: "x" });
    const logs = nodos.find((n) => n.name === "LOGS")!.id;
    nodos.push({ id: "suelto_000001", name: "suelto.log", parent: logs, carpeta: false, contenido: "x" });
    for (const id of ["factura_00001", "suelto_000001", "no_existe_0001"]) {
      const r = await llamar({ accion: "leer", id });
      expect(r.status).toBe(404);
    }
    expect((await llamar({ accion: "leer", id: "../x" })).status).toBe(400);
    expect(drive.descargar).not.toHaveBeenCalled();
  });
});

// ─── Leer un día (21/12/2026: «leer la auditoría de Drive cargando ese día») ─
describe("logs-drive · por día", () => {
  const fila = (id: string, created_at: string) => JSON.stringify({ id, created_at, accion: "actualizar", tabla: "platos", detalles: { antes: { created_at: "2020-01-01T00:00:00+00:00" } } });
  // Semana del 7/12: en invierno Madrid va una hora por delante de UTC.
  const LINEAS = [
    fila("a1", "2026-12-06T23:10:00+00:00"), // lunes 7 a las 00:10 de Madrid
    fila("a2", "2026-12-07T10:00:00.123456+00:00"),
    fila("a3", "2026-12-07T22:59:59+00:00"), // lunes 7 a las 23:59
    fila("b1", "2026-12-07T23:00:00+00:00"), // martes 8 a las 00:00
    fila("b2", "2026-12-08 12:00:00.5+00"), // formato con espacio y «+00»
    fila("c1", "2026-12-09T08:00:00+00:00"),
  ];
  const subir = async (nombre = "auditoria.log", lineas = LINEAS) => {
    const fuente = nombre === "auditoria.log" ? "auditoria" : "admin";
    const { body } = await llamar({ accion: "exportar", semana: "2026-12-07", fuente });
    nodos.find((n) => n.id === body.fichero.id)!.contenido = `${lineas.join("\n")}\n`;
    return body.fichero.id as string;
  };

  it("el día va de 00:00 a 00:00 de Madrid, también con cambio de hora", () => {
    expect(ventanaDia("2026-12-07").map((ms) => new Date(ms).toISOString())).toEqual(["2026-12-06T23:00:00.000Z", "2026-12-07T23:00:00.000Z"]);
    expect(ventanaDia("2026-07-01").map((ms) => new Date(ms).toISOString())).toEqual(["2026-06-30T22:00:00.000Z", "2026-07-01T22:00:00.000Z"]);
    // 25/10/2026: a las 03:00 vuelven a ser las 02:00; el día dura 25 horas.
    const [ini, fin] = ventanaDia("2026-10-25");
    expect(new Date(ini).toISOString()).toBe("2026-10-24T22:00:00.000Z");
    expect((fin - ini) / 3_600_000).toBe(25);
  });
  it("la fecha es la de la fila, no una created_at de dentro de los detalles", () => {
    expect(new Date(fechaDeLinea(LINEAS[1])!).toISOString()).toBe("2026-12-07T10:00:00.123Z");
    expect(new Date(fechaDeLinea(LINEAS[4])!).toISOString()).toBe("2026-12-08T12:00:00.500Z");
    expect(fechaDeLinea('{"ocurrido_en":"2026-12-08T12:00:00+00:00"}')).not.toBeNull();
    expect(fechaDeLinea('{"start_time":"2026-12-08T12:00:00+00:00"}')).not.toBeNull();
    expect(fechaDeLinea("no es json")).toBeNull();
    expect(fechaDeLinea('{"i":1}')).toBeNull();
  });
  it("encuentra el tramo del día aunque haya líneas sin fecha", () => {
    const [ini, fin] = ventanaDia("2026-12-08");
    expect(tramoDeFechas(LINEAS, ini, fin)).toEqual([3, 5]);
    expect(tramoDeFechas(LINEAS, ...ventanaDia("2026-12-11"))).toEqual([6, 6]);
    expect(tramoDeFechas([], ini, fin)).toEqual([0, 0]);
    const conRota = [...LINEAS.slice(0, 3), "línea rota", ...LINEAS.slice(3)];
    expect(tramoDeFechas(conRota, ini, fin)).toEqual([4, 6]);
  });
  it("la descripción del fichero dice cuántas líneas tiene", () => {
    expect(lineasDeDescripcion("Casa Tomás · auditoria.log · semana del 2026-12-07 (lunes a lunes, hora de Madrid) · 6421 líneas")).toBe(6421);
    expect(lineasDeDescripcion(undefined)).toBeNull();
    expect(lineasDeDescripcion("otra cosa")).toBeNull();
  });
  it("auditoría de un día: sus registros, del más reciente al más antiguo", async () => {
    const id = await subir();
    const lunes = (await llamar({ accion: "dia", id, dia: "2026-12-07" })).body;
    expect(lunes).toMatchObject({ ok: true, dia: "2026-12-07", total: 3, truncado: false });
    expect(lunes.entradas.map((e: { id: string }) => e.id)).toEqual(["a3", "a2", "a1"]);
    expect(lunes.entradas[0]).toMatchObject({ accion: "actualizar", tabla: "platos" });
    expect((await llamar({ accion: "dia", id, dia: "2026-12-08" })).body.entradas.map((e: { id: string }) => e.id)).toEqual(["b2", "b1"]);
    expect((await llamar({ accion: "dia", id, dia: "2026-12-10" })).body).toMatchObject({ total: 0, entradas: [] });
  });
  it("por días solo auditoria.log de LOGS, y con una fecha de verdad", async () => {
    const id = await subir();
    expect((await llamar({ accion: "dia", id, dia: "2026-02-30" })).status).toBe(400);
    expect((await llamar({ accion: "dia", id })).status).toBe(400);
    expect((await llamar({ accion: "dia", id: "no_existe_0001", dia: "2026-12-07" })).status).toBe(404);
    const admin = await subir("admin.log");
    expect((await llamar({ accion: "dia", id: admin, dia: "2026-12-07" })).status).toBe(400);
  });
  it("cualquier log se puede leer filtrado por día, conservando el número de línea", async () => {
    const id = await subir("admin.log", LINEAS.map((l) => l.replace('"created_at":"2026', '"ocurrido_en":"2026')));
    const martes = (await llamar({ accion: "leer", id, dia: "2026-12-08" })).body;
    expect(martes).toMatchObject({ total_lineas: 2, coincidencias: 2, paginas: 1 });
    expect(martes.lineas.map((l: { n: number }) => l.n)).toEqual([4, 5]);
    const busca = (await llamar({ accion: "leer", id, dia: "2026-12-07", buscar: "A2" })).body;
    expect(busca).toMatchObject({ total_lineas: 3, coincidencias: 1 });
    expect((await llamar({ accion: "leer", id, dia: "ayer" })).status).toBe(400);
  });
});
