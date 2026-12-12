import { describe, expect, it } from "vitest";
import { ejecutarConversacion, type EstadoUso, type Traza } from "../bucle.ts";
import { prepararLlamada } from "../herramientas.ts";
import {
  apuntarConsulta, consultaRepetida, esPreguntaDePrecio, nuevoConsultado, pareceNegativa, pideCantidad, productoARescatar,
  productoDePregunta, proveedorNombrado,
} from "../rescate.ts";

// Cuatro fallos repetidos en las conversaciones reales (retrospectiva del 12/12/2026),
// cada uno con la pregunta que lo destapó.

function acumulador(modelo: string) {
  return { modelo, llamadas: 0, sumar() { this.llamadas++; }, marcarError() { /* sin uso */ } };
}
function estado(modelo: string): EstadoUso {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { usosChat: [acumulador(modelo) as any], usoEmbed: acumulador("emb") as any, nuevoAcumuladorChat: (m) => acumulador(m) as any };
}
/** Supabase de mentira: `respuestas[fn]` es el dato (o una función de los argumentos). */
function supabaseFalso(respuestas: Record<string, unknown>) {
  const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
  return {
    rpcs,
    rpc(fn: string, args: Record<string, unknown>) {
      rpcs.push({ fn, args });
      if (fn === "asociar_pregunta_agente" || fn === "meses_compras_incompletos") return Promise.resolve({ data: [], error: null });
      const r = respuestas[fn];
      const data = typeof r === "function" ? (r as (a: Record<string, unknown>) => unknown)(args) : r ?? null;
      return Promise.resolve({ data, error: null });
    },
    from() {
      const q = { select: () => q, in: () => q, limit: () => Promise.resolve({ data: [], error: null }) };
      return q;
    },
  };
}
type MensajeIA = { role: string; content: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] };
function openaiFalso(mensajes: unknown[]) {
  const cuerpos: { messages: MensajeIA[] }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    if (String(url).endsWith("/embeddings")) {
      return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }], usage: { prompt_tokens: 3 } }), { status: 200 });
    }
    cuerpos.push(JSON.parse(String(init.body)));
    const message = mensajes.shift();
    if (!message) throw new Error("llamada de más a OpenAI");
    return new Response(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { f, cuerpos };
}
const compras = (producto: string, proveedor: string | null = null, extra: Record<string, unknown> = {}) =>
  ({ producto, desde: null, hasta: null, tipo: null, orden: null, excluir: null, unidad: null, proveedor, ...extra });
const tools = (...llamadas: [string, unknown][]) => ({
  role: "assistant", content: null,
  tool_calls: llamadas.map(([nombre, args], i) => ({ id: `t${i + 1}`, type: "function", function: { name: nombre, arguments: JSON.stringify(args) } })),
});
const texto = (content: string) => ({ role: "assistant", content });
const resultados = (cuerpo: { messages: MensajeIA[] }) => cuerpo.messages.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content ?? "{}"));
const conversar = (sb: ReturnType<typeof supabaseFalso>, ai: ReturnType<typeof openaiFalso>, mensaje: string, traza?: Traza) =>
  ejecutarConversacion({ supabase: sb, claveOpenAI: "x", mensaje, modelo: "gpt-4.1-mini", uso: estado("gpt-4.1-mini"), fetchImpl: ai.f, hoy: "2026-12-12", traza });

const ALMIREZ = { buscado: "almirez", ultima_factura: { fecha: "2026-10-02", proveedor: "Premier", numero: "1 - 701405", producto: "ALMIREZ 2023", precio_unitario: 14.7 }, total: { lineas: 2 } };

describe("1 · proveedor arrastrado de la pregunta anterior", () => {
  it("«Almirez» buscado solo en «Almirante»: sin compras ahí, se repite en todos los proveedores y se dice", async () => {
    const sb = supabaseFalso({
      compras_producto_agente: (a: Record<string, unknown>) =>
        a.p_proveedor ? { buscado: "almirez", proveedor_pedido: "Almirante", proveedor_no_encontrado: true, sin_datos: true } : ALMIREZ,
    });
    const ai = openaiFalso([tools(["compras_producto", compras("almirez", "Almirante")]), texto("Almirez 2023 a 14,70 €.")]);
    const r = await conversar(sb, ai, "Almirez");
    const llamadas = sb.rpcs.filter((x) => x.fn === "compras_producto_agente").map((x) => x.args.p_proveedor);
    expect(llamadas).toEqual(["Almirante", undefined]);
    const [visto] = resultados(ai.cuerpos[1]);
    expect(visto.ultima_factura.numero).toBe("1 - 701405");
    expect(visto.nota_ruta).toMatch(/NO nombro a «Almirante».*TODOS los proveedores/);
    expect(r.sinDatos).toBe(false);
  });

  it("si la pregunta sí nombra al proveedor, se respeta el «no hay»", async () => {
    const sb = supabaseFalso({ compras_producto_agente: { buscado: "anchoas", sin_datos: true, coincidencia: "exacta" } });
    const ai = openaiFalso([tools(["compras_producto", compras("anchoas", "Nicolás y Valero")]), texto("No hay.")]);
    await conversar(sb, ai, "Anchoas de Nicolás y Valero");
    expect(sb.rpcs.filter((x) => x.fn === "compras_producto_agente")).toHaveLength(1);
  });

  it("proveedorNombrado: por una palabra propia del nombre, sin acentos ni formas societarias", () => {
    expect(proveedorNombrado("Grupo Osborne", "Anchoas")).toBe(false);
    expect(proveedorNombrado("Grupo Osborne", "anchoas de osborne")).toBe(true);
    expect(proveedorNombrado("Almirante", "Almirez")).toBe(false);
    expect(proveedorNombrado("Nicolás y Valero S.L.", "anchoas de nicolas")).toBe(true);
    expect(proveedorNombrado("Embajadores Madrid", "cuánto le compro a embajadores")).toBe(true);
    expect(proveedorNombrado("S.L.", "lo que sea")).toBe(true); // sin nombre que comprobar: no se toca
  });
});

describe("2 · nunca «solo puedo consultar facturas» sin haber buscado", () => {
  const NEGATIVA = "Solo puedo consultar facturas, albaranes, proveedores, productos y gastos del restaurante.";

  it("«Pago de cursus precio»: se busca el producto y el modelo redacta con lo encontrado", async () => {
    const sb = supabaseFalso({ compras_producto_agente: { buscado: "pago de cursus", ultima_factura: { proveedor: "Vinos", precio_unitario: 9.8 }, total: { lineas: 3 } } });
    const ai = openaiFalso([texto(NEGATIVA), texto("Pago de Cirsus: 9,80 € la botella.")]);
    const traza: Traza = { llamadas: [], herramientas: [] };
    const r = await conversar(sb, ai, "Pago de cursus precio", traza);
    expect(r.respuesta).toBe("Pago de Cirsus: 9,80 € la botella.");
    expect(sb.rpcs.find((x) => x.fn === "compras_producto_agente")?.args.p_texto).toBe("pago de cursus");
    // La negativa no queda en la conversación: en su sitio va la consulta con su resultado.
    const segunda = ai.cuerpos[1].messages;
    expect(segunda.some((m) => m.content === NEGATIVA)).toBe(false);
    expect(segunda.at(-2)?.tool_calls?.[0].function.name).toBe("compras_producto");
    expect(segunda.at(-1)).toMatchObject({ role: "tool", tool_call_id: "rescate_1" });
    expect(traza.herramientas.map((h) => [h.nombre, h.resultado])).toEqual([["compras_producto", "completada"]]);
  });

  it("pregunta de precio sin compras: se contesta con el «no lo encuentro» y sus parecidos, no con la negativa", async () => {
    const sb = supabaseFalso({ compras_producto_agente: { buscado: "ramirez de gamuza", sin_datos: true, coincidencia: "aproximada", sugerencias: ["RAMIREZ DE GANUZA"] } });
    const ai = openaiFalso([texto(NEGATIVA), texto("No lo encuentro con ese nombre. ¿Ramírez de Ganuza?")]);
    const r = await conversar(sb, ai, "Precio de Ramírez de gamuza");
    expect(r.respuesta).toMatch(/Ganuza/);
    expect(resultados(ai.cuerpos[1])[0].sugerencias).toEqual(["RAMIREZ DE GANUZA"]);
  });

  it("algo que de verdad no es de facturas y no se compra: se queda la negativa (una sola búsqueda)", async () => {
    const sb = supabaseFalso({ compras_producto_agente: { buscado: "tiempo en alicante", sin_datos: true, coincidencia: "exacta" } });
    const ai = openaiFalso([texto(NEGATIVA)]);
    const r = await conversar(sb, ai, "Qué tiempo hace en Alicante");
    expect(r.respuesta).toBe(NEGATIVA);
    expect(sb.rpcs.filter((x) => x.fn === "compras_producto_agente")).toHaveLength(1);
  });

  it("una respuesta normal sin herramientas (saludo, aclaración) no dispara nada", async () => {
    const sb = supabaseFalso({});
    const ai = openaiFalso([texto("¿De qué mes quieres el gasto?")]);
    await conversar(sb, ai, "Dime el gasto");
    expect(sb.rpcs.some((x) => x.fn === "compras_producto_agente")).toBe(false);
  });

  it("productoDePregunta y pareceNegativa", () => {
    expect(productoDePregunta("Pago de cursus precio")).toBe("pago de cursus");
    expect(productoDePregunta("¿A cuánto compro el Laurent Perrier?")).toBe("laurent perrier");
    expect(productoDePregunta("Precio de Ramírez de gamuza")).toBe("ramirez de gamuza");
    expect(productoDePregunta("hola")).toBeNull();
    expect(productoDePregunta("precio")).toBeNull();
    expect(productoDePregunta("cuéntame un chiste muy largo sobre camareros y cocineros de Crevillent")).toBeNull();
    expect(pareceNegativa("Solo puedo consultar facturas, albaranes, proveedores, productos y gastos del restaurante.")).toBe(true);
    expect(pareceNegativa("No puedo ayudarte con eso.")).toBe(true);
    expect(pareceNegativa("**La botella te sale a 12,40 €.** Solo puedo darte la última factura.")).toBe(false);
    expect(pareceNegativa("")).toBe(false);
    expect(productoARescatar("Valdelana", "No encuentro un proveedor con ese nombre.")).toBeNull();
  });
});

describe("3 · el precio de un producto va por la consulta de precios, no por la de litros", () => {
  it("«PRECIO VINO CARRAOVEJAS» pedido a volumen_comprado se contesta con compras_producto", () => {
    const ll = prepararLlamada("volumen_comprado", { categoria: "vino", producto: "Carraovejas", desde: null, hasta: null, unidad: null, orden: null, denominacion: null }, "PRECIO VINO CARRAOVEJAS");
    expect(ll).toMatchObject({ tipo: "rpc", rpc: "compras_producto_agente", params: { p_texto: "Carraovejas" } });
    expect(ll.tipo === "rpc" && ll.nota).toMatch(/Pregunta de PRECIO de «Carraovejas»/);
  });

  it("si piden litros, kilos, botellas o el precio del litro, sigue en volumen_comprado; una familia también", () => {
    const vol = (producto: string | null, pregunta: string, extra: Record<string, unknown> = {}) =>
      prepararLlamada("volumen_comprado", { categoria: "vino", producto, desde: null, hasta: null, unidad: null, orden: null, denominacion: null, ...extra }, pregunta);
    expect(vol("Carraovejas", "cuántas botellas de Carraovejas compro")).toMatchObject({ rpc: "volumen_comprado_agente" });
    expect(vol("Carraovejas", "precio del litro de Carraovejas")).toMatchObject({ rpc: "volumen_comprado_agente" });
    expect(vol("Carraovejas", "litros de Carraovejas y su precio")).toMatchObject({ rpc: "volumen_comprado_agente" });
    expect(vol(null, "precio del vino")).toMatchObject({ rpc: "volumen_comprado_agente" });
    expect(vol("cerveza", "precio de la cerveza", { categoria: null })).toMatchObject({ rpc: "volumen_comprado_agente" });
    expect(vol("Carraovejas", "precio Carraovejas", { orden: "envases" })).toMatchObject({ rpc: "volumen_comprado_agente" });
    // Sin la pregunta (llamadas internas y pruebas antiguas) no cambia nada.
    expect(prepararLlamada("volumen_comprado", { categoria: "vino", producto: "Carraovejas" })).toMatchObject({ rpc: "volumen_comprado_agente" });
  });

  it("esPreguntaDePrecio y pideCantidad", () => {
    for (const p of ["PRECIO VINO CARRAOVEJAS", "a cuánto compro el pulpo", "¿Cuánto cuesta la gamba roja?", "cuánto me sale el aceite", "coste del lomo"]) {
      expect(esPreguntaDePrecio(p), p).toBe(true);
    }
    for (const p of ["Quinta sardonia", "cuánto he gastado en vino", "litros de cerveza en 2026"]) expect(esPreguntaDePrecio(p), p).toBe(false);
    expect(pideCantidad("cuántos kilos de pulpo en 2026")).toBe(true);
    expect(pideCantidad("precio pluma bellota")).toBe(false);
  });
});

describe("4 · lo ya consultado en la misma respuesta no se repite", () => {
  const PLUMA = { buscado: "pluma ibérica", por_proveedor: [{ proveedor: "Cielo de Boca", ultimo_precio: 19.95 }, { proveedor: "Makro", ultimo_precio: 26.45 }], total: { lineas: 40 } };

  it("«¿Qué proveedor me vende pluma ibérica más barato?»: una consulta; las de cada proveedor y la repetida no van a la base de datos", async () => {
    const sb = supabaseFalso({ compras_producto_agente: PLUMA });
    const ai = openaiFalso([
      tools(["compras_producto", compras("pluma ibérica", null, { orden: "precio" })]),
      tools(
        ["compras_producto", compras("pluma ibérica", "Cielo de Boca", { orden: "precio" })],
        ["compras_producto", compras("Pluma Iberica", "Makro", { orden: "precio" })],
        ["compras_producto", compras("pluma ibérica", null, { orden: "precio" })],
      ),
      texto("El más barato es Cielo de Boca: 19,95 €/kg."),
    ]);
    const r = await conversar(sb, ai, "¿Qué proveedor me vende pluma ibérica más barato?");
    expect(sb.rpcs.filter((x) => x.fn === "compras_producto_agente")).toHaveLength(1);
    const segunda = resultados(ai.cuerpos[2]).slice(1);
    expect(segunda.map((x) => x.ya_consultado)).toEqual([true, true, true]);
    expect(segunda[0].nota).toMatch(/TODOS sus proveedores/);
    expect(segunda[2].nota).toMatch(/misma consulta/);
    expect(r.sinDatos).toBe(false);
  });

  it("si la pregunta nombra al proveedor, su consulta sí se hace", async () => {
    const sb = supabaseFalso({ compras_producto_agente: PLUMA });
    const ai = openaiFalso([
      tools(["compras_producto", compras("pluma ibérica")]),
      tools(["compras_producto", compras("pluma ibérica", "Makro")]),
      texto("ok"),
    ]);
    await conversar(sb, ai, "¿A cuánto me vende Makro la pluma ibérica?");
    expect(sb.rpcs.filter((x) => x.fn === "compras_producto_agente")).toHaveLength(2);
  });

  it("un «no hay» o un fallo no se apuntan: se pueden reintentar", () => {
    const c = nuevoConsultado();
    expect(consultaRepetida("compras_producto", compras("x"), "x", c)).toBeNull();
    apuntarConsulta("compras_producto", compras("Pluma Ibérica"), c);
    expect(consultaRepetida("compras_producto", compras("pluma iberica"), "pluma", c)?.ya_consultado).toBe(true);
    expect(consultaRepetida("compras_producto", compras("pluma iberica", "Makro"), "pluma más barata", c)?.nota).toMatch(/TODOS/);
    expect(consultaRepetida("compras_producto", compras("pluma iberica", "Makro"), "pluma de makro", c)).toBeNull();
    expect(consultaRepetida("historial_precios", { producto: "pluma iberica" }, "pluma", c)).toBeNull();
  });
});
