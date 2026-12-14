// logs-drive: autenticación, carpetas año › mes › semana, exportar por lotes (y que repetir no duplica),
// listar y leer solo lo que está dentro de LOGS.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { crearManejador, lunesValido, LOTE, POR_PAGINA, tramosSemana, type ConfigLogsDrive } from "../manejador.ts";

// ─── Drive simulado: carpetas y ficheros en memoria ─────────────────────────
interface Nodo { id: string; name: string; parent: string; carpeta: boolean; contenido?: string; trashed?: boolean }
let nodos: Nodo[];
let siguiente: number;
const nuevoId = () => `id_${String(++siguiente).padStart(8, "0")}`;
const meta = (n: Nodo) => ({ id: n.id, name: n.name, mimeType: n.carpeta ? "application/vnd.google-apps.folder" : "text/plain", parents: [n.parent], trashed: !!n.trashed, size: n.contenido !== undefined ? String(new TextEncoder().encode(n.contenido).byteLength) : undefined });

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
  subirReanudable: vi.fn(async (o: { carpeta?: string; reemplazarId?: string; nombre: string; datos: Blob }) => {
    const contenido = await o.datos.text();
    if (o.reemplazarId) {
      const n = nodos.find((x) => x.id === o.reemplazarId)!;
      n.contenido = contenido;
      return meta(n);
    }
    const n = { id: nuevoId(), name: o.nombre, parent: o.carpeta!, carpeta: false, contenido };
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
