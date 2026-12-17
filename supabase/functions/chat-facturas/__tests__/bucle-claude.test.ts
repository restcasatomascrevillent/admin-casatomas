// Interruptor IA_PROVEEDOR_CHAT_FACTURAS=anthropic (17/12/2026): el MISMO bucle
// con cada ronda contestada por Claude (aquí un paso falso con la forma de
// _shared/ia/pasoChatClaude.ts). La traducción real a la API de Claude se prueba en Deno:
// _shared/ia/__tests__/pasoChatClaude_test.ts.
import { describe, expect, it } from "vitest";
import { ejecutarConversacion, MAX_PASOS, type EstadoUso } from "../bucle.ts";
import { ErrorClaudeRepetible, type PasoChatIa, type PeticionPaso } from "../../_shared/ia/pasoChatClaude.ts";

function acumulador(modelo: string) {
  return {
    modelo, llamadas: 0, prompt: 0, completion: 0, estado: "ok",
    sumar(u?: { input_tokens?: number; output_tokens?: number; prompt_tokens?: number; completion_tokens?: number }) {
      this.llamadas++;
      this.prompt += u?.input_tokens ?? u?.prompt_tokens ?? 0;
      this.completion += u?.output_tokens ?? u?.completion_tokens ?? 0;
    },
    marcarError() { this.estado = "error"; },
  };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cualquiera = any;
function estado(modelo: string): EstadoUso {
  const a = acumulador(modelo) as Cualquiera;
  return { usosChat: [a], usoEmbed: acumulador("text-embedding-3-small") as Cualquiera, nuevoAcumuladorChat: (m) => acumulador(m) as Cualquiera };
}
function supabaseFalso() {
  const rpcs: string[] = [];
  return {
    rpcs,
    rpc(fn: string) {
      rpcs.push(fn);
      if (fn === "asociar_pregunta_agente" || fn === "meses_compras_incompletos") return Promise.resolve({ data: [], error: null });
      if (fn === "asociar_termino_agente") return Promise.resolve({ data: null, error: null });
      return Promise.resolve({ data: { total_documentos: 3, gasto_total: 100 }, error: null });
    },
    from() { throw new Error("no se espera lectura de tablas"); },
  };
}
const usoClaude = { input_tokens: 500, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

function pasoFalso(respuestas: Array<Cualquiera | Error>, modelo = "claude-opus-5-5") {
  const peticiones: PeticionPaso[] = [];
  const paso = (async (p: PeticionPaso) => {
    peticiones.push({ ...p, mensajes: [...p.mensajes] });
    const r = respuestas.shift();
    if (!r) throw new Error("ronda de más");
    if (r instanceof Error) throw r;
    return { msg: r, usage: usoClaude, modelo };
  }) as PasoChatIa;
  Object.defineProperty(paso, "modelo", { value: modelo });
  return { paso, peticiones };
}
const fetchProhibido = (() => { throw new Error("no debe llamar a OpenAI"); }) as unknown as typeof fetch;

describe("chat-facturas · bucle con Claude", () => {
  it("una herramienta: Claude la pide, se ejecuta la RPC de siempre y redacta", async () => {
    const sb = supabaseFalso();
    const { paso, peticiones } = pasoFalso([
      { role: "assistant", content: null, tool_calls: [{ id: "toolu_1", type: "function", function: { name: "estadisticas_globales", arguments: "{}" } }], _claude: [] },
      { role: "assistant", content: "Has gastado **100 €**." },
    ]);
    const uso = estado("gpt-4.1-mini");
    const claude = acumulador("claude-opus-5-5") as Cualquiera;
    const r = await ejecutarConversacion({
      supabase: sb, claveOpenAI: "x", mensaje: "¿cuánto he gastado?", modelo: "gpt-4.1-mini", uso,
      fetchImpl: fetchProhibido, hoy: "2026-12-17", ia: { paso, acumulador: claude },
    });
    expect(r.respuesta).toBe("Has gastado **100 €**.");
    expect(r.modelo).toBe("claude-opus-5-5");
    expect(sb.rpcs).toContain("estadisticas_globales_agente");
    expect(peticiones).toHaveLength(2);
    expect(peticiones[0].sinHerramientas).toBe(false);
    expect(peticiones[0].herramientas.length).toBeGreaterThan(5);
    expect(peticiones[0].maxTokensTexto).toBe(800);
    // La segunda ronda lleva el resultado de la herramienta con su id.
    const tool = peticiones[1].mensajes.find((m: Cualquiera) => m.role === "tool");
    expect(tool.tool_call_id).toBe("toolu_1");
    // El consumo va al acumulador de Claude, que queda en usosChat para registrarlo.
    expect(claude.llamadas).toBe(2);
    expect(uso.usosChat).toContain(claude);
    expect((uso.usosChat[0] as Cualquiera).llamadas).toBe(0);
  });

  it("el último paso va sin herramientas (tool_choice none)", async () => {
    const pedir = { role: "assistant", content: null, tool_calls: [{ id: "t", type: "function", function: { name: "estadisticas_globales", arguments: "{}" } }] };
    const respuestas = Array.from({ length: MAX_PASOS - 1 }, (_, i) => ({ ...pedir, tool_calls: [{ ...pedir.tool_calls[0], id: `t${i}` }] }));
    const { paso, peticiones } = pasoFalso([...respuestas, { role: "assistant", content: "Listo." }]);
    const r = await ejecutarConversacion({
      supabase: supabaseFalso(), claveOpenAI: "x", mensaje: "gasto de todo", modelo: "gpt-4.1-mini", uso: estado("gpt-4.1-mini"),
      fetchImpl: fetchProhibido, hoy: "2026-12-17", ia: { paso, acumulador: acumulador("claude-opus-5-5") as Cualquiera },
    });
    expect(r.respuesta).toBe("Listo.");
    expect(peticiones.at(-1)?.sinHerramientas).toBe(true);
  });

  it("si la PRIMERA ronda de Claude no sale (429/5xx/refusal), se repite con OpenAI", async () => {
    const err = Object.assign(new Error("Claude 529: saturado"), { repetirConOpenAI: true });
    const { paso } = pasoFalso([err]);
    const cuerpos: Cualquiera[] = [];
    const f = (async (_u: string, init: RequestInit) => {
      cuerpos.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Con OpenAI." } }], usage: { prompt_tokens: 10, completion_tokens: 2 } }));
    }) as unknown as typeof fetch;
    const uso = estado("gpt-4.1-mini");
    const claude = acumulador("claude-opus-5-5") as Cualquiera;
    const r = await ejecutarConversacion({
      supabase: supabaseFalso(), claveOpenAI: "x", mensaje: "¿cuánto he gastado?", modelo: "gpt-4.1-mini", uso,
      fetchImpl: f, hoy: "2026-12-17", ia: { paso, acumulador: claude },
    });
    expect(r.respuesta).toBe("Con OpenAI.");
    expect(r.modelo).toBe("gpt-4.1-mini");
    expect(cuerpos[0].model).toBe("gpt-4.1-mini");
    expect(claude.estado).toBe("error");
    expect((uso.usosChat[0] as Cualquiera).llamadas).toBe(1);
  });

  it("refusal en la primera ronda: su usage se suma al acumulador de Claude antes de repetir con OpenAI", async () => {
    const usageRefusal = { input_tokens: 700, output_tokens: 15, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const err = new ErrorClaudeRepetible("Claude rechazó la petición (refusal)", "refusal", usageRefusal, "claude-opus-5-5");
    const { paso } = pasoFalso([err]);
    const f = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Con OpenAI." } }], usage: { prompt_tokens: 10, completion_tokens: 2 } }))) as unknown as typeof fetch;
    const uso = estado("gpt-4.1-mini");
    const claude = acumulador("claude-opus-5-5") as Cualquiera;
    const traza = { llamadas: [], herramientas: [] } as Cualquiera;
    const r = await ejecutarConversacion({
      supabase: supabaseFalso(), claveOpenAI: "x", mensaje: "¿cuánto he gastado?", modelo: "gpt-4.1-mini", uso,
      fetchImpl: f, hoy: "2026-12-17", ia: { paso, acumulador: claude }, traza,
    });
    expect(r.respuesta).toBe("Con OpenAI.");
    expect(claude.llamadas).toBe(1);
    expect(claude.prompt).toBe(700);
    expect(claude.completion).toBe(15);
    expect(claude.estado).toBe("error");
    expect(traza.llamadas[0].usage).toEqual(usageRefusal);
  });

  it("tras volver de Claude a OpenAI, el acumulador activo es el de OpenAI (el que hay que marcar si falla)", async () => {
    const err = Object.assign(new Error("Claude 529: saturado"), { repetirConOpenAI: true });
    const { paso } = pasoFalso([err]);
    const f = (async () => new Response("caído", { status: 500 })) as unknown as typeof fetch;
    const uso = estado("gpt-4.1-mini");
    const openai = uso.usosChat[0];
    const claude = acumulador("claude-opus-5-5") as Cualquiera;
    await expect(ejecutarConversacion({
      supabase: supabaseFalso(), claveOpenAI: "x", mensaje: "¿cuánto he gastado?", modelo: "gpt-4.1-mini", uso,
      fetchImpl: f, hoy: "2026-12-17", ia: { paso, acumulador: claude },
    })).rejects.toThrow("OpenAI chat 500");
    // usosChat termina en el de Claude, pero el activo es el de OpenAI.
    expect(uso.usosChat.at(-1)).toBe(claude);
    expect(uso.activo).toBe(openai);
  });

  it("con Claude sin fallos, el activo es el acumulador de Claude", async () => {
    const { paso } = pasoFalso([{ role: "assistant", content: "Hola." }]);
    const uso = estado("gpt-4.1-mini");
    const claude = acumulador("claude-opus-5-5") as Cualquiera;
    await ejecutarConversacion({
      supabase: supabaseFalso(), claveOpenAI: "x", mensaje: "hola", modelo: "gpt-4.1-mini", uso,
      fetchImpl: fetchProhibido, hoy: "2026-12-17", ia: { paso, acumulador: claude },
    });
    expect(uso.activo).toBe(claude);
  });

  it("un fallo de Claude a mitad de la conversación NO se repite con OpenAI", async () => {
    const err = Object.assign(new Error("Claude 500: caído"), { repetirConOpenAI: true });
    const { paso } = pasoFalso([
      { role: "assistant", content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "estadisticas_globales", arguments: "{}" } }] },
      err,
    ]);
    await expect(ejecutarConversacion({
      supabase: supabaseFalso(), claveOpenAI: "x", mensaje: "¿cuánto he gastado?", modelo: "gpt-4.1-mini", uso: estado("gpt-4.1-mini"),
      fetchImpl: fetchProhibido, hoy: "2026-12-17", ia: { paso, acumulador: acumulador("claude-opus-5-5") as Cualquiera },
    })).rejects.toThrow("Claude 500");
  });

  it("sin `ia` todo va por OpenAI como siempre", async () => {
    let llamadas = 0;
    const f = (async () => {
      llamadas++;
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "OpenAI." } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    }) as unknown as typeof fetch;
    const r = await ejecutarConversacion({
      supabase: supabaseFalso(), claveOpenAI: "x", mensaje: "hola, ¿cuánto he gastado?", modelo: "gpt-4.1-mini", uso: estado("gpt-4.1-mini"),
      fetchImpl: f, hoy: "2026-12-17", ia: null,
    });
    expect(r.respuesta).toBe("OpenAI.");
    expect(llamadas).toBe(1);
  });
});
