// Tests de Deno de rrss-ia (pedirIa): con IA_PROVEEDOR_RRSS_IA=anthropic la
// propuesta va por Claude (Haiku 5.5, mismos mensajes con imágenes y esquema) y
// sin él por pedirModelo de siempre (OpenAI). La transcripción no pasa por aquí.
// Sin red: fetch simulados. Con --no-check: instagram-ia/ia.ts y rrss-ia/ia.ts
// arrastran errores de tipos anteriores a este cambio.
//   cd supabase/functions && deno test --no-check --node-modules-dir=none --allow-env rrss-ia/__tests__/claude_test.ts
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { acumuladorClaude } from "../../_shared/ia/cliente.ts";
import { MODELO_HAIKU } from "../../_shared/ia/config.ts";
import { AcumuladorUso } from "../../_shared/registrar-uso-ia.ts";
import { ErrorOpenAI } from "../../instagram-ia/ia.ts";
import { conClaude, FUNCION, lectorEnv, pedirIa } from "../ia.ts";
import { ESQUEMA_TEXTOS } from "../prompts.ts";

// deno-lint-ignore no-explicit-any
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const FOTO = "https://sfonaclosuafvlhutkon.supabase.co/storage/v1/object/sign/rrss/p/foto.jpg?token=abc";
const MENSAJES = [
  { role: "system" as const, content: "Instrucciones permanentes" },
  {
    role: "user" as const,
    content: [
      { type: "text" as const, text: "<<<DATOS {} DATOS>>>" },
      { type: "image_url" as const, image_url: { url: FOTO, detail: "low" as const } },
      { type: "text" as const, text: "<<<USUARIO hazlo elegante USUARIO>>>" },
    ],
  },
];
const TEXTOS = { textos: { titular: "Arroz del senyoret" } };

Deno.test("rrss-ia con interruptor en anthropic: Claude ve la imagen por URL y devuelve la forma de pedirModelo", async () => {
  const leer = lectorEnv({ IA_PROVEEDOR_RRSS_IA: "anthropic", ANTHROPIC_API_KEY: "sk-ant" }, true);
  assertEquals(conClaude(leer), true);
  const cuerpos: Json[] = [];
  const f = (async (_u: RequestInfo | URL, init?: RequestInit) => {
    cuerpos.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({
      id: "m", type: "message", role: "assistant", model: MODELO_HAIKU,
      content: [{ type: "text", text: JSON.stringify(TEXTOS) }], stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: 3000, output_tokens: 200 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const uso = new AcumuladorUso(FUNCION, "gpt-5.6-luna", "vision");
  const usoClaude = acumuladorClaude(FUNCION, "vision", leer);
  const r = await pedirIa({ f, clave: "", modelo: "gpt-5.6-luna", uso, usoClaude, depsIa: { env: leer, fetch: f, maxReintentos: 0 } }, MENSAJES, ESQUEMA_TEXTOS, 1200);
  assertEquals(r.datos, TEXTOS);
  assertEquals(r.variantes, []);
  assertEquals(r.modelo, MODELO_HAIKU);
  const b = cuerpos[0];
  assertEquals(b.model, MODELO_HAIKU);
  assertEquals(b.system, "Instrucciones permanentes");
  assertEquals(b.max_tokens, 4096);
  assertEquals(b.temperature, undefined);
  const bloques = b.messages[0].content;
  assertEquals(bloques.map((x: Json) => x.type), ["text", "image", "text"]);
  assertEquals(bloques[1].source, { type: "url", url: FOTO });
  assertEquals(b.output_config.format.type, "json_schema");
  assertEquals(usoClaude.llamadas, 1);
  assertEquals(usoClaude.operacion, "vision");
  assertEquals(uso.vacio, true);
});

Deno.test("rrss-ia: un error de Claude sale como ErrorOpenAI (502 ia_no_disponible)", async () => {
  const leer = lectorEnv({ IA_PROVEEDOR_RRSS_IA: "anthropic", ANTHROPIC_API_KEY: "sk-ant" }, true);
  const f = (() => Promise.resolve(new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "mal" } }), { status: 400, headers: { "content-type": "application/json" } }))) as typeof fetch;
  await assertRejects(
    () => pedirIa({ f, clave: "", modelo: "x", uso: new AcumuladorUso(FUNCION, "x"), usoClaude: acumuladorClaude(FUNCION, "vision", leer), depsIa: { env: leer, fetch: f, maxReintentos: 0 } }, MENSAJES, ESQUEMA_TEXTOS, 1200),
    ErrorOpenAI,
  );
});

Deno.test("rrss-ia sin interruptor: pedirModelo de siempre contra OpenAI", async () => {
  const leer = lectorEnv({ OPENAI_API_KEY: "sk-openai", ANTHROPIC_API_KEY: "sk-ant" }, true);
  assertEquals(conClaude(leer), false);
  const urls: string[] = [];
  const cuerpos: Json[] = [];
  const f = (async (u: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(u));
    cuerpos.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(TEXTOS) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });
  }) as typeof fetch;
  const uso = new AcumuladorUso(FUNCION, "gpt-5.6-luna", "vision");
  const usoClaude = acumuladorClaude(FUNCION, "vision", leer);
  const r = await pedirIa({ f, clave: "sk-openai", modelo: "gpt-5.6-luna", uso, usoClaude, depsIa: { env: leer, fetch: f } }, MENSAJES, ESQUEMA_TEXTOS, 1200);
  assertEquals(r.datos, TEXTOS);
  assertEquals(r.modelo, "gpt-5.6-luna");
  assertEquals(urls, ["https://api.openai.com/v1/chat/completions"]);
  assertEquals(cuerpos[0].max_completion_tokens, 1200);
  assert(Array.isArray(cuerpos[0].messages[1].content));
  assertEquals(uso.llamadas, 1);
  assertEquals(usoClaude.vacio, true);
});
