import { describe, expect, it, vi } from "vitest";
import {
  descuentoValido,
  fechaValida,
  mensajeTarifaGuardada,
  procesarConocimiento,
  textoDeFilas,
  tipoDeDocumento,
  trocearTexto,
} from "../conocimiento";
import { SESION_CONOCIMIENTO } from "../adjuntar";
import { prepararLlamada } from "../herramientas";

const ID_PRES = "11111111-1111-1111-1111-111111111111";
const ID_FUENTE = "22222222-2222-2222-2222-222222222222";
const base = { usuarioId: "u1", clave: "k", modelo: "gpt-4.1-mini", parametros: { max_tokens: 100 } };

/** Supabase de mentira: guarda lo que llega a cada RPC y a chat_presupuestos. */
function supabaseFalso(opts: { compara?: unknown; errorGuardar?: string } = {}) {
  const insertado: Array<Record<string, unknown>> = [];
  const actualizado: Array<Record<string, unknown>> = [];
  const rpc = vi.fn(async (n: string) => {
    if (n === "nombres_compras_agente") return { data: [{ n: "GAMBA ROJA HUELVA", p: 5, c: "Gamba roja" }], error: null };
    if (n.startsWith("conocimiento_guardar")) return opts.errorGuardar ? { data: null, error: { message: opts.errorGuardar } } : { data: ID_FUENTE, error: null };
    if (n === "conocimiento_recomparar_interno") return { data: opts.compara ?? null, error: null };
    return { data: null, error: null };
  });
  const from = vi.fn(() => ({
    delete: () => ({ lt: () => ({ neq: async () => ({}) }) }),
    insert: (fila: Record<string, unknown>) => { insertado.push(fila); return { select: () => ({ single: async () => ({ data: { id: ID_PRES }, error: null }) }) }; },
    update: (fila: Record<string, unknown>) => { actualizado.push(fila); return { eq: async () => ({ error: null }) }; },
  }));
  return { cliente: { rpc, from }, rpc, insertado, actualizado };
}

/** OpenAI de mentira: confirma la pareja de la gamba (hoja) o devuelve el documento leído. */
function openaiFalso(contenido: unknown) {
  return vi.fn(async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify(contenido) } }], usage: { prompt_tokens: 50, completion_tokens: 10 },
  }), { status: 200 })) as unknown as typeof fetch;
}

const argsDe = (sb: ReturnType<typeof supabaseFalso>, nombre: string) =>
  (sb.rpc.mock.calls.find((c) => c[0] === nombre)?.[1] as { p: Record<string, unknown> } | undefined)?.p;

describe("utilidades", () => {
  it("trocea por párrafos, junta los cortos y parte los largos sin pasarse", () => {
    expect(trocearTexto("  \n\n ")).toEqual([]);
    expect(trocearTexto("Uno.\n\nDos.\n\n\n\nTres.", 100)).toEqual(["Uno.\n\nDos.\n\nTres."]);
    const largo = Array.from({ length: 40 }, (_, i) => `Frase número ${i} con algo de texto.`).join(" ");
    const trozos = trocearTexto(largo, 200);
    expect(trozos.length).toBeGreaterThan(5);
    expect(trozos.every((t) => t.length <= 200)).toBe(true);
    expect(trozos.join(" ").replace(/\s+/g, " ")).toBe(largo);
    expect(trocearTexto("x".repeat(450), 200).map((t) => t.length)).toEqual([200, 200, 50]);
  });

  it("fechas, descuentos y tipos de archivo", () => {
    expect(fechaValida("2026-12-17")).toBe("2026-12-17");
    expect(fechaValida("2026-02-30")).toBeNull();
    expect(fechaValida("17/12/2026")).toBeNull();
    expect(descuentoValido(undefined)).toBe(0);
    expect(descuentoValido("7,5")).toBe(7.5);
    expect(descuentoValido(100)).toBeNull();
    expect(descuentoValido(-1)).toBeNull();
    expect(tipoDeDocumento("application/pdf", "x")).toBe("pdf");
    expect(tipoDeDocumento("", "notas.txt")).toBe("texto");
    expect(tipoDeDocumento("", "hoja.xlsx")).toBe("excel");
    expect(tipoDeDocumento("application/msword", "x.docx")).toBeNull();
  });

  it("hoja → texto, fila a fila", () => {
    expect(textoDeFilas([{ hoja: "A", filas: [["Producto", "Precio"], [null, ""], ["Gamba", 42]] }])).toBe("Producto · Precio\nGamba · 42");
    expect(textoDeFilas([{ hoja: "A", filas: [["x"]] }, { hoja: "B", filas: [["y"]] }])).toBe("[A]\nx\n\n[B]\ny");
  });

  it("mensaje tras guardar una tarifa", () => {
    expect(mensajeTarifaGuardada({ titulo: "T", leidas: 120, casadas: 14, resumen: { productos_interesa: 3, ahorro_anual_interesa: 1234.5 } }))
      .toMatch(/Guardada «T»: 120 artículos leídos, 14 que ya compras\. 3 salen más baratos que lo que pagas hoy \(unos 1\.234,50 € al año\)\./);
    expect(mensajeTarifaGuardada({ titulo: "T", leidas: 1, casadas: 0, resumen: { interesa: 0 } })).toMatch(/1 artículo leído.*Ninguno sale más barato/);
    expect(mensajeTarifaGuardada({ titulo: "T", leidas: 5, casadas: 2, resumen: null })).toMatch(/esta noche/);
  });
});

describe("procesarConocimiento", () => {
  it("valida la petición antes de gastar nada", async () => {
    const sb = supabaseFalso();
    const f = openaiFalso({});
    const r = (peticion: Record<string, unknown>) => procesarConocimiento({ ...base, supabase: sb.cliente, fetchImpl: f, peticion });
    expect((await r({ accion: "otra" })).success).toBe(false);
    expect((await r({ accion: "tarifa", descuento_pct: 150 })).respuesta).toMatch(/descuento/);
    expect((await r({ accion: "tarifa", fecha: "ayer" })).respuesta).toMatch(/fecha/);
    expect((await r({ accion: "tarifa" })).respuesta).toMatch(/Falta el archivo/);
    expect((await r({ accion: "nota", texto: "  " })).respuesta).toMatch(/vacía/);
    expect((await r({ accion: "documento", archivo: { nombre: "a.docx", mime: "", base64: "QUJD" } })).respuesta).toMatch(/Word/);
    expect(sb.rpc).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });

  it("nota: se trocea y se guarda sin IA", async () => {
    const sb = supabaseFalso();
    const r = await procesarConocimiento({ ...base, supabase: sb.cliente, peticion: { accion: "nota", texto: "Makro nos hace un 5 % si pasamos de 2.000 € al mes.", proveedor: "Makro" } });
    expect(r).toMatchObject({ success: true, id: ID_FUENTE });
    expect(argsDe(sb, "conocimiento_guardar_documento_agente")).toMatchObject({
      tipo: "nota", proveedor: "Makro", creado_por: "u1", titulo: "Makro nos hace un 5 % si pasamos de 2.000 € al mes.",
      fragmentos: ["Makro nos hace un 5 % si pasamos de 2.000 € al mes."],
    });
  });

  it("tarifa CSV: guarda TODAS las líneas (también las que no se compran), compara y lo resume", async () => {
    const sb = supabaseFalso({ compara: { resumen: { productos_interesa: 1, ahorro_anual_interesa: 300 } } });
    const f = openaiFalso({ parejas: [{ id: 0, opcion: 1, decision: "mismo_formato", motivo: "" }] });
    const csv = btoa("producto;precio\nGamba roja Huelva;42,5\nTornillos;0,10");
    const r = await procesarConocimiento({
      ...base, supabase: sb.cliente, fetchImpl: f,
      peticion: { accion: "tarifa", proveedor: "Mariscos Luga", descuento_pct: "3", vigente_hasta: "2027-03-31", archivo: { nombre: "luga.csv", mime: "text/csv", base64: csv } },
    });
    expect(r.success).toBe(true);
    expect(r.respuesta).toMatch(/Guardada «Tarifa Mariscos Luga»: 2 artículos leídos, 1 que ya compras\. 1 sale más barato .*300,00 €/);
    // El presupuesto va con la sesión de conocimiento (no se purga) y se le pone el proveedor.
    expect(sb.insertado[0]).toMatchObject({ session_id: SESION_CONOCIMIENTO });
    expect(sb.actualizado[0]).toEqual({ proveedor: "Mariscos Luga" });
    const p = argsDe(sb, "conocimiento_guardar_tarifa_agente")!;
    expect(p).toMatchObject({ presupuesto_id: ID_PRES, descuento_pct: 3, vigente_hasta: "2027-03-31", nombre_archivo: "luga.csv", proveedor: "Mariscos Luga" });
    expect(p.lineas).toMatchObject([
      { producto: "Gamba roja Huelva", precio: 42.5, producto_id: 5 },
      { producto: "Tornillos", precio: 0.1, producto_id: null },
    ]);
    expect(sb.rpc).toHaveBeenCalledWith("conocimiento_recomparar_interno", { p_id: ID_FUENTE });
  });

  it("documento PDF: lo transcribe la IA y se guarda troceado con su proveedor y fecha", async () => {
    const sb = supabaseFalso();
    const f = openaiFalso({ titulo: "Condiciones 2027", proveedor: "Pescados Rubén", fecha: "2026-12-01", texto: "Reparto martes y viernes.\n\nPedido mínimo 150 €." });
    const r = await procesarConocimiento({ ...base, supabase: sb.cliente, fetchImpl: f, peticion: { accion: "documento", archivo: { nombre: "c.pdf", mime: "application/pdf", base64: "QUJD" } } });
    expect(r).toMatchObject({ success: true });
    expect(r.respuesta).toMatch(/Guardado «Condiciones 2027»/);
    expect(argsDe(sb, "conocimiento_guardar_documento_agente")).toMatchObject({
      tipo: "documento", titulo: "Condiciones 2027", proveedor: "Pescados Rubén", fecha_documento: "2026-12-01",
      fragmentos: ["Reparto martes y viernes.\n\nPedido mínimo 150 €."],
    });
    const cuerpo = JSON.parse(String(((f as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][1] as { body: string }).body));
    expect(cuerpo.response_format.json_schema.name).toBe("documento_conocimiento");
    expect(JSON.stringify(cuerpo.messages)).toMatch(/"type":"file"/);
  });

  it("si falla al guardar, lanza (el handler lo convierte en un mensaje)", async () => {
    const sb = supabaseFalso({ errorGuardar: "boom" });
    await expect(procesarConocimiento({ ...base, supabase: sb.cliente, peticion: { accion: "nota", texto: "hola" } })).rejects.toThrow(/boom/);
  });
});

describe("herramientas del chat", () => {
  it("traducen a sus RPC con los topes", () => {
    expect(prepararLlamada("comparar_tarifas", { producto: "aceite de oliva" }, undefined, null, null)).toMatchObject({
      tipo: "rpc", rpc: "conocimiento_comparar_producto_agente", params: { p_texto: "aceite de oliva", p_hoy: null },
    });
    expect(() => prepararLlamada("comparar_tarifas", { producto: " " }, undefined, null, null)).toThrow(/producto/);
    expect(prepararLlamada("oportunidades_tarifas", { proveedor: "Makro", n: 500 }, undefined, null, null)).toMatchObject({
      rpc: "conocimiento_oportunidades_agente", params: { p_proveedor: "Makro", p_n: 40 },
    });
    expect(prepararLlamada("oportunidades_tarifas", { proveedor: null, n: null }, undefined, null, null)).toMatchObject({ params: { p_proveedor: null, p_n: 15 } });
    expect(prepararLlamada("buscar_conocimiento", { texto: null }, undefined, null, null)).toMatchObject({
      rpc: "conocimiento_buscar_agente", params: { p_texto: null, p_n: 6 },
    });
  });
});
