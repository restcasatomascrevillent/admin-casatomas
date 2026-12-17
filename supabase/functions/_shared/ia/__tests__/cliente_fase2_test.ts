// Tests de Deno de la fase 2 del cliente común de IA (_shared/ia/): modelo y
// esfuerzo por función, mensajes multimodales, búsqueda web, caché de prompt y
// bucle de herramientas. Sin red: el SDK real recibe un `fetch` simulado.
//   cd supabase/functions && deno test --node-modules-dir=none --allow-env _shared/ia/__tests__/
import { assert, assertEquals, assertRejects, assertThrows } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import {
  acumuladorClaude,
  bloqueImagen,
  bloquePdf,
  bloqueTexto,
  conversarConHerramientas,
  type DependenciasIa,
  generarJson,
  fuentesDe,
  generarTexto,
  MODELO_BUSQUEDA_WEB_CLAUDE,
  mensajesDesdeOpenAI,
  UMBRAL_CACHE_SISTEMA,
} from "../cliente.ts";
import {
  esfuerzoDeFuncion,
  MODELO_HAIKU,
  MODELO_OPUS,
  MODELO_SONNET,
  MODELOS_CLAUDE,
  modeloDeFuncion,
  variableEsfuerzo,
  variableModelo,
} from "../config.ts";
import { extraerJson, objeto, texto } from "../esquema.ts";
import type { AcumuladorUso } from "../../registrar-uso-ia.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
type Peticion = { url: string; body: Record<string, Json> };

function mensaje(extra: Record<string, unknown> = {}) {
  return {
    id: "msg_prueba",
    type: "message",
    role: "assistant",
    model: MODELO_HAIKU,
    content: [{ type: "text", text: '{"ok":true}' }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ...extra,
  };
}

function montar(vars: Record<string, string>, respuestas: Array<{ status: number; cuerpo: unknown }>) {
  const peticiones: Peticion[] = [];
  const f = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
    // Copia profunda: el SDK no debe ver mutaciones posteriores del historial.
    peticiones.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
    const r = respuestas[Math.min(peticiones.length - 1, respuestas.length - 1)];
    return new Response(JSON.stringify(r.cuerpo), { status: r.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const registrados: AcumuladorUso[] = [];
  const avisos: string[] = [];
  let llamadasOpenAI = 0;
  const deps: DependenciasIa = {
    env: (n) => vars[n],
    fetch: f,
    maxReintentos: 0,
    registrar: (uso) => {
      registrados.push(uso);
      return Promise.resolve();
    },
    avisar: (m) => avisos.push(m),
  };
  const openai = () => {
    llamadasOpenAI++;
    return Promise.resolve("openai");
  };
  return { deps, peticiones, registrados, avisos, openai, openaiLlamadas: () => llamadasOpenAI };
}

const CLAVE = { ANTHROPIC_API_KEY: "sk-ant-general" };
const errorApi = (tipo: string) => ({ type: "error", error: { type: tipo, message: `fallo ${tipo}` } });

// ─── Modelo y esfuerzo por función ──────────────────────────────────────────

Deno.test("config: modelo por defecto de cada función", () => {
  const sin = () => undefined;
  assertEquals([...MODELOS_CLAUDE], ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]);
  for (const f of ["chat-facturas", "buscar-puntuacion-parker", "extraer-vino-foto"]) assertEquals(modeloDeFuncion(f, sin), MODELO_OPUS, f);
  for (
    const f of [
      "procesar-factura",
      "ocr-trabajo",
      "importar-factura-historica",
      "clasificar-productos",
      "interpretar-reserva-manuscrita",
      "procesar-dibujo-perimetro",
      "instagram-ia",
    ]
  ) assertEquals(modeloDeFuncion(f, sin), MODELO_SONNET, f);
  for (const f of ["chat-web", "traducir-contenido", "format-novedad", "newsletter-ia", "cualquier-otra"]) assertEquals(modeloDeFuncion(f, sin), MODELO_HAIKU, f);
});

Deno.test("config: el secreto IA_MODELO_<FUNCION> manda si es un modelo permitido", () => {
  assertEquals(variableModelo("chat-web"), "IA_MODELO_CHAT_WEB");
  const env = (vars: Record<string, string>) => (n: string) => vars[n];
  assertEquals(modeloDeFuncion("chat-web", env({ IA_MODELO_CHAT_WEB: "claude-opus-5-5" })), MODELO_OPUS);
  assertEquals(modeloDeFuncion("chat-web", env({ IA_MODELO_CHAT_WEB: " Sonnet " })), MODELO_SONNET);
  // No permitido: se ignora y vale la tabla.
  assertEquals(modeloDeFuncion("chat-web", env({ IA_MODELO_CHAT_WEB: "claude-fable-5-2" })), MODELO_HAIKU);
  assertEquals(modeloDeFuncion("chat-web", env({ IA_MODELO_CHAT_WEB: "gpt-5" })), MODELO_HAIKU);
});

Deno.test("config: esfuerzo por modelo y por secreto", () => {
  const env = (vars: Record<string, string>) => (n: string) => vars[n];
  assertEquals(variableEsfuerzo("ocr-trabajo"), "IA_ESFUERZO_OCR_TRABAJO");
  assertEquals(esfuerzoDeFuncion("traducir-contenido", env({})), "low");
  assertEquals(esfuerzoDeFuncion("ocr-trabajo", env({})), "medium");
  assertEquals(esfuerzoDeFuncion("chat-facturas", env({})), "medium");
  assertEquals(esfuerzoDeFuncion("chat-facturas", env({ IA_ESFUERZO_CHAT_FACTURAS: "HIGH" })), "high");
  assertEquals(esfuerzoDeFuncion("chat-facturas", env({ IA_ESFUERZO_CHAT_FACTURAS: "max" })), "medium", "max no está permitido");
  // Modelo cambiado a Haiku por secreto → esfuerzo de Haiku.
  assertEquals(esfuerzoDeFuncion("chat-facturas", env({ IA_MODELO_CHAT_FACTURAS: "haiku" })), "low");
});

Deno.test("petición: modelo y esfuerzo de la función, max_tokens por modelo y modelo real en ia_uso", async () => {
  const m = montar({ ...CLAVE, IA_PROVEEDOR_CHAT_FACTURAS: "anthropic" }, [{ status: 200, cuerpo: mensaje({ model: MODELO_OPUS }) }]);
  const r = await generarJson({
    funcion: "chat-facturas",
    sistema: "s",
    mensajes: [{ role: "user", content: "u" }],
    esquema: objeto({ ok: texto() }),
    openai: m.openai,
    desdeClaude: (x) => `${x.modelo}:${JSON.stringify(x.datos)}`,
    deps: m.deps,
  });
  assertEquals(r, 'claude-opus-5-5:{"ok":true}');
  const b = m.peticiones[0].body;
  assertEquals([b.model, b.max_tokens, b.output_config.effort], [MODELO_OPUS, 16000, "medium"]);
  for (const prohibido of ["temperature", "top_p", "thinking", "tool_choice"]) assertEquals(prohibido in b, false, prohibido);
  assertEquals(m.registrados.length, 1);
  assertEquals([m.registrados[0].modelo, m.registrados[0].proveedor], [MODELO_OPUS, "anthropic"]);
});

Deno.test("petición: el secreto de modelo y esfuerzo cambian la petición y la fila de ia_uso", async () => {
  const vars = { ...CLAVE, IA_PROVEEDOR_PROCESAR_FACTURA: "anthropic", IA_MODELO_PROCESAR_FACTURA: "claude-haiku-5-5", IA_ESFUERZO_PROCESAR_FACTURA: "high" };
  const m = montar(vars, [{ status: 200, cuerpo: mensaje() }]);
  await generarTexto({
    funcion: "procesar-factura",
    sistema: "s",
    mensajes: [{ role: "user", content: "u" }],
    registro: { operacion: "vision" },
    openai: m.openai,
    desdeClaude: (x) => x.texto,
    deps: m.deps,
  });
  const b = m.peticiones[0].body;
  assertEquals([b.model, b.max_tokens, b.output_config.effort], [MODELO_HAIKU, 4096, "high"]);
  assertEquals([m.registrados[0].modelo, m.registrados[0].operacion], [MODELO_HAIKU, "vision"]);
  assertEquals(acumuladorClaude("ocr-trabajo", "vision", () => undefined).modelo, MODELO_SONNET);
});

// ─── Contenido multimodal ───────────────────────────────────────────────────

Deno.test("bloques: imagen por URL, base64 y data URL; PDF por base64 y data URL", () => {
  assertEquals(bloqueTexto("hola"), { type: "text", text: "hola" });
  assertEquals(bloqueImagen({ url: "https://x.es/a.png" }), { type: "image", source: { type: "url", url: "https://x.es/a.png" } });
  assertEquals(bloqueImagen({ base64: "QUJD\nREVG", mediaType: "image/jpg" }), {
    type: "image",
    source: { type: "base64", media_type: "image/jpeg", data: "QUJDREVG" },
  });
  assertEquals(bloqueImagen({ url: "data:image/webp;base64,QUJD" }).source, { type: "base64", media_type: "image/webp", data: "QUJD" });
  assertEquals(bloquePdf({ base64: "data:application/pdf;base64,JVBERi0=" }), {
    type: "document",
    source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" },
  });
  assertEquals(bloquePdf({ url: "https://x.es/f.pdf" }).source, { type: "url", url: "https://x.es/f.pdf" });
  assertThrows(() => bloqueImagen({ base64: "QUJD", mediaType: "image/heic" }), Error, "no admite imágenes");
  assertThrows(() => bloqueImagen({ url: "ftp://x" }), Error, "http(s)");
  assertThrows(() => bloquePdf({ base64: "data:image/png;base64,QUJD" }), Error, "no application/pdf");
});

Deno.test("mensajesDesdeOpenAI: image_url (http y data URL), PDF en image_url y en file, sistema aparte", () => {
  const r = mensajesDesdeOpenAI([
    { role: "system", content: "Eres el OCR." },
    { role: "developer", content: [{ type: "text", text: "Responde en JSON." }] },
    {
      role: "user",
      content: [
        { type: "text", text: "Lee esto" },
        { type: "image_url", image_url: { url: "https://x.es/a.jpg", detail: "high" } },
        { type: "image_url", image_url: { url: "data:image/png;base64,QUJD", detail: "low" } },
        { type: "image_url", image_url: { url: "data:application/pdf;base64,JVBERi0=" } },
        { type: "file", file: { filename: "f.pdf", file_data: "data:application/pdf;base64,JVBERi1=" } },
        { type: "input_image", image_url: "data:image/jpeg;base64,REVG" },
      ],
    },
    { role: "assistant", content: "Vale" },
    { role: "tool", content: "{}" },
    { role: "user", content: "" },
    { role: "user", content: "¿Total?" },
  ]);
  assertEquals(r.sistema, "Eres el OCR.\n\nResponde en JSON.");
  assertEquals(r.mensajes.length, 3);
  assertEquals(r.mensajes[0].content, [
    { type: "text", text: "Lee esto" },
    { type: "image", source: { type: "url", url: "https://x.es/a.jpg" } },
    { type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } },
    { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" } },
    { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi1=" } },
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "REVG" } },
  ]);
  assertEquals(r.mensajes[1], { role: "assistant", content: "Vale" });
  assertEquals(r.mensajes[2], { role: "user", content: "¿Total?" });
  assertThrows(() => mensajesDesdeOpenAI([{ role: "user", content: [{ type: "input_audio" }] }]), Error, "no admitida");
});

Deno.test("petición: los bloques de imagen/PDF llegan tal cual a la API", async () => {
  const m = montar({ ...CLAVE, IA_PROVEEDOR_OCR_TRABAJO: "anthropic" }, [{ status: 200, cuerpo: mensaje() }]);
  const contenido = [bloquePdf({ base64: "JVBERi0=" }), bloqueTexto("Extrae la factura")];
  await generarJson({
    funcion: "ocr-trabajo",
    sistema: "s",
    mensajes: [{ role: "user", content: contenido }],
    openai: m.openai,
    desdeClaude: (x) => x.datos,
    deps: m.deps,
  });
  assertEquals(m.peticiones[0].body.messages, [{ role: "user", content: contenido }]);
});

// ─── Caché de prompt ────────────────────────────────────────────────────────

Deno.test("caché: el sistema largo va con cache_control; el corto, como texto", async () => {
  const largo = "x".repeat(UMBRAL_CACHE_SISTEMA);
  const m = montar({ ...CLAVE, IA_PROVEEDOR_OCR_TRABAJO: "anthropic" }, [{ status: 200, cuerpo: mensaje() }]);
  const pedir = (sistema: string, cacheSistema?: boolean) =>
    generarTexto({
      funcion: "ocr-trabajo",
      sistema,
      cacheSistema,
      mensajes: [{ role: "user", content: "u" }],
      openai: m.openai,
      desdeClaude: (x) => x.texto,
      deps: m.deps,
    });
  await pedir(largo);
  await pedir("corto");
  await pedir("corto", true);
  await pedir(largo, false);
  assertEquals(m.peticiones[0].body.system, [{ type: "text", text: largo, cache_control: { type: "ephemeral" } }]);
  assertEquals(m.peticiones[1].body.system, "corto");
  assertEquals(m.peticiones[2].body.system, [{ type: "text", text: "corto", cache_control: { type: "ephemeral" } }]);
  assertEquals(m.peticiones[3].body.system, largo);
  assertEquals("cache_control" in m.peticiones[0].body, false, "generar no usa la caché automática");
});

// ─── Búsqueda web ───────────────────────────────────────────────────────────

const RESPUESTA_CON_BUSQUEDA = mensaje({
  model: MODELO_OPUS,
  content: [
    { type: "text", text: "Voy a buscar {la puntuación}." },
    { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "Parker Vega Sicilia" } },
    { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [] },
    { type: "text", text: 'He encontrado esto: {"puntos": 98}' },
  ],
  usage: { input_tokens: 5000, output_tokens: 300, server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } },
});

Deno.test("búsqueda web: herramienta web_search_20260318, sin format y JSON sacado del texto final", async () => {
  const m = montar({ ...CLAVE, IA_PROVEEDOR_BUSCAR_PUNTUACION_PARKER: "anthropic" }, [{ status: 200, cuerpo: RESPUESTA_CON_BUSQUEDA }]);
  const r = await generarJson<unknown>({
    funcion: "buscar-puntuacion-parker",
    sistema: "s",
    mensajes: [{ role: "user", content: "u" }],
    esquema: objeto({ puntos: texto() }),
    busquedaWeb: { maxUsos: 3, dominios: ["robertparker.com"], pais: "ES" },
    openai: m.openai,
    desdeClaude: (x) => ({ datos: x.datos, busquedas: x.busquedasWeb }),
    deps: m.deps,
  });
  assertEquals(r, { datos: { puntos: 98 }, busquedas: 2 });
  const b = m.peticiones[0].body;
  assertEquals(b.tools, [{
    type: "web_search_20260318",
    name: "web_search",
    max_uses: 3,
    allowed_domains: ["robertparker.com"],
    user_location: { type: "approximate", country: "ES" },
  }]);
  assertEquals(b.output_config, { effort: "medium" });
  // ia_uso: fila del modelo y fila de las búsquedas (1.000 «tokens» por búsqueda).
  assertEquals(m.registrados.map((u) => u.modelo), [MODELO_OPUS, MODELO_BUSQUEDA_WEB_CLAUDE]);
  const busq = m.registrados[1];
  assertEquals([busq.prompt, busq.completion, busq.llamadas, busq.operacion, busq.proveedor], [2000, 0, 2, "otro", "anthropic"]);
});

Deno.test("búsqueda web: pause_turn se continúa con la respuesta tal cual", async () => {
  const pausa = mensaje({
    stop_reason: "pause_turn",
    content: [{ type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "q" } }],
    usage: { input_tokens: 10, output_tokens: 5, server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } },
  });
  const m = montar({ ...CLAVE, IA_PROVEEDOR_EXTRAER_VINO_FOTO: "anthropic" }, [{ status: 200, cuerpo: pausa }, { status: 200, cuerpo: RESPUESTA_CON_BUSQUEDA }]);
  const r = await generarJson<unknown>({
    funcion: "extraer-vino-foto",
    sistema: "s",
    mensajes: [{ role: "user", content: "u" }],
    busquedaWeb: {},
    openai: m.openai,
    desdeClaude: (x) => ({ datos: x.datos, busquedas: x.busquedasWeb }),
    deps: m.deps,
  });
  assertEquals(r, { datos: { puntos: 98 }, busquedas: 3 });
  assertEquals(m.peticiones.length, 2);
  assertEquals(m.peticiones[1].body.messages, [{ role: "user", content: "u" }, { role: "assistant", content: pausa.content }]);
  assertEquals(m.peticiones[0].body.tools, [{ type: "web_search_20260318", name: "web_search" }]);
  assertEquals(m.registrados[0].llamadas, 2);
});

Deno.test("extraerJson tolera prosa alrededor y sigue lanzando si no hay JSON", () => {
  assertEquals(extraerJson('Aquí va:\n{"a": [1, 2]}\nSaludos'), { a: [1, 2] });
  assertEquals(extraerJson("Lista: [1, 2]"), [1, 2]);
  assertThrows(() => extraerJson("nada de json"), Error, "JSON inválido");
});

// ─── Bucle de herramientas ──────────────────────────────────────────────────

const HERRAMIENTAS = [
  { nombre: "buscar_facturas", descripcion: "Busca facturas", esquema: { type: "object", properties: { proveedor: { type: "string" } } } },
  { nombre: "total", descripcion: "Total del mes", esquema: objeto({ mes: texto() }), estricta: true },
];

const TURNO_HERRAMIENTAS = mensaje({
  model: MODELO_OPUS,
  stop_reason: "tool_use",
  content: [
    { type: "thinking", thinking: "", signature: "firma-1" },
    { type: "text", text: "Lo miro." },
    { type: "tool_use", id: "toolu_1", name: "buscar_facturas", input: { proveedor: "Makro" } },
    { type: "tool_use", id: "toolu_2", name: "total", input: { mes: "2026-11" } },
  ],
  usage: { input_tokens: 800, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 700 },
});
const TURNO_FINAL = mensaje({
  model: MODELO_OPUS,
  content: [{ type: "text", text: "Makro: 3 facturas, 120 €." }],
  usage: { input_tokens: 50, output_tokens: 15, cache_read_input_tokens: 700, cache_creation_input_tokens: 0 },
});

function chat(m: ReturnType<typeof montar>, ejecutar: (n: string, e: unknown) => Promise<unknown>, maxVueltas?: number) {
  return conversarConHerramientas({
    funcion: "chat-facturas",
    sistema: "Eres el asistente de facturas.",
    mensajes: [{ role: "user", content: "¿Cuánto en Makro?" }],
    herramientas: HERRAMIENTAS,
    ejecutar,
    maxVueltas,
    openai: m.openai,
    desdeClaude: (r) => JSON.stringify({ texto: r.texto, llamadas: r.llamadas, vueltas: r.vueltas, modelo: r.modelo }),
    deps: m.deps,
  });
}

Deno.test("herramientas: bucle de 2 vueltas con historial completo y consumo sumado", async () => {
  const m = montar({ ...CLAVE, IA_PROVEEDOR_CHAT_FACTURAS: "anthropic" }, [{ status: 200, cuerpo: TURNO_HERRAMIENTAS }, { status: 200, cuerpo: TURNO_FINAL }]);
  const ejecutadas: string[] = [];
  const r = JSON.parse(
    await chat(m, (nombre, entrada) => {
      ejecutadas.push(nombre);
      return Promise.resolve(nombre === "total" ? { total: 120, entrada } : "3 facturas");
    }),
  );
  assertEquals(ejecutadas, ["buscar_facturas", "total"]);
  assertEquals(r.texto, "Makro: 3 facturas, 120 €.");
  assertEquals(r.vueltas, 2);
  assertEquals(r.modelo, MODELO_OPUS);
  assertEquals(r.llamadas, [
    { nombre: "buscar_facturas", entrada: { proveedor: "Makro" }, resultado: "3 facturas" },
    { nombre: "total", entrada: { mes: "2026-11" }, resultado: { total: 120, entrada: { mes: "2026-11" } } },
  ]);
  assertEquals(m.openaiLlamadas(), 0);

  const [p1, p2] = m.peticiones.map((p) => p.body);
  assertEquals(p1.model, MODELO_OPUS);
  assertEquals(p1.tool_choice, { type: "auto" });
  assertEquals(p1.cache_control, { type: "ephemeral" });
  assertEquals(p1.tools[0], { name: "buscar_facturas", description: "Busca facturas", input_schema: HERRAMIENTAS[0].esquema });
  assertEquals(p1.tools[1].strict, true);
  assertEquals(p1.tools[1].input_schema.additionalProperties, false);
  // 2.ª petición: el content entero del asistente (thinking incluido) y un único mensaje con los dos tool_result.
  assertEquals(p2.messages.length, 3);
  assertEquals(p2.messages[1], { role: "assistant", content: TURNO_HERRAMIENTAS.content });
  assertEquals(p2.messages[2], {
    role: "user",
    content: [
      { type: "tool_result", tool_use_id: "toolu_1", content: "3 facturas" },
      { type: "tool_result", tool_use_id: "toolu_2", content: JSON.stringify({ total: 120, entrada: { mes: "2026-11" } }) },
    ],
  });
  // Un solo acumulador con las dos vueltas.
  assertEquals(m.registrados.length, 1);
  const u = m.registrados[0];
  assertEquals([u.modelo, u.llamadas, u.prompt, u.cached, u.cacheWrite, u.completion, u.estado], [MODELO_OPUS, 2, 2250, 700, 700, 75, "ok"]);
});

Deno.test("herramientas: un error de la herramienta vuelve como tool_result con is_error", async () => {
  const m = montar({ ...CLAVE, IA_PROVEEDOR_CHAT_FACTURAS: "anthropic" }, [{ status: 200, cuerpo: TURNO_HERRAMIENTAS }, { status: 200, cuerpo: TURNO_FINAL }]);
  const r = JSON.parse(await chat(m, (nombre) => nombre === "total" ? Promise.reject(new Error("RPC caída")) : Promise.resolve([])));
  assertEquals(r.llamadas[1], { nombre: "total", entrada: { mes: "2026-11" }, resultado: null, error: "RPC caída" });
  assertEquals(m.peticiones[1].body.messages[2].content, [
    { type: "tool_result", tool_use_id: "toolu_1", content: "[]" },
    { type: "tool_result", tool_use_id: "toolu_2", content: "RPC caída", is_error: true },
  ]);
});

Deno.test("herramientas: si falla la PRIMERA llamada (529) se repite con OpenAI", async () => {
  const m = montar({ ...CLAVE, IA_PROVEEDOR_CHAT_FACTURAS: "anthropic" }, [{ status: 529, cuerpo: errorApi("overloaded_error") }]);
  let ejecutadas = 0;
  const r = await chat(m, () => {
    ejecutadas++;
    return Promise.resolve(null);
  });
  assertEquals(r, "openai");
  assertEquals([m.openaiLlamadas(), ejecutadas], [1, 0]);
  assertEquals(m.registrados[0].estado, "error");
});

Deno.test("herramientas: si falla una llamada posterior NO se repite con OpenAI (efectos ya hechos)", async () => {
  const m = montar({ ...CLAVE, IA_PROVEEDOR_CHAT_FACTURAS: "anthropic" }, [
    { status: 200, cuerpo: TURNO_HERRAMIENTAS },
    { status: 529, cuerpo: errorApi("overloaded_error") },
  ]);
  await assertRejects(() => chat(m, () => Promise.resolve(1)), Error, "no se repite con OpenAI");
  assertEquals(m.openaiLlamadas(), 0);
  assertEquals([m.registrados[0].llamadas, m.registrados[0].estado], [2, "error"]);
});

Deno.test("herramientas: refusal tras ejecutar herramientas lanza en vez de ir a OpenAI", async () => {
  const rechazo = mensaje({ stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null }, content: [] });
  const m = montar({ ...CLAVE, IA_PROVEEDOR_CHAT_FACTURAS: "anthropic" }, [{ status: 200, cuerpo: TURNO_HERRAMIENTAS }, { status: 200, cuerpo: rechazo }]);
  await assertRejects(() => chat(m, () => Promise.resolve(1)), Error, "refusal: cyber");
  assertEquals(m.openaiLlamadas(), 0);
});

Deno.test("herramientas: se corta al llegar a maxVueltas", async () => {
  const m = montar({ ...CLAVE, IA_PROVEEDOR_CHAT_FACTURAS: "anthropic" }, [{ status: 200, cuerpo: TURNO_HERRAMIENTAS }]);
  await assertRejects(() => chat(m, () => Promise.resolve(1), 2), Error, "tras 2 vueltas");
  assertEquals(m.peticiones.length, 2);
});

Deno.test("herramientas: búsqueda web junto a las herramientas propias", async () => {
  const m = montar({ ...CLAVE, IA_PROVEEDOR_CHAT_WEB: "anthropic" }, [{ status: 200, cuerpo: mensaje({ content: [{ type: "text", text: "Hola" }] }) }]);
  await conversarConHerramientas({
    funcion: "chat-web",
    sistema: "s",
    mensajes: [{ role: "user", content: "u" }],
    herramientas: [HERRAMIENTAS[0]],
    busquedaWeb: { maxUsos: 1 },
    ejecutar: () => Promise.resolve(null),
    openai: m.openai,
    desdeClaude: (r) => r.texto,
    deps: m.deps,
  });
  const b = m.peticiones[0].body;
  assertEquals(b.model, MODELO_HAIKU);
  assertEquals(b.tools.map((t: Json) => t.name), ["buscar_facturas", "web_search"]);
  assert(!("format" in b.output_config));
});

// ─── Fuentes de la búsqueda web ─────────────────────────────────────────────

const resultado = (url: string) => ({ type: "web_search_result", url, title: url, encrypted_content: "x", page_age: null });
const cita = (url: string) => ({ type: "web_search_result_location", url, title: url, cited_text: "98 puntos", encrypted_index: "i" });

const RESPUESTA_CON_FUENTES = mensaje({
  model: MODELO_OPUS,
  content: [
    { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "Parker" } },
    { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [resultado("https://www.robertparker.com/a"), resultado("https://tienda.es/b")] },
    { type: "server_tool_use", id: "srvtoolu_2", name: "web_search", input: { query: "Parker 2" } },
    // Búsqueda fallida: content es un objeto de error, no una lista.
    { type: "web_search_tool_result", tool_use_id: "srvtoolu_2", content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" } },
    { type: "text", text: '{"puntos": 98', citations: [cita("https://www.robertparker.com/a"), cita("https://otra.com/c")] },
    { type: "text", text: "}", citations: null },
  ],
  usage: { input_tokens: 5000, output_tokens: 300, server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } },
});

Deno.test("fuentes: URLs únicas y en orden de resultados y citas; error de búsqueda ignorado", () => {
  // deno-lint-ignore no-explicit-any
  assertEquals(fuentesDe(RESPUESTA_CON_FUENTES.content as any), [ // eslint-disable-line @typescript-eslint/no-explicit-any
    "https://www.robertparker.com/a",
    "https://tienda.es/b",
    "https://otra.com/c",
  ]);
  // deno-lint-ignore no-explicit-any
  assertEquals(fuentesDe([{ type: "text", text: "hola" }] as any), []); // eslint-disable-line @typescript-eslint/no-explicit-any
});

Deno.test("fuentes: generarJson las devuelve, también las de antes de un pause_turn", async () => {
  const pausa = mensaje({
    stop_reason: "pause_turn",
    content: [
      { type: "server_tool_use", id: "srvtoolu_0", name: "web_search", input: { query: "q" } },
      { type: "web_search_tool_result", tool_use_id: "srvtoolu_0", content: [resultado("https://primera.es/x"), resultado("https://tienda.es/b")] },
    ],
    usage: { input_tokens: 10, output_tokens: 5, server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } },
  });
  const m = montar({ ...CLAVE, IA_PROVEEDOR_EXTRAER_VINO_FOTO: "anthropic" }, [{ status: 200, cuerpo: pausa }, { status: 200, cuerpo: RESPUESTA_CON_FUENTES }]);
  const r = await generarJson<unknown>({
    funcion: "extraer-vino-foto",
    sistema: "s",
    mensajes: [{ role: "user", content: "u" }],
    busquedaWeb: {},
    openai: m.openai,
    desdeClaude: (x) => ({ datos: x.datos, fuentes: x.fuentes }),
    deps: m.deps,
  });
  assertEquals(r, {
    datos: { puntos: 98 },
    fuentes: ["https://primera.es/x", "https://tienda.es/b", "https://www.robertparker.com/a", "https://otra.com/c"],
  });
});

Deno.test("fuentes: [] sin búsqueda (generarTexto y conversación)", async () => {
  const m = montar({ ...CLAVE, IA_PROVEEDOR_EXTRAER_VINO_FOTO: "anthropic" }, [{ status: 200, cuerpo: mensaje() }]);
  const r = await generarTexto<string>({
    funcion: "extraer-vino-foto",
    sistema: "s",
    mensajes: [{ role: "user", content: "u" }],
    openai: m.openai,
    desdeClaude: (x) => JSON.stringify(x.fuentes),
    deps: m.deps,
  });
  assertEquals(JSON.parse(r), []);
  const m2 = montar({ ...CLAVE, IA_PROVEEDOR_CHAT_FACTURAS: "anthropic" }, [{ status: 200, cuerpo: TURNO_HERRAMIENTAS }, { status: 200, cuerpo: TURNO_FINAL }]);
  const r2 = await conversarConHerramientas({
    funcion: "chat-facturas",
    sistema: "s",
    mensajes: [{ role: "user", content: "u" }],
    herramientas: HERRAMIENTAS,
    ejecutar: () => Promise.resolve(1),
    openai: m2.openai,
    desdeClaude: (x) => JSON.stringify(x.fuentes),
    deps: m2.deps,
  });
  assertEquals(JSON.parse(r2), []);
});

Deno.test("fuentes: la conversación junta las de todas las vueltas", async () => {
  const conBusqueda = mensaje({
    stop_reason: "tool_use",
    content: [
      { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "q" } },
      { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [resultado("https://a.es/1")] },
      { type: "tool_use", id: "toolu_1", name: "buscar_facturas", input: { proveedor: "Makro" } },
    ],
  });
  const final = mensaje({ content: [{ type: "text", text: "Listo", citations: [cita("https://b.es/2"), cita("https://a.es/1")] }] });
  const m = montar({ ...CLAVE, IA_PROVEEDOR_CHAT_WEB: "anthropic" }, [{ status: 200, cuerpo: conBusqueda }, { status: 200, cuerpo: final }]);
  const r = await conversarConHerramientas({
    funcion: "chat-web",
    sistema: "s",
    mensajes: [{ role: "user", content: "u" }],
    herramientas: [HERRAMIENTAS[0]],
    busquedaWeb: { maxUsos: 1 },
    ejecutar: () => Promise.resolve(null),
    openai: m.openai,
    desdeClaude: (x) => JSON.stringify(x.fuentes),
    deps: m.deps,
  });
  assertEquals(JSON.parse(r), ["https://a.es/1", "https://b.es/2"]);
});
