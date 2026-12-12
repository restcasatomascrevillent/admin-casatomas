import { describe, expect, it } from "vitest";
import { ejecutarConversacion, type EstadoUso } from "../bucle.ts";

// El precio de un producto lleva debajo «si se cumple el rappel te saldría a…»
// (rappels por proveedor, migración 20261230100000). Aquí, el recorrido entero.

function acumulador(modelo: string) {
  return { modelo, llamadas: 0, sumar() { this.llamadas++; }, marcarError() { /* sin uso */ } };
}
function estado(modelo: string): EstadoUso {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { usosChat: [acumulador(modelo) as any], usoEmbed: acumulador("emb") as any, nuevoAcumuladorChat: (m) => acumulador(m) as any };
}
/** Supabase de mentira: `respuestas[fn]` es el dato; `errores[fn]`, el error de esa RPC. */
function supabaseFalso(respuestas: Record<string, unknown>, errores: Record<string, unknown> = {}) {
  const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
  return {
    rpcs,
    rpc(fn: string, args: Record<string, unknown>) {
      rpcs.push({ fn, args });
      if (fn === "asociar_pregunta_agente" || fn === "meses_compras_incompletos") return Promise.resolve({ data: [], error: null });
      if (errores[fn]) return Promise.resolve({ data: null, error: errores[fn] });
      return Promise.resolve({ data: respuestas[fn] ?? null, error: null });
    },
    from() {
      const q = { select: () => q, in: () => q, limit: () => Promise.resolve({ data: [], error: null }) };
      return q;
    },
  };
}
function openaiFalso(mensajes: unknown[]) {
  const cuerpos: { messages: { role: string; content: string }[] }[] = [];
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
const tool = (nombre: string, args: unknown) => ({
  role: "assistant", content: null,
  tool_calls: [{ id: "t1", type: "function", function: { name: nombre, arguments: JSON.stringify(args) } }],
});
const resultadoTool = (ai: ReturnType<typeof openaiFalso>) =>
  JSON.parse(ai.cuerpos[1].messages.filter((m) => m.role === "tool").at(-1)!.content);

const COMPRAS = {
  buscado: "heineken",
  ultima_factura: { fecha: "2026-12-01", proveedor: "Catral", numero: "F-1", producto: "HEINEKEN 1/3 LONG NET * 24", unidad: "caja", precio_unitario: 25.57 },
  por_proveedor: [{ proveedor: "Catral", unidad: "caja", ultimo_precio: 25.57 }, { proveedor: "Makro", unidad: "caja", ultimo_precio: 27 }],
  total: { importe: 5000, lineas: 12 },
};
const RAPPELS = {
  hoy: "2026-12-12",
  rappels: [{
    proveedor: "DISTRIBUCIONES DE BEBIDAS CATRAL, S.L.", pedido: ["Catral"], nombre: "Rappel 2026", desde: "2026-01-01", hasta: "2026-12-31",
    medida: "importe", premio: "porcentaje", estado: "en_curso", acumulado: 18500, importe: 18500, aplica: true,
    siguiente: { desde: 20000, valor: 3, falta: 1500, pct: 3, premio_eur: 600 },
  }],
};
const ARGS = { producto: "heineken", desde: null, hasta: null, tipo: null, orden: null, excluir: null, unidad: null, proveedor: null };
const conversar = (sb: ReturnType<typeof supabaseFalso>, ai: ReturnType<typeof openaiFalso>, mensaje: string) =>
  ejecutarConversacion({ supabase: sb, claveOpenAI: "x", mensaje, modelo: "gpt-4.1-mini", uso: estado("gpt-4.1-mini"), fetchImpl: ai.f, hoy: "2026-12-12" });

describe("rappels en el precio de un producto", () => {
  it("compras_producto: pide los rappels de los proveedores del resultado y los pone delante, con las frases hechas", async () => {
    const sb = supabaseFalso({ compras_producto_agente: COMPRAS, rappels_agente: RAPPELS });
    const ai = openaiFalso([tool("compras_producto", ARGS), { role: "assistant", content: "La caja te sale a 25,57 €." }]);
    await conversar(sb, ai, "A cuánto compro la Heineken");
    expect(sb.rpcs.find((x) => x.fn === "rappels_agente")?.args).toEqual({
      p_proveedores: ["Catral", "Makro"], p_producto: "HEINEKEN 1/3 LONG NET * 24", p_hoy: null, p_solo_vigentes: true,
    });
    const visto = resultadoTool(ai);
    expect(Object.keys(visto)[0]).toBe("rappel");
    expect(visto.rappel.como_leer).toMatch(/DEBAJO/);
    expect(visto.rappel.proveedores).toEqual([{
      proveedor: "Catral", precio_factura: 25.57, unidad: "caja",
      lineas: ["Si se cumple el rappel «Rappel 2026» (3 % al llegar a 20.000 € antes del 31/12/2026; llevas 18.500 €, faltan 1.500 €): te saldría a 24,80 € en vez de 25,57 €."],
    }]);
    // El resto del resultado sigue ahí.
    expect(visto.ultima_factura.precio_unitario).toBe(25.57);
  });

  it("un vino de la carta: primero el coste de la carta y después el rappel", async () => {
    const sb = supabaseFalso({
      asociar_termino_agente: { tipo: "producto", categoria: "Vinos", familia: "Bebidas" },
      compras_producto_agente: COMPRAS, rappels_agente: RAPPELS,
      margenes_carta_agente: { vinos: [{ nombre: "Vino", precio_carta: 30, coste_botella: 12 }] },
    });
    const ai = openaiFalso([tool("compras_producto", ARGS), { role: "assistant", content: "ok" }]);
    await conversar(sb, ai, "precio del vino");
    expect(Object.keys(resultadoTool(ai)).slice(0, 2)).toEqual(["vino_carta", "rappel"]);
  });

  it("sin rappels, o con la base de datos sin migrar: se contesta igual, sin el bloque", async () => {
    for (const sb of [
      supabaseFalso({ compras_producto_agente: COMPRAS, rappels_agente: { hoy: "2026-12-12", rappels: [], sin_rappel: true } }),
      supabaseFalso({ compras_producto_agente: COMPRAS }, { rappels_agente: { code: "PGRST202", message: "Could not find the function" } }),
    ]) {
      const ai = openaiFalso([tool("compras_producto", ARGS), { role: "assistant", content: "La caja te sale a 25,57 €." }]);
      const r = await conversar(sb, ai, "A cuánto compro la Heineken");
      expect(resultadoTool(ai)).not.toHaveProperty("rappel");
      expect(r.huboFalloDeHerramienta).toBe(false);
    }
  });

  it("una consulta que no es de precio no mira los rappels", async () => {
    const sb = supabaseFalso({ ficha_proveedor_agente: { proveedor: "Catral", gasto: 100 } });
    const ai = openaiFalso([tool("ficha_proveedor", { proveedor: "catral" }), { role: "assistant", content: "ok" }]);
    await conversar(sb, ai, "ficha de catral");
    expect(sb.rpcs.some((x) => x.fn === "rappels_agente")).toBe(false);
  });

  it("«¿cómo voy con el rappel de Catral?»: la herramienta rappels trae el estado y cómo contarlo", async () => {
    const sb = supabaseFalso({ rappels_agente: RAPPELS });
    const ai = openaiFalso([tool("rappels", { proveedor: "catral" }), { role: "assistant", content: "Llevas 18.500 € de 20.000 €." }]);
    await conversar(sb, ai, "cómo voy con el rappel de catral");
    expect(sb.rpcs.find((x) => x.fn === "rappels_agente")?.args).toEqual({ p_proveedores: ["catral"], p_producto: null, p_hoy: null, p_solo_vigentes: false });
    const visto = resultadoTool(ai);
    expect(visto.nota_respuesta).toMatch(/No calcules nada/);
    expect(visto.rappels[0]).toMatchObject({ nombre: "Rappel 2026", acumulado: 18500, siguiente: { falta: 1500 } });
  });
});
