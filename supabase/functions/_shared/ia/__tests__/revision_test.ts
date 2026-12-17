// Tests de Deno de la revisión del 17/12/2026 del paso a Claude: tiempos
// (reintentos, plazo, streaming, timeout), vuelta a OpenAI ante 400 por
// esquema/imagen y HEIC, esquemas con nulos y paso del chat (refusal con
// usage, sin reintentos con plazo, cortada). Sin red: el SDK real recibe un
// `fetch` simulado.
//   cd supabase/functions && deno test --node-modules-dir=none --allow-env --no-check _shared/ia/__tests__/revision_test.ts
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import {
  bloqueImagen,
  convertirParaClaude,
  type DependenciasIa,
  generarJson,
  generarTexto,
  hayImagenHeic,
  LIMITES_POR_FUNCION,
  limitesDeFuncion,
  UMBRAL_STREAMING,
} from "../cliente.ts";
import { esfuerzoDeFuncion, MODELO_HAIKU, MODELO_SONNET } from "../config.ts";
import { esquemaParaClaude } from "../esquema.ts";
import { crearPasoClaude, ErrorClaudeRepetible, usageDeError } from "../pasoChatClaude.ts";
import type { AcumuladorUso } from "../../registrar-uso-ia.ts";

// deno-lint-ignore no-explicit-any
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const mensaje = (extra: Record<string, unknown> = {}) => ({
  id: "msg",
  type: "message",
  role: "assistant",
  model: MODELO_SONNET,
  content: [{ type: "text", text: '{"ok":true}' }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  ...extra,
});

type Respuesta = { status: number; cuerpo?: unknown; sse?: string; colgar?: boolean };

function montar(vars: Record<string, string>, respuestas: Respuesta[], extra: Partial<DependenciasIa> = {}) {
  const peticiones: Array<{ body: Json }> = [];
  const f = ((_: RequestInfo | URL, init?: RequestInit) => {
    peticiones.push({ body: JSON.parse(String(init?.body ?? "{}")) });
    const r = respuestas[Math.min(peticiones.length - 1, respuestas.length - 1)];
    if (r.colgar) {
      // No contesta nunca: solo sale por el aborto (timeout del SDK).
      return new Promise<Response>((_, rechazar) => {
        init?.signal?.addEventListener("abort", () => rechazar(new DOMException("aborted", "AbortError")));
      });
    }
    if (r.sse) return Promise.resolve(new Response(r.sse, { status: 200, headers: { "content-type": "text/event-stream" } }));
    return Promise.resolve(new Response(JSON.stringify(r.cuerpo), { status: r.status, headers: { "content-type": "application/json" } }));
  }) as typeof fetch;
  const registrados: AcumuladorUso[] = [];
  const avisos: string[] = [];
  let openai = 0;
  const deps: DependenciasIa = {
    env: (n) => vars[n],
    fetch: f,
    registrar: (u) => {
      registrados.push(u);
      return Promise.resolve();
    },
    avisar: (m) => avisos.push(m),
    ...extra,
  };
  return { deps, peticiones, registrados, avisos, openai: () => (openai++, Promise.resolve("openai")), llamadasOpenAI: () => openai };
}

const errorApi = (mensajeError: string) => ({ type: "error", error: { type: "invalid_request_error", message: mensajeError } });
const VARS = (funcion: string) => ({ [`IA_PROVEEDOR_${funcion.toUpperCase().replace(/-/g, "_")}`]: "anthropic", ANTHROPIC_API_KEY: "sk-ant", ANTHROPIC_API_KEY_OCR: "sk-ant", ANTHROPIC_API_KEY_VINOS: "sk-ant" });

// ─── 9 · esquemas con nulos (todas las funciones) ──────────────────────────

Deno.test("esquemaParaClaude: type [X, null] → anyOf en todas partes, con enum, objetos y listas en su rama", () => {
  const original = {
    type: "object",
    properties: {
      a: { type: ["string", "null"], description: "x" },
      u: { type: ["string", "null"], enum: ["kg", "l", null] },
      o: { type: ["object", "null"], properties: { n: { type: ["number", "null"], minimum: 0 } } },
      l: { type: ["array", "null"], items: { type: "string" }, maxItems: 3 },
      s: { type: ["integer"] },
    },
  };
  const e = esquemaParaClaude(original) as Json;
  assertEquals(e.properties.a, { description: "x", anyOf: [{ type: "string" }, { type: "null" }] });
  assertEquals(e.properties.u.anyOf, [{ type: "string", enum: ["kg", "l"] }, { type: "null" }]);
  assertEquals(e.properties.o.anyOf, [
    {
      type: "object",
      properties: { n: { anyOf: [{ type: "number" }, { type: "null" }] } },
      required: ["n"],
      additionalProperties: false,
    },
    { type: "null" },
  ]);
  assertEquals(e.properties.o.additionalProperties, undefined);
  assertEquals(e.properties.l.anyOf, [{ type: "array", items: { type: "string" } }, { type: "null" }]);
  assertEquals(e.properties.s, { type: "integer" });
  // No muta el original.
  assertEquals(original.properties.a.type, ["string", "null"]);
});

Deno.test("generarJson manda el esquema con anyOf aunque la función lo pase con tipos en lista", async () => {
  const m = montar(VARS("interpretar-reserva-manuscrita"), [{ status: 200, cuerpo: mensaje() }]);
  await generarJson({
    funcion: "interpretar-reserva-manuscrita",
    sistema: "s",
    mensajes: [{ role: "user", content: "x" }],
    esquema: { type: "object", properties: { nombre: { type: ["string", "null"] } } },
    openai: m.openai,
    desdeClaude: (r) => r.datos,
    deps: m.deps,
  });
  assertEquals(m.peticiones[0].body.output_config.format.schema.properties.nombre, { anyOf: [{ type: "string" }, { type: "null" }] });
});

// ─── 9 · 400 por esquema y 10 · imágenes → OpenAI en cualquier función ─────

Deno.test("un 400 por el esquema vuelve a OpenAI en cualquier función (no solo el OCR)", async () => {
  const m = montar(VARS("instagram-ia"), [{ status: 400, cuerpo: errorApi("output_config.format.schema: Schema is too complex for grammar compilation") }]);
  const r = await generarJson({ funcion: "instagram-ia", sistema: "s", mensajes: [{ role: "user", content: "x" }], esquema: { type: "object", properties: {} }, openai: m.openai, desdeClaude: () => "claude", deps: { ...m.deps, maxReintentos: 0 } });
  assertEquals(r, "openai");
  assertEquals(m.registrados[0].estado, "error");
  assert(m.avisos.some((a) => a.includes("esquema") && a.includes("OpenAI")));
});

Deno.test("un 400 que no es de esquema ni de imagen se sigue lanzando", async () => {
  const m = montar(VARS("instagram-ia"), [{ status: 400, cuerpo: errorApi("messages: roles must alternate") }]);
  await assertRejects(
    () => generarJson({ funcion: "instagram-ia", sistema: "s", mensajes: [{ role: "user", content: "x" }], esquema: { type: "object", properties: {} }, openai: m.openai, desdeClaude: () => "claude", deps: m.deps }),
    Error,
    "Claude 400",
  );
  assertEquals(m.llamadasOpenAI(), 0);
});

Deno.test("un 400 por imagen no admitida vuelve a OpenAI", async () => {
  const m = montar(VARS("rrss-ia"), [{ status: 400, cuerpo: errorApi("messages.0.content.0.image.source: Unable to download the image / unsupported image format") }]);
  const r = await generarTexto({
    funcion: "rrss-ia",
    sistema: "s",
    mensajes: [{ role: "user", content: [bloqueImagen({ url: "https://x.es/foto.jpg" }), { type: "text", text: "describe" }] }],
    openai: m.openai,
    desdeClaude: () => "claude",
    deps: m.deps,
  });
  assertEquals(r, "openai");
});

Deno.test("imagen por URL .heic/.heif: va a OpenAI sin llamar a Claude", async () => {
  const m = montar(VARS("instagram-ia"), [{ status: 200, cuerpo: mensaje() }]);
  const mensajes = [{ role: "user" as const, content: [bloqueImagen({ url: "https://x.es/fotos/IMG_1.HEIC?token=1" }), { type: "text" as const, text: "x" }] }];
  assert(hayImagenHeic(mensajes));
  assert(!hayImagenHeic([{ role: "user", content: [bloqueImagen({ url: "https://x.es/a.jpg" })] }]));
  const r = await generarTexto({ funcion: "instagram-ia", sistema: "s", mensajes, openai: m.openai, desdeClaude: () => "claude", deps: m.deps });
  assertEquals(r, "openai");
  assertEquals(m.peticiones.length, 0);
});

Deno.test("convertirParaClaude: null (y aviso) si hay una imagen HEIC en data URL", () => {
  const avisos: string[] = [];
  const r = convertirParaClaude(
    [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/heic;base64,AAAA" } }] }],
    (a) => avisos.push(a),
  );
  assertEquals(r, null);
  assert(avisos[0].includes("OpenAI"));
  assert(convertirParaClaude([{ role: "user", content: "hola" }]) !== null);
});

// ─── 3 · tiempos: reintentos, plazo, timeout y streaming ───────────────────

Deno.test("límites por función: OCR, Parker y vinos sin reintentos; el resto, 2", () => {
  for (const f of ["procesar-factura", "ocr-trabajo", "buscar-puntuacion-parker", "extraer-vino-foto"]) {
    assertEquals(LIMITES_POR_FUNCION[f].maxReintentos, 0, f);
    assert((LIMITES_POR_FUNCION[f].plazoMs ?? 0) <= 140_000, f);
  }
  assertEquals(limitesDeFuncion("traducir-contenido", MODELO_HAIKU), { timeoutMs: 60_000, maxReintentos: 2 });
});

Deno.test("Parker: un 500 no se reintenta (un solo intento) y vuelve a OpenAI", async () => {
  const m = montar(VARS("buscar-puntuacion-parker"), [{ status: 500, cuerpo: errorApi("interno") }]);
  const r = await generarTexto({ funcion: "buscar-puntuacion-parker", sistema: "s", mensajes: [{ role: "user", content: "x" }], openai: m.openai, desdeClaude: () => "claude", deps: m.deps });
  assertEquals(r, "openai");
  assertEquals(m.peticiones.length, 1);
});

Deno.test("timeout: Error claro, una sola petición y el uso registrado en error", async () => {
  const m = montar(VARS("extraer-vino-foto"), [{ status: 200, colgar: true }], { timeoutMs: 50 });
  await assertRejects(
    () => generarTexto({ funcion: "extraer-vino-foto", sistema: "s", mensajes: [{ role: "user", content: "x" }], openai: m.openai, desdeClaude: () => "claude", deps: m.deps }),
    Error,
    "no respondió a tiempo",
  );
  assertEquals(m.peticiones.length, 1);
  assertEquals(m.llamadasOpenAI(), 0);
  assertEquals(m.registrados.length, 1);
  assertEquals(m.registrados[0].llamadas, 1);
  assertEquals(m.registrados[0].estado, "error");
});

Deno.test("plazo casi agotado: no se lanza la petición a Claude", async () => {
  const pausa = mensaje({ stop_reason: "pause_turn", content: [{ type: "server_tool_use", id: "s1", name: "web_search", input: { query: "q" } }] });
  const m = montar(VARS("buscar-puntuacion-parker"), [{ status: 200, cuerpo: pausa }], { limite: Date.now() + 2_500 });
  await assertRejects(
    () => generarTexto({ funcion: "buscar-puntuacion-parker", sistema: "s", mensajes: [{ role: "user", content: "x" }], busquedaWeb: {}, openai: m.openai, desdeClaude: () => "claude", deps: m.deps }),
    Error,
    "plazo",
  );
  assertEquals(m.peticiones.length, 0);
});

function sse(texto: string): string {
  const ev = (tipo: string, datos: unknown) => `event: ${tipo}\ndata: ${JSON.stringify(datos)}\n\n`;
  return [
    ev("message_start", { type: "message_start", message: { ...mensaje({ content: [], stop_reason: null }), usage: { input_tokens: 900, output_tokens: 1 } } }),
    ev("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
    ev("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: texto } }),
    ev("content_block_stop", { type: "content_block_stop", index: 0 }),
    ev("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 3000 } }),
    ev("message_stop", { type: "message_stop" }),
  ].join("");
}

Deno.test("max_tokens alto (lectura OCR de 32.000): va en streaming y se lee el mensaje final", async () => {
  const m = montar(VARS("procesar-factura"), [{ status: 200, sse: sse('{"lineas":[1,2]}') }]);
  const r = await generarJson({
    funcion: "procesar-factura",
    sistema: "s",
    mensajes: [{ role: "user", content: "x" }],
    esquema: { type: "object", properties: { lineas: { type: "array", items: { type: "number" } } } },
    maxTokens: 32_000,
    openai: m.openai,
    desdeClaude: (r) => r.datos,
    deps: m.deps,
  });
  assertEquals(r, { lineas: [1, 2] });
  assertEquals(m.peticiones[0].body.stream, true);
  assertEquals(m.peticiones[0].body.max_tokens, 32_000);
  assertEquals(m.registrados[0].completion, 3000);
  assert(32_000 > UMBRAL_STREAMING);
});

Deno.test("max_tokens normal: sin streaming", async () => {
  const m = montar(VARS("procesar-factura"), [{ status: 200, cuerpo: mensaje() }]);
  await generarJson({ funcion: "procesar-factura", sistema: "s", mensajes: [{ role: "user", content: "x" }], maxTokens: 4000, openai: m.openai, desdeClaude: (r) => r.datos, deps: m.deps });
  assertEquals(m.peticiones[0].body.stream, undefined);
});

// ─── 8 · esfuerzo de chat-web ──────────────────────────────────────────────

Deno.test("chat-web: esfuerzo low por defecto; el secreto sigue mandando", () => {
  assertEquals(esfuerzoDeFuncion("chat-web", () => undefined), "low");
  assertEquals(esfuerzoDeFuncion("chat-web", (n) => (n === "IA_ESFUERZO_CHAT_WEB" ? "high" : undefined)), "high");
  assertEquals(esfuerzoDeFuncion("instagram-ia", () => undefined), "medium");
});

// ─── 1, 7, 8 · paso del chat ───────────────────────────────────────────────

const VARS_CHAT = { IA_PROVEEDOR_CHAT_FACTURAS: "anthropic", ANTHROPIC_API_KEY_CHAT: "sk-ant-chat" };
const PETICION = { mensajes: [{ role: "system", content: "s" }, { role: "user", content: "hola" }], herramientas: [], sinHerramientas: false, maxTokensTexto: 300 };

Deno.test("paso: con timeoutMs no hay reintentos (un 500 = una sola petición)", async () => {
  const m = montar(VARS_CHAT, [{ status: 500, cuerpo: errorApi("interno") }]);
  const paso = crearPasoClaude("chat-facturas", { env: m.deps.env, fetch: m.deps.fetch, maxReintentos: 2 })!;
  const e = await assertRejects(() => paso({ ...PETICION, timeoutMs: 5_000 }));
  assert(e instanceof ErrorClaudeRepetible);
  assertEquals((e as ErrorClaudeRepetible).motivo, "servicio");
  assertEquals(m.peticiones.length, 1);
});

Deno.test("paso: timeout → Error «no respondió a tiempo», sin reintentos", async () => {
  const m = montar(VARS_CHAT, [{ status: 200, colgar: true }]);
  const paso = crearPasoClaude("chat-facturas", { env: m.deps.env, fetch: m.deps.fetch, maxReintentos: 2 })!;
  await assertRejects(() => paso({ ...PETICION, timeoutMs: 50 }), Error, "no respondió a tiempo");
  assertEquals(m.peticiones.length, 1);
});

Deno.test("paso: el refusal lleva motivo y el usage de la respuesta", async () => {
  const m = montar(VARS_CHAT, [{
    status: 200,
    cuerpo: mensaje({ stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber" }, content: [], usage: { input_tokens: 700, output_tokens: 15, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 } }),
  }]);
  const paso = crearPasoClaude("chat-facturas", { env: m.deps.env, fetch: m.deps.fetch, maxReintentos: 0 })!;
  const e = await assertRejects(() => paso(PETICION));
  assert(e instanceof ErrorClaudeRepetible);
  assertEquals((e as ErrorClaudeRepetible).motivo, "refusal");
  assertEquals(usageDeError(e), { input_tokens: 700, output_tokens: 15, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 });
  assertEquals(usageDeError(new Error("x")), null);
});

Deno.test("paso: max_tokens a mitad de herramienta → cortada «herramienta» y sin tool_calls", async () => {
  const m = montar(VARS_CHAT, [{
    status: 200,
    cuerpo: mensaje({
      stop_reason: "max_tokens",
      content: [{ type: "text", text: "Voy a mirar la carta…" }, { type: "tool_use", id: "t1", name: "buscar", input: {} }],
    }),
  }]);
  const paso = crearPasoClaude("chat-facturas", { env: m.deps.env, fetch: m.deps.fetch, maxReintentos: 0 })!;
  const r = await paso(PETICION);
  assertEquals(r.cortada, "herramienta");
  assertEquals(r.msg.tool_calls, undefined);
  const m2 = montar(VARS_CHAT, [{ status: 200, cuerpo: mensaje() }]);
  const r2 = await crearPasoClaude("chat-facturas", { env: m2.deps.env, fetch: m2.deps.fetch, maxReintentos: 0 })!(PETICION);
  assertEquals(r2.cortada, null);
});
