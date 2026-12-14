// Tests de Deno del cliente común de IA (_shared/ia/). Sin red: el SDK real de
// Anthropic recibe un `fetch` simulado y la ruta OpenAI es un callback espía.
//   cd supabase/functions && deno test --node-modules-dir=none --allow-env _shared/ia/__tests__/
// (Nombre *_test.ts a propósito: vitest no lo recoge; Deno sí.)
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { generarJson, generarTexto, type DependenciasIa, separarSistema } from "../cliente.ts";
import { claveAnthropic, MODELO_CLAUDE, procesoDeFuncion, proveedorDeFuncion, sufijoEnv, variableClaveAnthropic, variableProveedor } from "../config.ts";
import { esquemaParaClaude, formatoClaude, listaDeTextos, objeto, texto, textoONulo } from "../esquema.ts";
import { AcumuladorUso, registrarUso } from "../../registrar-uso-ia.ts";
import { ESQUEMA_NOVEDAD, ESQUEMA_PLATO } from "../../../traducir-contenido/prompts.ts";

// Para recorrer esquemas anidados en las comprobaciones.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

type Peticion = { url: string; headers: Headers; body: Record<string, unknown> };

function mensaje(extra: Record<string, unknown> = {}) {
  return {
    id: "msg_prueba",
    type: "message",
    role: "assistant",
    model: MODELO_CLAUDE,
    content: [{ type: "text", text: '{"en":"Hello","fr":"Bonjour"}' }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 10 },
    ...extra,
  };
}

/** fetch simulado: responde con las respuestas en orden y guarda las peticiones. */
function fetchFalso(respuestas: Array<{ status: number; cuerpo: unknown }>) {
  const peticiones: Peticion[] = [];
  const f = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
    peticiones.push({ url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? "{}")) });
    const r = respuestas[Math.min(peticiones.length - 1, respuestas.length - 1)];
    return new Response(JSON.stringify(r.cuerpo), { status: r.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, peticiones };
}

const errorApi = (tipo: string) => ({ type: "error", error: { type: tipo, message: `fallo ${tipo}` } });

function entorno(vars: Record<string, string>) {
  return (n: string) => vars[n];
}

function montar(vars: Record<string, string>, respuestas: Array<{ status: number; cuerpo: unknown }>) {
  const { f, peticiones } = fetchFalso(respuestas);
  const registrados: AcumuladorUso[] = [];
  const avisos: string[] = [];
  let llamadasOpenAI = 0;
  const deps: DependenciasIa = {
    env: entorno(vars),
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
    return Promise.resolve({ de: "openai" } as Record<string, unknown>);
  };
  return { deps, peticiones, registrados, avisos, openai, openaiLlamadas: () => llamadasOpenAI };
}

// traducir-contenido es del proceso «otros»: usa la clave general aunque exista la del OCR.
const ACTIVO = { IA_PROVEEDOR_TRADUCIR_CONTENIDO: "anthropic", ANTHROPIC_API_KEY: "sk-ant-propia", ANTHROPIC_API_KEY_OCR: "sk-ant-ocr" };
const ESQUEMA = objeto({ en: texto(), fr: texto() });

function pedirJson(m: ReturnType<typeof montar>) {
  return generarJson<Record<string, unknown>>({
    funcion: "traducir-contenido",
    sistema: "Eres un traductor.",
    mensajes: [{ role: "user", content: "Hola" }],
    esquema: ESQUEMA,
    maxTokens: 2000,
    openai: m.openai,
    desdeClaude: (r) => ({ de: "claude", datos: r.datos, modelo: r.modelo }),
    registro: { disparador: "usuario:prueba" },
    deps: m.deps,
  });
}

// ─── Interruptor y claves ───────────────────────────────────────────────────

Deno.test("config: nombre de las variables por función", () => {
  assertEquals(sufijoEnv("traducir-contenido"), "TRADUCIR_CONTENIDO");
  assertEquals(variableProveedor("resenas-contestador"), "IA_PROVEEDOR_RESENAS_CONTESTADOR");
  assertEquals(proveedorDeFuncion("format-novedad", entorno({})), "openai");
  assertEquals(proveedorDeFuncion("format-novedad", entorno({ IA_PROVEEDOR_FORMAT_NOVEDAD: " Anthropic " })), "anthropic");
  assertEquals(proveedorDeFuncion("format-novedad", entorno({ IA_PROVEEDOR_FORMAT_NOVEDAD: "claude" })), "openai");
  assertEquals(claveAnthropic("format-novedad", entorno({})), "");
});

Deno.test("config: una clave por proceso, como en OpenAI", () => {
  const todas = {
    ANTHROPIC_API_KEY: "sk-general",
    ANTHROPIC_API_KEY_OCR: "sk-ocr",
    ANTHROPIC_API_KEY_CHAT: "sk-chat",
    ANTHROPIC_API_KEY_CHATWEB: "sk-chatweb",
    ANTHROPIC_API_KEY_VINOS: "sk-vinos",
  };
  assertEquals(procesoDeFuncion("procesar-factura"), "ocr");
  assertEquals(procesoDeFuncion("traducir-contenido"), "otros");
  assertEquals(variableClaveAnthropic("chat-web"), "ANTHROPIC_API_KEY_CHATWEB");
  assertEquals(variableClaveAnthropic("format-novedad"), null);
  assertEquals(claveAnthropic("procesar-factura", entorno(todas)), "sk-ocr");
  assertEquals(claveAnthropic("ocr-trabajo", entorno(todas)), "sk-ocr");
  assertEquals(claveAnthropic("chat-facturas", entorno(todas)), "sk-chat");
  assertEquals(claveAnthropic("chat-web", entorno(todas)), "sk-chatweb");
  assertEquals(claveAnthropic("extraer-vino-foto", entorno(todas)), "sk-vinos");
  assertEquals(claveAnthropic("buscar-puntuacion-parker", entorno(todas)), "sk-vinos");
  assertEquals(claveAnthropic("traducir-contenido", entorno(todas)), "sk-general");
  // Sin la clave del proceso, cae a la general; una clave por función ya no cuenta.
  assertEquals(claveAnthropic("chat-web", entorno({ ANTHROPIC_API_KEY: "sk-general" })), "sk-general");
  assertEquals(claveAnthropic("format-novedad", entorno({ ANTHROPIC_API_KEY_FORMAT_NOVEDAD: "x", ANTHROPIC_API_KEY: "sk-general" })), "sk-general");
});

Deno.test("por defecto usa OpenAI y no toca Anthropic", async () => {
  const m = montar({ ANTHROPIC_API_KEY: "sk-ant-general" }, [{ status: 200, cuerpo: mensaje() }]);
  const r = await pedirJson(m);
  assertEquals(r, { de: "openai" });
  assertEquals(m.openaiLlamadas(), 1);
  assertEquals(m.peticiones.length, 0);
  assertEquals(m.registrados.length, 0);
});

Deno.test("interruptor en anthropic sin clave: avisa y usa OpenAI", async () => {
  const m = montar({ IA_PROVEEDOR_TRADUCIR_CONTENIDO: "anthropic" }, [{ status: 200, cuerpo: mensaje() }]);
  const r = await pedirJson(m);
  assertEquals(r, { de: "openai" });
  assertEquals(m.peticiones.length, 0);
  assert(m.avisos[0].includes("no hay ANTHROPIC_API_KEY"));
});

// ─── Ruta Claude ────────────────────────────────────────────────────────────

Deno.test("anthropic: petición con Haiku 5.5, effort low, esquema y sin temperature", async () => {
  const m = montar(ACTIVO, [{ status: 200, cuerpo: mensaje() }]);
  const r = await pedirJson(m);
  assertEquals(r, { de: "claude", datos: { en: "Hello", fr: "Bonjour" }, modelo: MODELO_CLAUDE });
  assertEquals(m.openaiLlamadas(), 0);
  assertEquals(m.peticiones.length, 1);
  const p = m.peticiones[0];
  assert(p.url.endsWith("/v1/messages"), p.url);
  // Clave del proceso de la función (el SDK 1.20 la manda como Bearer; antes, x-api-key).
  assert([p.headers.get("x-api-key"), p.headers.get("authorization")].some((v) => v?.endsWith("sk-ant-propia")));
  assertEquals(p.body.model, "claude-haiku-5-5");
  assertEquals(p.body.max_tokens, 2000);
  assertEquals(p.body.system, "Eres un traductor.");
  assertEquals(p.body.messages, [{ role: "user", content: "Hola" }]);
  assertEquals(p.body.output_config, { effort: "low", format: formatoClaude(ESQUEMA) });
  for (const prohibido of ["temperature", "top_p", "top_k", "response_format", "fallbacks"]) {
    assertEquals(prohibido in p.body, false, prohibido);
  }
  // Consumo: una fila de Anthropic con la cache dentro del prompt.
  assertEquals(m.registrados.length, 1);
  const u = m.registrados[0];
  assertEquals([u.funcion, u.modelo, u.proveedor, u.estado], ["traducir-contenido", MODELO_CLAUDE, "anthropic", "ok"]);
  assertEquals([u.prompt, u.cached, u.cacheWrite, u.completion, u.llamadas], [140, 30, 10, 20, 1]);
});

Deno.test("anthropic: generarTexto ignora los bloques de razonamiento", async () => {
  const m = montar({ IA_PROVEEDOR_RESENAS_CONTESTADOR: "anthropic", ANTHROPIC_API_KEY: "k" }, [{
    status: 200,
    cuerpo: mensaje({ content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text: "¡Gracias, Ana!" }] }),
  }]);
  const r = await generarTexto({
    funcion: "resenas-contestador",
    ...separarSistema([{ role: "system", content: "S1" }, { role: "user", content: "Reseña" }]),
    openai: () => Promise.resolve("openai"),
    desdeClaude: (x) => x.texto,
    deps: m.deps,
  });
  assertEquals(r, "¡Gracias, Ana!");
  assertEquals(m.peticiones[0].body.system, "S1");
  assertEquals((m.peticiones[0].body.output_config as Record<string, unknown>).format, undefined);
});

Deno.test("anthropic: un acumulador de la función recibe el consumo y no se registra aquí", async () => {
  const m = montar(ACTIVO, [{ status: 200, cuerpo: mensaje() }]);
  const acumulador = new AcumuladorUso("traducir-contenido", MODELO_CLAUDE, "chat", "anthropic");
  await generarJson({
    funcion: "traducir-contenido",
    sistema: "s",
    mensajes: [{ role: "user", content: "u" }],
    esquema: ESQUEMA,
    openai: m.openai,
    desdeClaude: (r) => r.datos,
    registro: { acumulador },
    deps: m.deps,
  });
  assertEquals(m.registrados.length, 0);
  assertEquals([acumulador.llamadas, acumulador.prompt], [1, 140]);
});

// ─── Vuelta a OpenAI ────────────────────────────────────────────────────────

Deno.test("refusal: se repite con OpenAI y queda registrado el cambio", async () => {
  const m = montar(ACTIVO, [{
    status: 200,
    cuerpo: mensaje({ stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null }, content: [] }),
  }]);
  const r = await pedirJson(m);
  assertEquals(r, { de: "openai" });
  assertEquals(m.openaiLlamadas(), 1);
  assert(m.avisos.some((a) => a.includes("refusal: cyber") && a.includes("se repite con OpenAI")), m.avisos.join("|"));
  assertEquals(m.registrados[0].estado, "error");
});

for (const status of [429, 500, 529]) {
  Deno.test(`error ${status} tras los reintentos: se repite con OpenAI`, async () => {
    const m = montar(ACTIVO, [{ status, cuerpo: errorApi(status === 429 ? "rate_limit_error" : "api_error") }]);
    const r = await pedirJson(m);
    assertEquals(r, { de: "openai" });
    assert(m.avisos.some((a) => a.includes(`respondió ${status}`)), m.avisos.join("|"));
    assertEquals([m.registrados[0].estado, m.registrados[0].llamadas], ["error", 1]);
  });
}

Deno.test("los reintentos del SDK van antes del cambio a OpenAI", async () => {
  const m = montar(ACTIVO, [{ status: 529, cuerpo: errorApi("overloaded_error") }, { status: 200, cuerpo: mensaje() }]);
  m.deps.maxReintentos = 1;
  const r = await pedirJson(m);
  assertEquals((r as Record<string, unknown>).de, "claude");
  assertEquals(m.peticiones.length, 2);
  assertEquals(m.openaiLlamadas(), 0);
});

Deno.test("error 400: se lanza y NO se llama a OpenAI", async () => {
  const m = montar(ACTIVO, [{ status: 400, cuerpo: errorApi("invalid_request_error") }]);
  await assertRejects(() => pedirJson(m), Error, "Claude 400");
  assertEquals(m.openaiLlamadas(), 0);
  assertEquals(m.registrados[0].estado, "error");
});

Deno.test("max_tokens: se lanza (respuesta cortada)", async () => {
  const m = montar(ACTIVO, [{ status: 200, cuerpo: mensaje({ stop_reason: "max_tokens", content: [{ type: "text", text: '{"en":' }] }) }]);
  await assertRejects(() => pedirJson(m), Error, "max_tokens");
  assertEquals(m.openaiLlamadas(), 0);
});

// ─── Esquemas ───────────────────────────────────────────────────────────────

Deno.test("esquemaParaClaude: objetos cerrados y sin restricciones no admitidas", () => {
  const origen = {
    type: "object",
    properties: {
      nombre: { type: "string", minLength: 1, maxLength: 80 },
      precio: { type: "number", minimum: 0, multipleOf: 0.01 },
      lineas: { type: "array", minItems: 2, maxItems: 9, items: { type: "object", properties: { x: { type: "string" } } } },
      opcional: { type: "array", minItems: 1, items: { type: "string" } },
    },
  };
  const copia = JSON.parse(JSON.stringify(origen));
  const r = esquemaParaClaude(origen) as Json;
  assertEquals(origen, copia, "no muta el original");
  assertEquals(r.additionalProperties, false);
  assertEquals(r.required, ["nombre", "precio", "lineas", "opcional"]);
  assertEquals(r.properties.nombre, { type: "string" });
  assertEquals(r.properties.precio, { type: "number" });
  assertEquals(r.properties.lineas, {
    type: "array",
    items: { type: "object", properties: { x: { type: "string" } }, additionalProperties: false, required: ["x"] },
  });
  assertEquals(r.properties.opcional.minItems, 1);
});

Deno.test("esquemas de traducir-contenido: json_object → json_schema equivalente", () => {
  assertEquals(objeto({ a: texto() }), { type: "object", properties: { a: { type: "string" } }, required: ["a"], additionalProperties: false });
  assertEquals(textoONulo(), { anyOf: [{ type: "string" }, { type: "null" }] });
  // Plato: la forma de PLATO_SYSTEM, con todos los objetos cerrados.
  const plato = formatoClaude(ESQUEMA_PLATO) as { type: string; schema: Json };
  assertEquals(plato.type, "json_schema");
  assertEquals(plato.schema.required, ["nombre", "descripcion", "traducciones"]);
  const en = plato.schema.properties.traducciones.properties.en;
  assertEquals(en.required, ["name", "description", "category", "allergens"]);
  assertEquals(en.additionalProperties, false);
  assertEquals(en.properties.allergens, listaDeTextos());
  // Novedad: bullets y tags son listas de textos en los dos idiomas.
  const fr = (ESQUEMA_NOVEDAD as Json).properties.traducciones.properties.fr;
  assertEquals(fr.properties.bullets, listaDeTextos());
  // El esquema ya escrito no cambia al normalizarlo.
  assertEquals(esquemaParaClaude(ESQUEMA_PLATO), ESQUEMA_PLATO);
});

// ─── Registro del consumo ───────────────────────────────────────────────────

Deno.test("registrarUso: OpenAI igual que siempre; Anthropic con p_proveedor y reintento sin él", async () => {
  const llamadas: Array<Record<string, unknown>> = [];
  let fallarProveedor = true;
  const cliente = {
    rpc: (_fn: string, args: Record<string, unknown>) => {
      llamadas.push({ ...args });
      const error = "p_proveedor" in args && fallarProveedor ? { message: "function ia_registrar_uso(...) does not exist" } : null;
      return Promise.resolve({ error });
    },
  };
  const deOpenAI = new AcumuladorUso("format-novedad", "gpt-4o-mini");
  deOpenAI.sumar({ prompt_tokens: 10, completion_tokens: 5 });
  await registrarUso(deOpenAI, { cliente });
  assertEquals("p_proveedor" in llamadas[0], false);

  const deClaude = new AcumuladorUso("format-novedad", MODELO_CLAUDE, "chat", "anthropic");
  deClaude.sumar({ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 4 });
  const errorOriginal = console.error;
  console.error = () => {};
  try {
    await registrarUso(deClaude, { cliente });
  } finally {
    console.error = errorOriginal;
  }
  assertEquals(llamadas[1].p_proveedor, "anthropic");
  assertEquals([llamadas[1].p_prompt_tokens, llamadas[1].p_cached_tokens, llamadas[1].p_completion_tokens], [14, 4, 5]);
  assertEquals("p_proveedor" in llamadas[2], false, "sin la migración se registra igual");
  assertEquals(llamadas[2].p_modelo, MODELO_CLAUDE);

  fallarProveedor = false;
  await registrarUso(deClaude, { cliente });
  assertEquals(llamadas.length, 4);
});
