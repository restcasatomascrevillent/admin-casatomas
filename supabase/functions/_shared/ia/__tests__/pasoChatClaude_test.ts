// Tests de Deno de _shared/ia/pasoChatClaude.ts (rondas de chat-facturas y chat-web con Claude).
// Sin red: el SDK real recibe un `fetch` falso.
//   cd supabase/functions && deno test --node-modules-dir=none --allow-env _shared/ia/__tests__/pasoChatClaude_test.ts
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { crearPasoClaude, ErrorClaudeRepetible, traducirMensajes } from "../pasoChatClaude.ts";
import { TOOLS } from "../../../chat-facturas/herramientas.ts";

// deno-lint-ignore no-explicit-any
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function fetchFalso(respuestas: Array<{ status?: number; cuerpo: Json }>) {
  const peticiones: Json[] = [];
  const f = (async (_e: RequestInfo | URL, init?: RequestInit) => {
    peticiones.push(JSON.parse(String(init?.body ?? "{}")));
    const r = respuestas[Math.min(peticiones.length - 1, respuestas.length - 1)];
    return new Response(JSON.stringify(r.cuerpo), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, peticiones };
}
const mensaje = (content: Json[], stop_reason = "end_turn", model = "claude-opus-5-5") => ({
  id: "msg_1", type: "message", role: "assistant", model, content, stop_reason, stop_sequence: null,
  usage: { input_tokens: 300, output_tokens: 50, cache_read_input_tokens: 1200, cache_creation_input_tokens: 0 },
});
const ENV = { IA_PROVEEDOR_CHAT_FACTURAS: "anthropic", ANTHROPIC_API_KEY_CHAT: "sk-ant-chat" };

Deno.test("sin interruptor (o sin clave) no hay paso de Claude", () => {
  assertEquals(crearPasoClaude("chat-facturas", { env: () => undefined }), null);
  const avisos: string[] = [];
  assertEquals(crearPasoClaude("chat-web", { env: (n) => (n === "IA_PROVEEDOR_CHAT_WEB" ? "anthropic" : undefined), avisar: (m) => avisos.push(m) }), null);
  assert(avisos[0].includes("se usa OpenAI"));
});

Deno.test("traducción: system arriba (el primero cacheado), historial con tool_calls y resultados juntos", () => {
  const t = traducirMensajes([
    { role: "system", content: "PROMPT FIJO" },
    { role: "user", content: "¿gasto de octubre?" },
    { role: "assistant", content: null, tool_calls: [
      { id: "hist_0_0", type: "function", function: { name: "resumen_periodo", arguments: '{"desde":"2026-10-01"}' } },
      { id: "hist_0_1", type: "function", function: { name: "ranking", arguments: "no-json" } },
    ] },
    { role: "tool", tool_call_id: "hist_0_0", content: '{"proveedores":["A"]}' },
    { role: "tool", tool_call_id: "hist_0_1", content: "" },
    { role: "assistant", content: "Gastaste 10 €." },
    { role: "system", content: "FECHA: hoy es 2026-12-17." },
    { role: "user", content: "¿y en noviembre?" },
  ]);
  assertEquals(t.sistema.map((b) => b.text), ["PROMPT FIJO", "FECHA: hoy es 2026-12-17."]);
  assertEquals(t.sistema[0].cache_control, { type: "ephemeral" });
  assertEquals(t.sistema[1].cache_control, undefined);
  assertEquals(t.mensajes.map((m) => m.role), ["user", "assistant", "user", "assistant", "user"]);
  const usos = t.mensajes[1].content as Json[];
  assertEquals(usos.map((b) => [b.type, b.id, b.input]), [["tool_use", "hist_0_0", { desde: "2026-10-01" }], ["tool_use", "hist_0_1", {}]]);
  const resultados = t.mensajes[2].content as Json[];
  assertEquals(resultados.map((b) => [b.type, b.tool_use_id]), [["tool_result", "hist_0_0"], ["tool_result", "hist_0_1"]]);
  assertEquals(resultados[1].content, '""');
});

Deno.test("bucle con una herramienta: tool_use → forma de OpenAI, y el content de Claude se reenvía entero", async () => {
  const { f, peticiones } = fetchFalso([
    { cuerpo: mensaje([
      { type: "thinking", thinking: "", signature: "firma" },
      { type: "tool_use", id: "toolu_1", name: "estadisticas_globales", input: {} },
    ], "tool_use") },
    { cuerpo: mensaje([{ type: "text", text: "Has gastado 100 €." }]) },
  ]);
  const paso = crearPasoClaude("chat-facturas", { env: (n) => (ENV as Json)[n], fetch: f, maxReintentos: 0, margenRazonamiento: 8000 })!;
  assertEquals(paso.modelo, "claude-opus-5-5");
  const mensajes: Json[] = [{ role: "system", content: "PROMPT" }, { role: "user", content: "¿cuánto he gastado?" }];

  const r1 = await paso({ mensajes, herramientas: TOOLS, sinHerramientas: false, maxTokensTexto: 800 });
  assertEquals(r1.msg.content, null);
  assertEquals(r1.msg.tool_calls, [{ id: "toolu_1", type: "function", function: { name: "estadisticas_globales", arguments: "{}" } }]);
  assertEquals(r1.usage.cache_read_input_tokens, 1200);
  const p1 = peticiones[0];
  assertEquals(p1.model, "claude-opus-5-5");
  assertEquals(p1.max_tokens, 8800);
  assertEquals(p1.output_config, { effort: "medium" });
  assertEquals(p1.tool_choice, { type: "auto" });
  assertEquals(p1.tools.length, TOOLS.length);
  assertEquals(p1.tools[0].name, (TOOLS[0] as Json).function.name);
  assertEquals(p1.tools[0].strict, undefined);
  assertEquals(p1.temperature, undefined);

  mensajes.push(r1.msg, { role: "tool", tool_call_id: "toolu_1", content: '{"gasto_total":100}' });
  const r2 = await paso({ mensajes, herramientas: TOOLS, sinHerramientas: true, maxTokensTexto: 800 });
  assertEquals(r2.msg.content, "Has gastado 100 €.");
  const p2 = peticiones[1];
  assertEquals(p2.tool_choice, { type: "none" });
  // El turno de Claude va tal cual (razonamiento incluido) y el resultado con su id.
  assertEquals(p2.messages[1].content[0].type, "thinking");
  assertEquals(p2.messages[1].content[1].id, "toolu_1");
  assertEquals(p2.messages[2].content[0], { type: "tool_result", tool_use_id: "toolu_1", content: '{"gasto_total":100}' });
});

Deno.test("429 y refusal se marcan para repetir con OpenAI; un 400 no", async () => {
  const env = (n: string) => (ENV as Json)[n];
  const pedir = { mensajes: [{ role: "user", content: "hola" }], herramientas: TOOLS, sinHerramientas: false, maxTokensTexto: 800 };
  const a = fetchFalso([{ status: 429, cuerpo: { type: "error", error: { type: "rate_limit_error", message: "lento" } } }]);
  await assertRejects(() => crearPasoClaude("chat-facturas", { env, fetch: a.f, maxReintentos: 0 })!(pedir), ErrorClaudeRepetible);
  const b = fetchFalso([{ cuerpo: { ...mensaje([]), stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber" } } }]);
  await assertRejects(() => crearPasoClaude("chat-facturas", { env, fetch: b.f, maxReintentos: 0 })!(pedir), ErrorClaudeRepetible);
  const c = fetchFalso([{ status: 400, cuerpo: { type: "error", error: { type: "invalid_request_error", message: "mal" } } }]);
  const e = await assertRejects(() => crearPasoClaude("chat-facturas", { env, fetch: c.f, maxReintentos: 0 })!(pedir));
  assert(!(e instanceof ErrorClaudeRepetible));
});

Deno.test("chat-web: Haiku 5.5 y max_tokens con su margen; max_tokens con texto devuelve el texto", async () => {
  const { f, peticiones } = fetchFalso([{ cuerpo: mensaje([{ type: "text", text: "Abrimos a las 13:00" }], "max_tokens", "claude-haiku-5-5") }]);
  const paso = crearPasoClaude("chat-web", {
    env: (n) => ({ IA_PROVEEDOR_CHAT_WEB: "anthropic", ANTHROPIC_API_KEY_CHATWEB: "sk-ant-web" } as Json)[n],
    fetch: f, maxReintentos: 0, margenRazonamiento: 2000,
  })!;
  const r = await paso({ mensajes: [{ role: "system", content: "S1" }, { role: "system", content: "S2" }, { role: "user", content: "¿horario?" }], herramientas: [], sinHerramientas: false, maxTokensTexto: 300 });
  assertEquals(r.msg.content, "Abrimos a las 13:00");
  assertEquals(r.msg.tool_calls, undefined);
  assertEquals(peticiones[0].model, "claude-haiku-5-5");
  assertEquals(peticiones[0].max_tokens, 2300);
  assertEquals(peticiones[0].tools, undefined);
});
