// Tests de Deno de analizar-peticion/ia.ts: con IA_PROVEEDOR_ANALIZAR_PETICION=anthropic
// el análisis va por Claude (Haiku 5.5, mismo prompt y esquema) y sin él por la
// llamada de siempre a OpenAI. Sin red: el SDK real recibe un fetch simulado.
//   cd supabase/functions && deno test --node-modules-dir=none --allow-env analizar-peticion/__tests__/ia_test.ts
import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { MODELO_HAIKU } from "../../_shared/ia/config.ts";
import type { AcumuladorUso } from "../../_shared/registrar-uso-ia.ts";
import { analizarConIa, iaConClaude } from "../ia.ts";
import { PROMPT_SISTEMA, type PeticionParaIa } from "../prompt.ts";

// deno-lint-ignore no-explicit-any
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const PETICION = {
  titulo: "No carga el calendario",
  prioridad: "alta",
  modulo: "reservas",
  descripcion: "Al abrir el calendario se queda en blanco",
  ruta: "/reservas",
  dispositivo: null,
  captura_path: null,
} as unknown as PeticionParaIa;
const ANALISIS = { resumen: "r", tipo: "error" };

Deno.test("analizar-peticion con interruptor en anthropic: Claude Haiku y el mismo { texto, modelo }", async () => {
  const vars: Record<string, string> = { IA_PROVEEDOR_ANALIZAR_PETICION: "anthropic", ANTHROPIC_API_KEY: "sk-ant" };
  const peticiones: Json[] = [];
  const registrados: AcumuladorUso[] = [];
  let openai = 0;
  const r = await analizarConIa(PETICION, () => (openai++, Promise.resolve({ texto: "{}", modelo: "gpt" })), { disparador: "peticion:1" }, {
    env: (n) => vars[n],
    maxReintentos: 0,
    registrar: (uso) => (registrados.push(uso), Promise.resolve()),
    fetch: (async (_u: RequestInfo | URL, init?: RequestInit) => {
      peticiones.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({
        id: "m", type: "message", role: "assistant", model: MODELO_HAIKU,
        content: [{ type: "text", text: JSON.stringify(ANALISIS) }],
        stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 900, output_tokens: 300 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch,
  });
  assertEquals(openai, 0);
  assertEquals(JSON.parse(r.texto), ANALISIS);
  assertEquals(r.modelo, MODELO_HAIKU);
  const body = peticiones[0];
  assertEquals(body.model, MODELO_HAIKU);
  const sistema = typeof body.system === "string" ? body.system : body.system[0].text;
  assertEquals(sistema, PROMPT_SISTEMA);
  assert(body.messages[0].content.includes("No carga el calendario"));
  assertEquals(body.output_config.format.schema.required.includes("prompt_ia"), true);
  assertEquals(body.temperature, undefined);
  assertEquals(registrados.length, 1);
  assertEquals(registrados[0].proveedor, "anthropic");
  assertEquals(iaConClaude((n) => vars[n]), true);
});

Deno.test("analizar-peticion sin interruptor: la llamada de siempre a OpenAI", async () => {
  const vars: Record<string, string> = { ANTHROPIC_API_KEY: "sk-ant" };
  let openai = 0;
  const r = await analizarConIa(PETICION, () => (openai++, Promise.resolve({ texto: "{\"a\":1}", modelo: "gpt-4.1-mini" })), { disparador: "peticion:1" }, {
    env: (n) => vars[n],
    fetch: () => Promise.reject(new Error("no debe llamar a Claude")),
  });
  assertEquals(openai, 1);
  assertEquals(r, { texto: "{\"a\":1}", modelo: "gpt-4.1-mini" });
  assertEquals(iaConClaude((n) => vars[n]), false);
  assertEquals(iaConClaude((n) => ({ IA_PROVEEDOR_ANALIZAR_PETICION: "anthropic" } as Record<string, string>)[n]), false);
});
