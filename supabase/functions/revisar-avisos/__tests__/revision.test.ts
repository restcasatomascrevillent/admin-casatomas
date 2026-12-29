// revisar-avisos: lo que se le cuenta a Claude, cómo se lee su veredicto, de dónde sale el original
// y el recorrido de una tanda (lotes, fallos que vuelven a la cola, cierre, autenticación).
import { describe, expect, it, vi } from "vitest";
import { esquemaParaClaude } from "../../_shared/ia/esquema.ts";
import { crearManejador, type DependenciasTanda, LOTE, revisarTanda, TIEMPO_MAXIMO_MS } from "../manejador.ts";
import { type Caso, cargarOriginal, ESQUEMA_VEREDICTO, leerVeredicto, MAX_BYTES_ORIGINAL, mensajeCaso, SISTEMA } from "../revision.ts";

const caso = (o: Partial<Caso> = {}): Caso => ({
  caso_id: 1,
  factura_id: 520,
  motivos: ["avisos"],
  existe: true,
  cabecera: { tipo: "factura", proveedor: "HERMANOS NAREJOS S.L.", proveedor_id: 7, cif: "B03000001", numero_documento: "5419", fecha: "2026-11-04", subtotal: 270, iva: 27, retencion_irpf: null, total: 297 },
  alertas: [{ codigo: "descuadre_cabecera", mensaje: "Las lineas suman 180 pero el documento declara 270" }],
  lineas: [
    { id: 2201, nombre: "MEJILLONES", cantidad: 20, unidad: "ud", precio_unitario: 4.5, total: 90, iva_pct: 10 },
    { id: 2202, nombre: "MEJILLONES", cantidad: 20, unidad: "ud", precio_unitario: 4.5, total: 90, iva_pct: 10 },
  ],
  avisos: [],
  gemelo: null,
  proveedores_parecidos: [{ id: 9, nombre: "Hermanos Navarro S.L.", cif: "B03000002" }],
  original: { drive_url: "https://drive.google.com/file/d/abcdefghijklmnop/view", archivo_path: null, paginas: [] },
  ...o,
});

describe("lo que se le cuenta a Claude", () => {
  it("lleva la cabecera, los avisos, las líneas con su id y los proveedores parecidos", () => {
    const m = mensajeCaso(caso(), 1);
    expect(m).toContain("Documento 520");
    expect(m).toContain("Base (subtotal): 270 · IVA: 27 · Retención: — · Total: 297");
    expect(m).toContain("[descuadre_cabecera]");
    expect(m).toContain("2201 | MEJILLONES | 20 | ud | 4.5 | — | 90 | 10");
    expect(m).toContain("- 9 · Hermanos Navarro S.L. · B03000002");
    expect(m).toContain("Te adjunto el documento original.");
  });

  it("explica cada motivo y enseña el gemelo y los avisos al dueño", () => {
    const m = mensajeCaso(caso({
      motivos: ["duplicado", "importe"],
      avisos: [{ tipo: "facturas_importe_inusual", titulo: "Narejos: factura de 3.915 €", mensaje: "4 veces su media" }],
      gemelo: { id: 519, tipo: "factura", proveedor: "HERMANOS NAREJOS S.L.", numero_documento: "5419", fecha: "2026-11-04", subtotal: 270, iva: 27, total: 297, verificada: true, lineas: [{ nombre: "MEJILLONES", cantidad: 20, precio_unitario: 4.5, total: 90 }] },
    }), 3);
    expect(m).toContain("subido dos veces");
    expect(m).toContain("mucho mayor de lo normal");
    expect(m).toContain("Gemelo (documento 519, ya revisado)");
    expect(m).toContain("Narejos: factura de 3.915 €: 4 veces su media");
    expect(m).toContain("en 3 piezas");
  });

  it("el esquema es válido para las salidas estructuradas de Claude y el sistema pide prudencia", () => {
    const e = esquemaParaClaude(ESQUEMA_VEREDICTO) as { required: string[]; additionalProperties: boolean };
    expect(e.additionalProperties).toBe(false);
    expect(e.required).toEqual(["veredicto", "confianza", "explicacion", "cabecera", "lineas"]);
    expect(SISTEMA).toContain("Manda siempre el papel");
  });
});

describe("leer el veredicto", () => {
  const c = caso();
  it("una corrección normal pasa limpia", () => {
    const r = leerVeredicto({
      veredicto: "corregir", confianza: 0.93, explicacion: "Faltaba la 3ª línea de mejillones.",
      cabecera: { numero_documento: null, fecha: "2026-11-05", subtotal: null, iva: null, retencion_irpf: null, total: null, proveedor_id: 9 },
      lineas: [
        { accion: "nueva", id: null, nombre: " MEJILLONES ", cantidad: 20, unidad: "ud", precio_unitario: 4.5, total: 90, iva_pct: 10 },
        { accion: "cambiar", id: 2201, nombre: null, cantidad: null, unidad: "kg", precio_unitario: null, total: null, iva_pct: null },
      ],
    }, c);
    expect(r.veredicto).toBe("corregir");
    expect(r.confianza).toBe(0.93);
    expect(r.cabecera).toMatchObject({ fecha: "2026-11-05", proveedor_id: 9, total: null });
    expect(r.lineas).toHaveLength(2);
    expect(r.lineas[0]).toMatchObject({ accion: "nueva", id: null, nombre: "MEJILLONES", total: 90 });
    expect(r.lineas[1]).toMatchObject({ accion: "cambiar", id: 2201, unidad: "kg", nombre: null });
  });

  it("si cita una línea que no es del documento, la corrección se queda sin confianza", () => {
    const r = leerVeredicto({ veredicto: "corregir", confianza: 0.99, explicacion: "x", cabecera: {}, lineas: [{ accion: "borrar", id: 9999 }, { accion: "borrar", id: 2202 }] }, c);
    expect(r.veredicto).toBe("corregir");
    expect(r.confianza).toBe(0);
    expect(r.explicacion).toContain("no se aplica");
  });

  it("descarta lo que no entiende: proveedor fuera de la lista, fecha rara, línea nueva sin importe, id repetido", () => {
    const r = leerVeredicto({ veredicto: "corregir", confianza: 0.9, explicacion: "x", cabecera: { proveedor_id: 12345, fecha: "05/11/2026", total: "297,50" }, lineas: [] }, c);
    expect(r.cabecera).toMatchObject({ proveedor_id: null, fecha: null, total: 297.5 });
    expect(leerVeredicto({ veredicto: "corregir", confianza: 0.9, lineas: [{ accion: "nueva", id: null, nombre: "PORTES", total: null }] }, c).confianza).toBe(0);
    expect(leerVeredicto({ veredicto: "corregir", confianza: 0.9, lineas: [{ accion: "cambiar", id: 2201, total: 1 }, { accion: "borrar", id: 2201 }] }, c).confianza).toBe(0);
  });

  it("«corregir» sin nada que cambiar es «correcto»; un veredicto desconocido no toca nada", () => {
    expect(leerVeredicto({ veredicto: "corregir", confianza: 0.9, explicacion: "Todo bien.", cabecera: {}, lineas: [] }, c).veredicto).toBe("correcto");
    expect(leerVeredicto({ veredicto: "borrar_todo", confianza: 1 }, c)).toMatchObject({ veredicto: "ilegible", confianza: 0, lineas: [] });
    expect(leerVeredicto(null, c)).toMatchObject({ veredicto: "ilegible", confianza: 0 });
  });

  it("sin gemelo no hay «duplicado», y fuera de «corregir» no viajan cambios", () => {
    expect(leerVeredicto({ veredicto: "duplicado", confianza: 0.99, explicacion: "x" }, c)).toMatchObject({ veredicto: "incompleto", confianza: 0 });
    const conGemelo = caso({ gemelo: { id: 519 } });
    const r = leerVeredicto({ veredicto: "duplicado", confianza: 1.4, explicacion: "x", cabecera: { total: 1 }, lineas: [{ accion: "borrar", id: 2201 }] }, conGemelo);
    expect(r).toMatchObject({ veredicto: "duplicado", confianza: 1, lineas: [] });
    expect(r.cabecera.total).toBeNull();
  });
});

describe("el original", () => {
  const bytes = (n: number) => new Uint8Array(n).fill(1);
  const deps = (o: Partial<Parameters<typeof cargarOriginal>[1]> = {}) => ({
    deStorage: vi.fn(async () => ({ bytes: bytes(10), tipo: "image/jpeg" as string | null })),
    deDrive: vi.fn(async () => ({ bytes: bytes(20), tipo: "application/pdf" })),
    base64: (b: Uint8Array) => `b64:${b.length}`,
    ...o,
  });

  it("primero las páginas que se leyeron, por orden", async () => {
    const d = deps();
    const piezas = await cargarOriginal({ drive_url: "https://drive.google.com/file/d/abcdefghijk/view", archivo_path: null, paginas: [
      { numero: 2, path: "p/2", mime: "image/png", bytes: 10 }, { numero: 1, path: "p/1", mime: "image/jpeg", bytes: 10 }] }, d);
    expect(piezas.map((p) => p.mime)).toEqual(["image/jpeg", "image/png"]);
    expect(d.deDrive).not.toHaveBeenCalled();
  });

  it("si las páginas ya no están, Drive; y si no, el fichero del servidor", async () => {
    const d = deps({ deStorage: vi.fn(async (p: string) => { if (p.startsWith("p/")) throw new Error("no existe"); return { bytes: bytes(5), tipo: null }; }) });
    expect(await cargarOriginal({ drive_url: "u", archivo_path: null, paginas: [{ numero: 1, path: "p/1", mime: "image/jpeg", bytes: 1 }] }, d)).toEqual([{ mime: "application/pdf", base64: "b64:20" }]);
    const sinDrive = deps({ deStorage: d.deStorage, deDrive: vi.fn(async () => null) });
    expect(await cargarOriginal({ drive_url: "u", archivo_path: "pendientes/f.JPG", paginas: [] }, sinDrive)).toEqual([{ mime: "image/jpeg", base64: "b64:5" }]);
  });

  it("dice por qué no puede: formato, tamaño o sin original", async () => {
    await expect(cargarOriginal({ drive_url: "u", archivo_path: null, paginas: [] }, deps({ deDrive: vi.fn(async () => ({ bytes: bytes(3), tipo: "image/heic" })) }))).rejects.toThrow(/formato que no se puede revisar \(image\/heic\)/);
    await expect(cargarOriginal({ drive_url: "u", archivo_path: null, paginas: [] }, deps({ deDrive: vi.fn(async () => ({ bytes: bytes(MAX_BYTES_ORIGINAL + 1), tipo: "application/pdf" })) }))).rejects.toThrow(/pesa demasiado/);
    await expect(cargarOriginal({ drive_url: null, archivo_path: null, paginas: [] }, deps())).rejects.toThrow(/no tiene original/);
    await expect(cargarOriginal(null, deps())).rejects.toThrow(/no tiene original/);
  });
});

describe("la tanda", () => {
  const montar = (casos: Caso[], o: Partial<DependenciasTanda> = {}) => {
    const cola = [...casos];
    const deps: DependenciasTanda = {
      autorizado: (r) => r.headers.get("x-ocr-secret") === "secreto",
      lote: vi.fn(async (dia, limite) => ({ dia, pendientes: cola.length, lote: cola.splice(0, limite) })),
      original: { deStorage: vi.fn(), deDrive: vi.fn(async () => ({ bytes: new Uint8Array(4), tipo: "image/jpeg" })), base64: () => "AAAA" },
      preguntar: vi.fn(async () => ({ datos: { veredicto: "correcto", confianza: 0.95, explicacion: "Coincide con el papel." }, modelo: "claude-opus-5-5" })),
      aplicar: vi.fn(async () => "correcto"),
      fallo: vi.fn(async () => undefined),
      cerrar: vi.fn(async () => undefined),
      enSegundoPlano: async (t) => { await t; },
      ...o,
    };
    return deps;
  };

  it("revisa todos los casos de LOTE en LOTE, guarda cada veredicto y cierra", async () => {
    const deps = montar([caso({ caso_id: 1 }), caso({ caso_id: 2 }), caso({ caso_id: 3 })]);
    const r = await revisarTanda("2026-12-30", deps);
    expect(r).toMatchObject({ ok: true, hechos: { correcto: 3 } });
    expect(deps.lote).toHaveBeenCalledWith("2026-12-30", LOTE);
    expect(deps.aplicar).toHaveBeenCalledTimes(3);
    expect(vi.mocked(deps.aplicar).mock.calls[0][1]).toMatchObject({ veredicto: "correcto", confianza: 0.95, modelo: "claude-opus-5-5" });
    const peticion = vi.mocked(deps.preguntar).mock.calls[0][0];
    expect(peticion.piezas).toEqual([{ mime: "image/jpeg", base64: "AAAA" }]);
    expect(peticion.mensaje).toContain("Documento 520");
    expect(deps.cerrar).toHaveBeenCalledWith("2026-12-30", null);
  });

  it("un caso que falla vuelve a la cola con su motivo y no para a los demás", async () => {
    const deps = montar([caso({ caso_id: 1, factura_id: 10 }), caso({ caso_id: 2, factura_id: 11 })], {
      preguntar: vi.fn(async ({ casoId }) => { if (casoId === 1) throw new Error("Claude 529"); return { datos: { veredicto: "correcto", confianza: 1, explicacion: "ok" } }; }),
    });
    const r = await revisarTanda("2026-12-30", deps);
    expect(r.hechos).toEqual({ reintento: 1, correcto: 1 });
    expect(deps.fallo).toHaveBeenCalledWith(1, "Claude 529");
    expect(deps.cerrar).toHaveBeenCalledWith("2026-12-30", "Documento 10: Claude 529");
  });

  it("un documento que ya no existe se cierra sin gastar en Claude", async () => {
    const deps = montar([caso({ existe: false, cabecera: null, original: null })]);
    await revisarTanda("2026-12-30", deps);
    expect(deps.preguntar).not.toHaveBeenCalled();
    expect(deps.aplicar).toHaveBeenCalledTimes(1);
  });

  it("no empieza otro lote cuando se acaba el tiempo", async () => {
    let t = 0;
    const deps = montar([caso({ caso_id: 1 }), caso({ caso_id: 2 }), caso({ caso_id: 3 }), caso({ caso_id: 4 })], { ahora: () => t });
    vi.mocked(deps.aplicar).mockImplementation(async () => { t += TIEMPO_MAXIMO_MS; return "correcto"; });
    await revisarTanda("2026-12-30", deps);
    expect(deps.lote).toHaveBeenCalledTimes(1);
    expect(deps.cerrar).toHaveBeenCalledTimes(1);
  });

  it("solo entra con el secreto de pg_cron y contesta 202 enseguida", async () => {
    const deps = montar([caso()]);
    const manejador = crearManejador(deps);
    const pedir = (cuerpo: unknown, secreto = "secreto", method = "POST") =>
      manejador(new Request("https://x/functions/v1/revisar-avisos", { method, headers: { "x-ocr-secret": secreto }, ...(method === "POST" ? { body: JSON.stringify(cuerpo) } : {}) }));
    expect((await pedir({ accion: "revisar", dia: "2026-12-30" }, "otro")).status).toBe(401);
    expect((await pedir({}, "secreto", "GET")).status).toBe(405);
    expect((await pedir({ accion: "otra" })).status).toBe(400);
    expect((await pedir({ accion: "revisar", dia: "30/12/2026" })).status).toBe(400);
    expect(deps.lote).not.toHaveBeenCalled();
    const ok = await pedir({ accion: "revisar", dia: "2026-12-30" });
    expect(ok.status).toBe(202);
    expect(deps.aplicar).toHaveBeenCalledTimes(1);
  });

  it("si la tanda revienta, el error queda apuntado", async () => {
    const deps = montar([], { lote: vi.fn(async () => { throw new Error("avisos_revision_lote: timeout"); }) });
    const res = await crearManejador(deps)(new Request("https://x", { method: "POST", headers: { "x-ocr-secret": "secreto" }, body: JSON.stringify({ accion: "revisar", dia: "2026-12-30" }) }));
    expect(res.status).toBe(202);
    expect(deps.cerrar).toHaveBeenCalledWith("2026-12-30", "avisos_revision_lote: timeout");
  });
});
