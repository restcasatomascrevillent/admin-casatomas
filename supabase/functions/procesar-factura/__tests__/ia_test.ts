// Tests de Deno del interruptor OpenAI/Claude del OCR (procesar-factura/ia.ts).
// Sin red: un único `fetch` falso atiende a OpenAI y al SDK de Anthropic.
//   cd supabase/functions && deno test --node-modules-dir=none --allow-env procesar-factura/__tests__/ia_test.ts
import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { crearViaIaOcr } from "../ia.ts";
import { bloqueContenido, crearClienteOpenAI, type UsoLlamada } from "../openai.ts";
import { configModelo } from "../modelo.ts";
import { RECUENTO_FILAS_SCHEMA, VERIFICACION_PIE_SCHEMA } from "../esquema.ts";

// deno-lint-ignore no-explicit-any
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const PIE = {
  ultimo_texto_visible: "TOTAL 110,00", fila_total_impresa: true, total_citado: "110,00",
  base_imponible_citada: "100,00", cuota_iva_citada: "10,00", motivo: "",
};

function montar(vars: Record<string, string>, claude: Json, status = 200) {
  const anthropic: Json[] = [];
  const openai: Json[] = [];
  const f = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (url.includes("anthropic")) {
      anthropic.push(body);
      return new Response(JSON.stringify(claude), { status, headers: { "content-type": "application/json" } });
    }
    openai.push(body);
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(PIE) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 10 },
    }), { status: 200 });
  }) as typeof fetch;
  const usos: UsoLlamada[] = [];
  const avisos: string[] = [];
  const cliente = crearClienteOpenAI({
    apiKey: "sk-openai",
    config: configModelo({}),
    fetch: f,
    alUsar: (u) => usos.push(u),
    ia: crearViaIaOcr("procesar-factura", { env: (n) => vars[n], fetch: f, maxReintentos: 0, avisar: (m) => avisos.push(m) }),
  });
  return { cliente, anthropic, openai, usos, avisos };
}

const mensajeClaude = (datos: unknown) => ({
  id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-5",
  content: [{ type: "text", text: JSON.stringify(datos) }],
  stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0 },
});

const CON_CLAUDE = { IA_PROVEEDOR_PROCESAR_FACTURA: "anthropic", ANTHROPIC_API_KEY_OCR: "sk-ant-ocr" };
const PNG = bloqueContenido("iVBORw0KGgo=", "image/png", "f.png", "original");

Deno.test("OCR sin interruptor: verificarPie va por OpenAI como siempre", async () => {
  const m = montar({ ANTHROPIC_API_KEY_OCR: "sk-ant-ocr" }, mensajeClaude(PIE));
  const v = await m.cliente.verificarPie(PNG);
  assertEquals(v?.fila_total_impresa, true);
  assertEquals(m.anthropic.length, 0);
  assertEquals(m.openai.length, 1);
  assertEquals(m.openai[0].response_format.json_schema, VERIFICACION_PIE_SCHEMA);
  assertEquals(m.usos[0].proveedor, undefined);
});

Deno.test("OCR con Claude: mismo prompt y esquema, imagen convertida, coste y ia_uso de Anthropic", async () => {
  const m = montar(CON_CLAUDE, mensajeClaude(PIE));
  const v = await m.cliente.verificarPie(PNG);
  assertEquals(v, PIE);
  assertEquals(m.openai.length, 0);
  assertEquals(m.anthropic.length, 1);
  const p = m.anthropic[0];
  assertEquals(p.model, "claude-sonnet-5-5");
  assertEquals(p.max_tokens, 4000);
  assertEquals(p.output_config.format.type, "json_schema");
  assertEquals(Object.keys(p.output_config.format.schema.properties), Object.keys(VERIFICACION_PIE_SCHEMA.schema.properties));
  assertEquals(p.messages[0].content[0].type, "image");
  assertEquals(p.messages[0].content[0].source.media_type, "image/png");
  assertEquals(p.messages[0].content[1].type, "text");
  assert(JSON.stringify(p.system).length > 50, "el prompt de sistema del pie llega a Claude");
  // ia_uso: una fila de Claude con el disparador de la etapa.
  assertEquals(m.usos.length, 1);
  assertEquals(m.usos[0].proveedor, "anthropic");
  assertEquals(m.usos[0].etapa, "pie");
  assertEquals(m.usos[0].modelo, "claude-sonnet-5-5");
  assertEquals(m.usos[0].usage.cache_read_input_tokens, 2000);
  // Coste por pieza (ocr_trabajos): 1000·2 + 2000·0,1 + 100·10 = 3.200 $/M.
  assertEquals(m.cliente.uso.llamadas, 1);
  assertEquals(m.cliente.uso.tokensEntrada, 3000);
  assertEquals(m.cliente.uso.costeUsd, 0.0032);
});

Deno.test("OCR con Claude: PDF como documento y extracción con el esquema del contador", async () => {
  const recuento = { filas_tabla: 12, filas_por_bloque: [12], motivo: "" };
  const m = montar(CON_CLAUDE, mensajeClaude(recuento));
  const pdf = bloqueContenido("JVBERi0x", "application/pdf", "f.pdf", "original");
  const r = await m.cliente.contarFilas(pdf);
  assertEquals(r?.filas_tabla, 12);
  assertEquals(m.anthropic[0].messages[0].content[0].type, "document");
  assertEquals(Object.keys(m.anthropic[0].output_config.format.schema.properties), Object.keys(RECUENTO_FILAS_SCHEMA.schema.properties));
});

Deno.test("OCR con Claude: HEIC no lo admite Claude → esa lectura va por OpenAI", async () => {
  const m = montar(CON_CLAUDE, mensajeClaude(PIE));
  const heic = bloqueContenido("AAAA", "image/heic", "f.heic", "original");
  const v = await m.cliente.verificarPie(heic);
  assertEquals(v?.fila_total_impresa, true);
  assertEquals(m.anthropic.length, 0);
  assertEquals(m.openai.length, 1);
  assert(m.avisos.some((a) => a.includes("va por OpenAI")));
});

Deno.test("OCR con Claude: un 400 por el esquema se repite con OpenAI y queda la fila de Claude en error", async () => {
  const m = montar(CON_CLAUDE, { type: "error", error: { type: "invalid_request_error", message: "output_config.format.schema: Schema is too complex" } }, 400);
  const v = await m.cliente.llamarVision([{ role: "system", content: "x" }, { role: "user", content: [PNG, { type: "text", text: "lee" }] }]);
  assertEquals((v as Json).fila_total_impresa, true); // la respuesta (falsa) de OpenAI
  assertEquals(m.openai.length, 1);
  assertEquals(m.anthropic[0].max_tokens, 32000);
  assert(m.usos.some((u) => u.proveedor === "anthropic" && u.error === true));
});
