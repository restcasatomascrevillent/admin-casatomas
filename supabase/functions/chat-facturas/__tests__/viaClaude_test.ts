// Tests de Deno de chat-facturas/viaClaude.ts (presupuesto y hoja con Claude).
// Sin red: el SDK real recibe un `fetch` simulado.
//   cd supabase/functions && deno test --node-modules-dir=none --allow-env chat-facturas/__tests__/viaClaude_test.ts

import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { acumuladorClaude } from "../../_shared/ia/cliente.ts";
import { MODELO_HAIKU, MODELO_OPUS, MODELO_SONNET } from "../../_shared/ia/config.ts";
import { crearViaJsonClaude, envConfirmar } from "../viaClaude.ts";
import { esquemaParaClaude } from "../../_shared/ia/esquema.ts";
import { bloqueArchivo, ESQUEMA_PRESUPUESTO, leerPresupuesto } from "../presupuesto.ts";
import { confirmarParejas } from "../hoja.ts";

// deno-lint-ignore no-explicit-any
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const ANTHROPIC = { IA_PROVEEDOR_CHAT_FACTURAS: "anthropic", ANTHROPIC_API_KEY_CHAT: "sk-ant-chat" };

function mensaje(texto: string, modelo = MODELO_OPUS) {
  return {
    id: "msg_prueba",
    type: "message",
    role: "assistant",
    model: modelo,
    content: [{ type: "text", text: texto }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  };
}

function fetchClaude(respuesta: unknown) {
  const peticiones: Array<{ url: string; body: Json; clave: string | null }> = [];
  const f = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
    peticiones.push({ url, body: JSON.parse(String(init?.body ?? "{}")), clave: (init?.headers as Headers | undefined)?.get?.("x-api-key") ?? (init?.headers as Headers | undefined)?.get?.("authorization")?.replace(/^Bearer /, "") ?? null });
    return new Response(JSON.stringify(respuesta), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, peticiones };
}

const sinRegistro = { registrar: () => Promise.resolve(), maxReintentos: 0 };

Deno.test("sin el interruptor no hay via (OpenAI de siempre)", () => {
  const env = (_: string) => undefined;
  assertEquals(crearViaJsonClaude({ acumulador: acumuladorClaude("chat-facturas", "chat", env), env }), undefined);
  const otro = (n: string) => (n === "IA_PROVEEDOR_CHAT_FACTURAS" ? "openai" : undefined);
  assertEquals(crearViaJsonClaude({ acumulador: acumuladorClaude("chat-facturas", "chat", otro), env: otro }), undefined);
});

Deno.test("esquemaParaClaude (cliente común): tipos con null a anyOf y enum sin null en la rama no nula", () => {
  const e = esquemaParaClaude(ESQUEMA_PRESUPUESTO.schema as Json) as Json;
  assertEquals(e.properties.proveedor.anyOf, [{ type: "string" }, { type: "null" }]);
  assertEquals(e.properties.proveedor.description, "Nombre del proveedor que emite el presupuesto");
  const cu = e.properties.lineas.items.properties.contenido_unidad;
  assertEquals(cu.anyOf, [{ type: "string", enum: ["kg", "g", "l", "cl", "ml", "ud"] }, { type: "null" }]);
  assertEquals(cu.enum, undefined);
  assertEquals(e.properties.lineas.items.properties.precio, { type: "number", description: "Precio por la unidad indicada, antes de descuentos" });
  // No muta el original.
  assertEquals((ESQUEMA_PRESUPUESTO.schema.properties.proveedor as Json).type, ["string", "null"]);
});

Deno.test("envConfirmar: Haiku por defecto, secretos _CONFIRMAR si existen; el resto igual", () => {
  const base: Record<string, string> = { ...ANTHROPIC, IA_MODELO_CHAT_FACTURAS: "opus" };
  const env = envConfirmar((n) => base[n]);
  assertEquals(env("IA_MODELO_CHAT_FACTURAS"), MODELO_HAIKU);
  assertEquals(env("IA_ESFUERZO_CHAT_FACTURAS"), undefined);
  assertEquals(env("IA_PROVEEDOR_CHAT_FACTURAS"), "anthropic");
  assertEquals(env("ANTHROPIC_API_KEY_CHAT"), "sk-ant-chat");
  const con = { ...base, IA_MODELO_CHAT_FACTURAS_CONFIRMAR: "sonnet", IA_ESFUERZO_CHAT_FACTURAS_CONFIRMAR: "high" };
  const env2 = envConfirmar((n) => (con as Record<string, string>)[n]);
  assertEquals(env2("IA_MODELO_CHAT_FACTURAS"), "sonnet");
  assertEquals(env2("IA_ESFUERZO_CHAT_FACTURAS"), "high");
  assertEquals(acumuladorClaude("chat-facturas", "chat", env2).modelo, MODELO_SONNET);
});

Deno.test("leerPresupuesto de un PDF con Claude: documento, esquema, clave del chat y uso en el acumulador", async () => {
  const leido = { proveedor: "Disbeya", fecha: "2026-12-01", precios_con_iva: false, lineas: [
    { producto: "Tanqueray Ten 70 cl", formato: null, unidad: "ud", contenido_cantidad: 70, contenido_unidad: "cl", cantidad: null, precio: 21.5, iva_pct: null },
  ] };
  const { f, peticiones } = fetchClaude(mensaje(JSON.stringify(leido)));
  const env = (n: string) => (ANTHROPIC as Record<string, string>)[n];
  const acumulador = acumuladorClaude("chat-facturas", "vision", env);
  const ia = crearViaJsonClaude({ acumulador, env, deps: { ...sinRegistro, fetch: f } });
  assert(ia);
  let openai = 0;
  const r = await leerPresupuesto({
    bloque: bloqueArchivo("JVBERi0xLjQK", "application/pdf", "p.pdf", "pdf"),
    clave: "sk-openai", modelo: "gpt-5.4", parametros: {},
    fetchImpl: (() => { openai++; throw new Error("no debe llamar a OpenAI"); }) as unknown as typeof fetch,
    ia,
  });
  assertEquals(openai, 0);
  assertEquals(r.proveedor, "Disbeya");
  assertEquals(r.lineas[0].contenido_cantidad, 0.7);
  assertEquals(r.lineas[0].contenido_unidad, "l");
  assertEquals(peticiones.length, 1);
  const body = peticiones[0].body;
  assertEquals(peticiones[0].clave, "sk-ant-chat");
  assertEquals(body.model, MODELO_OPUS);
  assertEquals(body.output_config.format.type, "json_schema");
  assertEquals(body.messages[0].content[0], { type: "text", text: "Lee este presupuesto." });
  assertEquals(body.messages[0].content[1].type, "document");
  assert(String(body.system).startsWith("Lees presupuestos") || body.system[0].text.startsWith("Lees presupuestos"));
  assertEquals(acumulador.llamadas, 1);
  assertEquals(acumulador.proveedor, "anthropic");
});

Deno.test("una foto HEIC va por OpenAI aunque el interruptor esté en anthropic", async () => {
  const { f, peticiones } = fetchClaude(mensaje("{}"));
  const env = (n: string) => (ANTHROPIC as Record<string, string>)[n];
  const ia = crearViaJsonClaude({ acumulador: acumuladorClaude("chat-facturas", "vision", env), env, deps: { ...sinRegistro, fetch: f } });
  let openai = 0;
  const fetchOpenAI = (async () => {
    openai++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ proveedor: null, fecha: null, precios_con_iva: null, lineas: [] }) } }], usage: {} }), { status: 200 });
  }) as unknown as typeof fetch;
  const r = await leerPresupuesto({
    bloque: bloqueArchivo("AAAA", "image/heic", "foto.heic", "imagen"),
    clave: "sk-openai", modelo: "gpt-5.4", parametros: {}, fetchImpl: fetchOpenAI, ia,
  });
  assertEquals(openai, 1);
  assertEquals(peticiones.length, 0);
  assertEquals(r.lineas, []);
});

Deno.test("confirmarParejas con Claude: Haiku, tope con margen y decisiones aplicadas", async () => {
  const { f, peticiones } = fetchClaude(mensaje(JSON.stringify({ parejas: [{ id: 0, opcion: 1, decision: "mismo_formato", motivo: "igual" }] }), MODELO_HAIKU));
  const base = (n: string) => (ANTHROPIC as Record<string, string>)[n];
  const env = envConfirmar(base);
  const acumulador = acumuladorClaude("chat-facturas", "chat", env);
  const ia = crearViaJsonClaude({ acumulador, env, deps: { ...sinRegistro, fetch: f } });
  const opcion = { producto_id: 7, producto_catalogo: "Ginebra Tanqueray Ten", nombre_compra: "TANQUERAY TEN 70CL", cobertura: 1, similitud: 0.9, trigramas: 0 };
  const r = await confirmarParejas(
    [{ producto: "Tanqueray Ten 70 cl" }],
    [{ i: 0, producto_id: 7, producto_catalogo: "Ginebra Tanqueray Ten", cobertura: 1, similitud: 0.9, confianza: "media", opciones: [opcion] }],
    { clave: "sk-openai", fetchImpl: (() => { throw new Error("no debe llamar a OpenAI"); }) as unknown as typeof fetch, ia },
  );
  assertEquals(r.lotesFallidos, 0);
  assertEquals(r.candidatas[0].confianza, "alta");
  assertEquals(peticiones[0].body.model, MODELO_HAIKU);
  assertEquals(peticiones[0].body.max_tokens, 60 + 200 + 4000);
  assertEquals(acumulador.modelo, MODELO_HAIKU);
  assertEquals(acumulador.llamadas, 1);
});

Deno.test("confirmarParejas: si Claude falla (400), el lote cuenta como fallido", async () => {
  const f = (async () => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "mal" } }), { status: 400, headers: { "content-type": "application/json" } })) as typeof fetch;
  const env = envConfirmar((n) => (ANTHROPIC as Record<string, string>)[n]);
  const ia = crearViaJsonClaude({ acumulador: acumuladorClaude("chat-facturas", "chat", env), env, deps: { ...sinRegistro, fetch: f } });
  const opcion = { producto_id: 7, producto_catalogo: "X", nombre_compra: "X", cobertura: 1, similitud: 0.9, trigramas: 0 };
  const r = await confirmarParejas(
    [{ producto: "X" }],
    [{ i: 0, producto_id: 7, producto_catalogo: "X", cobertura: 1, similitud: 0.9, confianza: "alta", opciones: [opcion] }],
    { clave: "sk-openai", ia },
  );
  assertEquals(r.lotesFallidos, 1);
  assertEquals(r.candidatas[0].nota, "sin confirmar");
});
