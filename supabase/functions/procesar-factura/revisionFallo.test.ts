// Lectura nocturna: revisión con Claude de un documento que ha fallado los 3 reintentos (revisionFallo.ts)
// y alta de trabajos «programados» (trabajos.ts · iniciarTrabajo). Sin red: Claude y Supabase son dobles.
import { describe, expect, it, vi } from "vitest";
import {
  leerRevision,
  MAX_BYTES_MUESTRA,
  mensajeRevision,
  type PaginaFallo,
  paginaDeMuestra,
  revisarTrabajoFallido,
  SISTEMA_REVISION,
} from "./revisionFallo.ts";
import { iniciarTrabajo, lecturaNocturna, validarInicio } from "./trabajos.ts";

const TID = "11111111-2222-4333-8444-555555555555";
const UID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const pagina = (x: Partial<PaginaFallo> = {}): PaginaFallo => ({
  numero: 1, estado: "completada", intentos: 1, error: null, mime: "image/jpeg", bytes: 200_000, storage_path: `pendientes/${UID}/${TID}/p1.jpg`, ...x,
});
const trabajo = (x: Record<string, unknown> = {}) => ({
  id: TID, estado: "revisando", nombre_original: "albaran.pdf", origen: "pdf", num_paginas: 2, fallos_nocturnos: 4,
  ultimo_error: "La extracción no cumple el contrato (primer intento): numero_documento", error: null, ...x,
});

/** Doble de Supabase: tablas con una fila/lista fija y registro de las RPC. */
function supabaseFalso(o: { trabajo?: unknown; paginas?: unknown[]; estadoRpc?: string | null; modo?: unknown; errorModo?: boolean }) {
  const rpcs: { nombre: string; args: Record<string, unknown> }[] = [];
  const inserts: { tabla: string; fila: unknown }[] = [];
  const cadena = (tabla: string): unknown => {
    const fin = () =>
      tabla === "ocr_trabajos" ? { data: o.trabajo ?? null, error: null } : { data: o.paginas ?? [], error: null };
    const c: Record<string, unknown> = {
      select: () => c, eq: () => c, order: () => Promise.resolve(fin()), maybeSingle: () => Promise.resolve(fin()),
      insert: (fila: unknown) => { inserts.push({ tabla, fila }); return Promise.resolve({ error: null }); },
      delete: () => c,
    };
    return c;
  };
  return {
    rpcs, inserts,
    supabase: {
      from: (t: string) => cadena(t),
      rpc: async (nombre: string, args: Record<string, unknown>) => {
        rpcs.push({ nombre, args });
        if (nombre === "ocr_lectura_modo") return o.errorModo ? { data: null, error: { message: "no existe" } } : { data: o.modo ?? "nocturna", error: null };
        if (nombre === "ocr_nocturna_aplicar_revision") return { data: o.estadoRpc ?? "programado", error: null };
        return { data: 1, error: null };
      },
      storage: { from: () => ({ list: async () => ({ data: [{ name: "p1.jpg", metadata: { size: 10 } }], error: null }) }) },
    },
  };
}

describe("leerRevision", () => {
  it("acepta un veredicto bien formado", () => {
    expect(leerRevision({ causa: "base_datos", explicacion: " La base estaba ocupada. ", solucionable: true, accion: "reintentar" }))
      .toEqual({ causa: "base_datos", explicacion: "La base estaba ocupada.", solucionable: true, accion: "reintentar" });
  });
  it("sin arreglo, la acción es «ninguna»; y «ninguna» nunca es solucionable", () => {
    expect(leerRevision({ causa: "fichero", explicacion: "x", solucionable: false, accion: "releer" }).accion).toBe("ninguna");
    expect(leerRevision({ causa: "fichero", explicacion: "x", solucionable: true, accion: "ninguna" }).solucionable).toBe(false);
  });
  it("lo que no entiende no se reintenta", () => {
    expect(leerRevision(null)).toMatchObject({ causa: "desconocida", solucionable: false, accion: "ninguna" });
    expect(leerRevision({ causa: "otra", accion: "borrar", solucionable: "sí" })).toMatchObject({ causa: "desconocida", solucionable: false, accion: "ninguna" });
    expect(leerRevision({}).explicacion.length).toBeGreaterThan(10);
    expect(leerRevision({ explicacion: "a".repeat(2000) }).explicacion).toHaveLength(600);
  });
});

describe("paginaDeMuestra y mensajeRevision", () => {
  it("enseña la primera página sin leer; si todas están leídas, la primera", () => {
    const ps = [pagina(), pagina({ numero: 2, estado: "fallida", error: "Vision 500" }), pagina({ numero: 3, estado: "fallida" })];
    expect(paginaDeMuestra(ps)?.numero).toBe(2);
    expect(paginaDeMuestra([pagina(), pagina({ numero: 2 })])?.numero).toBe(1);
  });
  it("no enseña ficheros demasiado grandes, sin ruta o de un tipo que Claude no lee", () => {
    expect(paginaDeMuestra([pagina({ bytes: MAX_BYTES_MUESTRA + 1 })])).toBeNull();
    expect(paginaDeMuestra([pagina({ storage_path: null })])).toBeNull();
    expect(paginaDeMuestra([pagina({ mime: "image/heic" })])).toBeNull();
    expect(paginaDeMuestra([pagina({ numero: 1, estado: "fallida", bytes: MAX_BYTES_MUESTRA + 1 }), pagina({ numero: 2 })])?.numero).toBe(2);
  });
  it("el mensaje lleva el error del trabajo, el de cada página y si hay muestra", () => {
    const m = mensajeRevision(trabajo() as never, [pagina(), pagina({ numero: 2, estado: "fallida", intentos: 3, error: "Vision 429: rate limit" })], false);
    expect(m).toContain("«albaran.pdf»");
    expect(m).toContain("Intentos fallidos: 4");
    expect(m).toContain("no cumple el contrato");
    expect(m).toContain("- 2: fallida · image/jpeg · 195 KB · 3 intentos · error: Vision 429: rate limit");
    expect(m).toContain("No se ha podido adjuntar ninguna página");
    expect(mensajeRevision(trabajo() as never, [], true)).toContain("Te adjunto la primera página que falló");
  });
});

describe("revisarTrabajoFallido", () => {
  it("pregunta a Claude con la página que falló y guarda el veredicto", async () => {
    const sb = supabaseFalso({ trabajo: trabajo(), paginas: [pagina(), pagina({ numero: 2, estado: "fallida", storage_path: "p2" })] });
    const preguntar = vi.fn(async () => ({ datos: { causa: "lectura", explicacion: "Salió cortada.", solucionable: true, accion: "releer" }, modelo: "claude-sonnet-5-5" }));
    const descargar = vi.fn(async () => "QUJD");
    expect(await revisarTrabajoFallido({ supabase: sb.supabase, preguntar, descargar }, TID)).toBe("programado");
    expect(descargar).toHaveBeenCalledWith("p2");
    expect(preguntar).toHaveBeenCalledWith({ sistema: SISTEMA_REVISION, mensaje: expect.stringContaining("albaran.pdf"), muestra: { mime: "image/jpeg", base64: "QUJD" } });
    expect(sb.rpcs).toEqual([{
      nombre: "ocr_nocturna_aplicar_revision",
      args: { p_trabajo_id: TID, p_revision: { causa: "lectura", explicacion: "Salió cortada.", solucionable: true, accion: "releer", modelo: "claude-sonnet-5-5" } },
    }]);
  });
  it("si el trabajo ya no espera revisión, no llama a Claude", async () => {
    const sb = supabaseFalso({ trabajo: trabajo({ estado: "cancelado" }) });
    const preguntar = vi.fn();
    expect(await revisarTrabajoFallido({ supabase: sb.supabase, preguntar, descargar: vi.fn() }, TID)).toBeNull();
    expect(preguntar).not.toHaveBeenCalled();
    expect(sb.rpcs).toEqual([]);
  });
  it("si la página no se puede descargar, pregunta igual sin muestra", async () => {
    const sb = supabaseFalso({ trabajo: trabajo(), paginas: [pagina({ estado: "fallida" })], estadoRpc: "fallido" });
    const preguntar = vi.fn(async () => ({ datos: { causa: "fichero", explicacion: "No está.", solucionable: false, accion: "ninguna" } }));
    const descargar = vi.fn(async () => { throw new Error("Object not found"); });
    expect(await revisarTrabajoFallido({ supabase: sb.supabase, preguntar, descargar }, TID)).toBe("fallido");
    expect(preguntar.mock.calls[0][0].muestra).toBeNull();
    expect(preguntar.mock.calls[0][0].mensaje).toContain("No se ha podido adjuntar");
  });
  it("si Claude falla, lanza y no guarda nada (la base de datos lo vuelve a pedir)", async () => {
    const sb = supabaseFalso({ trabajo: trabajo(), paginas: [pagina()] });
    const preguntar = vi.fn(async () => { throw new Error("Claude no está disponible"); });
    await expect(revisarTrabajoFallido({ supabase: sb.supabase, preguntar, descargar: async () => "QQ==" }, TID)).rejects.toThrow("Claude no está disponible");
    expect(sb.rpcs).toEqual([]);
  });
});

describe("iniciarTrabajo con lectura nocturna", () => {
  const peticion = () => {
    const v = validarInicio({
      trabajo_id: TID, nombre: "a.jpg", origen: "imagen",
      piezas: [{ numero: 1, path: `pendientes/${UID}/${TID}/p1.jpg`, mime: "image/jpeg", bytes: 10, pieza: "pagina", pagina_doc: 1, franja: null, franjas_pagina: null }],
    }, UID);
    if (!v.ok) throw new Error(v.error);
    return v.peticion;
  };
  it("deja el trabajo «programado» y no despacha nada", async () => {
    const sb = supabaseFalso({ modo: "nocturna" });
    const r = await iniciarTrabajo(sb.supabase, UID, peticion(), "gpt-x");
    expect(r).toMatchObject({ success: true, trabajo_id: TID, estado: "programado", num_paginas: 1 });
    expect(sb.inserts.find((i) => i.tabla === "ocr_trabajos")!.fila).toMatchObject({ id: TID, estado: "programado" });
    expect(sb.rpcs.map((x) => x.nombre)).toEqual(["ocr_lectura_modo"]);
  });
  it("con el interruptor apagado, o sin la migración, se lee al momento como siempre", async () => {
    for (const o of [{ modo: "inmediata" }, { errorModo: true }, { modo: true }]) {
      const sb = supabaseFalso(o);
      const r = await iniciarTrabajo(sb.supabase, UID, peticion(), "gpt-x");
      expect(r).toMatchObject({ success: true, estado: "pagina1" });
      expect(sb.inserts.find((i) => i.tabla === "ocr_trabajos")!.fila).not.toHaveProperty("estado");
      expect(sb.rpcs.map((x) => x.nombre)).toEqual(["ocr_lectura_modo", "ocr_despachar"]);
    }
  });
  it("lecturaNocturna no lanza aunque la llamada reviente", async () => {
    expect(await lecturaNocturna({ rpc: async () => { throw new Error("red"); } })).toBe(false);
  });
});
