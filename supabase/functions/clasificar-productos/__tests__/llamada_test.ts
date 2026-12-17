// Tests de Deno de clasificar-productos/llamada.ts: con el interruptor en
// anthropic va por Claude (Sonnet 5.5, mismo esquema sin listas de tipos) y sin
// él por la llamada de siempre a OpenAI. Sin red: fetch simulados.
//   cd supabase/functions && deno test --node-modules-dir=none --allow-env clasificar-productos/__tests__/
import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { acumuladorClaude } from "../../_shared/ia/cliente.ts";
import { MODELO_SONNET } from "../../_shared/ia/config.ts";
import { AcumuladorUso } from "../../_shared/registrar-uso-ia.ts";
import { crearLlamarModelo } from "../llamada.ts";
import { esquemaParaClaude } from "../../_shared/ia/esquema.ts";

// deno-lint-ignore no-explicit-any
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const FUNCION = "clasificar-productos";
// Recorte de ESQUEMA_CLASIFICACION (clasificacion.ts no pasa el chequeo de tipos de Deno).
const ESQUEMA_CLASIFICACION = {
  name: "clasificacion_productos",
  strict: true,
  schema: {
    type: "object", additionalProperties: false, required: ["asignaciones"],
    properties: {
      asignaciones: {
        type: "array",
        items: {
          type: "object", additionalProperties: false, required: ["texto", "producto_id"],
          properties: { texto: { type: "string" }, producto_id: { type: ["integer", "null"], description: "id" } },
        },
      },
    },
  },
};
const DATOS = { asignaciones: [{ texto: "LECHE ENTERA", producto_id: 3, nombre_nuevo: null, categoria_id: null, abreviatura: null }] };
const MENSAJES = [{ role: "system", content: "Eres un clasificador" }, { role: "user", content: "textos…" }];

function fetchFalso(cuerpo: unknown, peticiones: Array<{ url: string; body: Json }>) {
  return (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
    peticiones.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify(cuerpo), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

Deno.test("clasificar-productos con IA_PROVEEDOR=anthropic va por Claude Sonnet y suma en su acumulador", async () => {
  const env = (n: string) => ({ IA_PROVEEDOR_CLASIFICAR_PRODUCTOS: "anthropic", ANTHROPIC_API_KEY_OCR: "sk-ant-ocr" } as Record<string, string>)[n];
  const claude: Array<{ url: string; body: Json }> = [];
  const openai: Array<{ url: string; body: Json }> = [];
  const uso = new AcumuladorUso(FUNCION, "gpt-5.6-luna", "chat");
  const usoClaude = acumuladorClaude(FUNCION, "chat", env);
  const llamar = crearLlamarModelo({
    modelo: "gpt-5.6-luna",
    uso,
    usoClaude,
    fetchOpenAI: fetchFalso({}, openai),
    deps: {
      env,
      maxReintentos: 0,
      fetch: fetchFalso({
        id: "msg_1", type: "message", role: "assistant", model: MODELO_SONNET,
        content: [{ type: "text", text: JSON.stringify(DATOS) }],
        stop_reason: "end_turn", stop_sequence: null,
        usage: { input_tokens: 500, output_tokens: 80 },
      }, claude),
    },
  });
  const r = await llamar(MENSAJES, ESQUEMA_CLASIFICACION);
  assertEquals(r, DATOS);
  assertEquals(openai.length, 0);
  assertEquals(claude.length, 1);
  assert(claude[0].url.includes("api.anthropic.com"));
  const body = claude[0].body;
  assertEquals(body.model, MODELO_SONNET);
  assertEquals(body.system, "Eres un clasificador");
  assertEquals(body.messages, [{ role: "user", content: "textos…" }]);
  assertEquals(body.temperature, undefined);
  assertEquals(body.output_config.format.type, "json_schema");
  const props = body.output_config.format.schema.properties.asignaciones.items.properties;
  assertEquals(props.producto_id.anyOf, [{ type: "integer" }, { type: "null" }]);
  assertEquals(props.producto_id.type, undefined);
  assertEquals(usoClaude.llamadas, 1);
  assertEquals(usoClaude.proveedor, "anthropic");
  assertEquals(usoClaude.modelo, MODELO_SONNET);
  assertEquals(uso.vacio, true);
});

Deno.test("clasificar-productos sin interruptor va por OpenAI como siempre", async () => {
  const env = (n: string) => ({ OPENAI_API_KEY_OCR: "sk-openai-ocr" } as Record<string, string>)[n];
  const openai: Array<{ url: string; body: Json }> = [];
  const uso = new AcumuladorUso(FUNCION, "gpt-5.6-luna", "chat");
  const usoClaude = acumuladorClaude(FUNCION, "chat", env);
  const llamar = crearLlamarModelo({
    modelo: "gpt-5.6-luna",
    uso,
    usoClaude,
    fetchOpenAI: fetchFalso({ choices: [{ message: { content: JSON.stringify(DATOS) }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } }, openai),
    deps: { env, fetch: () => Promise.reject(new Error("no debe llamar a Claude")) },
  });
  assertEquals(await llamar(MENSAJES, ESQUEMA_CLASIFICACION), DATOS);
  assertEquals(openai.length, 1);
  assertEquals(openai[0].url, "https://api.openai.com/v1/chat/completions");
  assertEquals(openai[0].body.model, "gpt-5.6-luna");
  assertEquals(openai[0].body.response_format.json_schema.name, "clasificacion_productos");
  assertEquals(uso.llamadas, 1);
  assertEquals(usoClaude.vacio, true);
});

Deno.test("esquemaParaClaude (cliente común) pasa los nulos a anyOf y no muta el original", () => {
  const original = { type: "object", properties: { a: { type: ["string", "null"], description: "x" } } };
  const copia = esquemaParaClaude(original) as Json;
  assertEquals(copia.properties.a, { description: "x", anyOf: [{ type: "string" }, { type: "null" }] });
  assertEquals(original.properties.a.type, ["string", "null"]);
});
