// Tests de Deno de newsletter-ia (pedirPropuesta): con IA_PROVEEDOR_NEWSLETTER_IA=anthropic
// la propuesta va por Claude (Haiku 5.5, mismo historial y esquema) y sin él por
// la llamada de siempre a OpenAI. Sin red: fetch simulados.
//   cd supabase/functions && deno test --node-modules-dir=none --allow-env newsletter-ia/__tests__/claude_test.ts
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { acumuladorClaude } from "../../_shared/ia/cliente.ts";
import { MODELO_HAIKU } from "../../_shared/ia/config.ts";
import { AcumuladorUso } from "../../_shared/registrar-uso-ia.ts";
import { conClaude, ErrorOpenAI, FUNCION, lectorEnv, pedirPropuesta } from "../ia.ts";
import { SISTEMA } from "../prompts.ts";

// deno-lint-ignore no-explicit-any
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const PROPUESTA = { tipo: "evento", titulo: "Cena", bloques: [] };
const MENSAJES = [
  { role: "system" as const, content: SISTEMA },
  { role: "user" as const, content: "Cena de San Valentín" },
  { role: "assistant" as const, content: "{\"tipo\":\"evento\"}" },
  { role: "user" as const, content: "La propuesta no vale: falta el botón. Corrígela." },
];

function respuestaClaude(texto: string, extra: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({
    id: "m", type: "message", role: "assistant", model: MODELO_HAIKU,
    content: [{ type: "text", text: texto }], stop_reason: "end_turn", stop_sequence: null,
    usage: { input_tokens: 1200, output_tokens: 400 }, ...extra,
  }), { status: 200, headers: { "content-type": "application/json" } });
}

Deno.test("newsletter-ia con interruptor en anthropic: Claude con el mismo historial y esquema, sin clave de OpenAI", async () => {
  const leer = lectorEnv({ IA_PROVEEDOR_NEWSLETTER_IA: "anthropic", ANTHROPIC_API_KEY: "sk-ant" }, true);
  assertEquals(conClaude(leer), true);
  const cuerpos: Json[] = [];
  const uso = new AcumuladorUso(FUNCION, "gpt-5.6-luna", "chat");
  const usoClaude = acumuladorClaude(FUNCION, "chat", leer);
  const f = (async (_u: RequestInfo | URL, init?: RequestInit) => {
    cuerpos.push(JSON.parse(String(init?.body)));
    return respuestaClaude(JSON.stringify(PROPUESTA));
  }) as typeof fetch;
  const r = await pedirPropuesta({ f, clave: "", modelo: "gpt-5.6-luna", mensajes: MENSAJES, uso, usoClaude }, { env: leer, fetch: f, maxReintentos: 0 });
  assertEquals(r.datos, PROPUESTA);
  assertEquals(r.modelo, MODELO_HAIKU);
  assertEquals(JSON.parse(r.bruto), PROPUESTA);
  const b = cuerpos[0];
  assertEquals(b.model, MODELO_HAIKU);
  assertEquals(typeof b.system === "string" ? b.system : b.system[0].text, SISTEMA);
  assertEquals(b.messages.map((m: Json) => m.role), ["user", "assistant", "user"]);
  assertEquals(b.temperature, undefined);
  assertEquals(b.output_config.format.type, "json_schema");
  assert(!JSON.stringify(b.output_config.format.schema).includes('"type":["'), "sin listas de tipos");
  assertEquals(usoClaude.llamadas, 1);
  assertEquals(uso.vacio, true);
});

Deno.test("newsletter-ia: un fallo de Claude sale como ErrorOpenAI (502 ia_no_disponible)", async () => {
  const leer = lectorEnv({ IA_PROVEEDOR_NEWSLETTER_IA: "anthropic", ANTHROPIC_API_KEY: "sk-ant" }, true);
  const f = (() => Promise.resolve(respuestaClaude("{\"a\":1}", { stop_reason: "max_tokens" }))) as typeof fetch;
  await assertRejects(
    () => pedirPropuesta({ f, clave: "", modelo: "x", mensajes: MENSAJES, uso: new AcumuladorUso(FUNCION, "x"), usoClaude: acumuladorClaude(FUNCION, "chat", leer) }, { env: leer, fetch: f, maxReintentos: 0 }),
    ErrorOpenAI,
  );
});

Deno.test("newsletter-ia sin interruptor: la llamada de siempre a OpenAI", async () => {
  const leer = lectorEnv({ OPENAI_API_KEY: "sk-openai", ANTHROPIC_API_KEY: "sk-ant" }, true);
  assertEquals(conClaude(leer), false);
  const urls: string[] = [];
  const cuerpos: Json[] = [];
  const f = (async (u: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(u));
    cuerpos.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(PROPUESTA) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });
  }) as typeof fetch;
  const uso = new AcumuladorUso(FUNCION, "gpt-5.6-luna", "chat");
  const usoClaude = acumuladorClaude(FUNCION, "chat", leer);
  const r = await pedirPropuesta({ f, clave: "sk-openai", modelo: "gpt-5.6-luna", mensajes: MENSAJES, uso, usoClaude }, { env: leer, fetch: f });
  assertEquals(r, { datos: PROPUESTA, bruto: JSON.stringify(PROPUESTA), modelo: "gpt-5.6-luna" });
  assertEquals(urls, ["https://api.openai.com/v1/chat/completions"]);
  assertEquals(cuerpos[0].temperature, 0.7);
  assertEquals(uso.llamadas, 1);
  assertEquals(usoClaude.vacio, true);
});
