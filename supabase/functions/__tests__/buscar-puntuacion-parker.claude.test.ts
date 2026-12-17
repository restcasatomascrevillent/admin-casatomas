// buscar-puntuacion-parker · Claude detrás del interruptor (fase 2 IA, 17/12/2026).
// Handler real; Supabase, la página de la fuente y el SDK de Anthropic simulados.
// Con IA_PROVEEDOR_BUSCAR_PUNTUACION_PARKER=anthropic la búsqueda va a Claude
// (web_search, sin salida estructurada). Los sitios consultados salen de los
// resultados de búsqueda y las citas de Claude (RespuestaClaude.fuentes), y
// la nota solo queda «verificada» si la URL es de uno de ellos y se ve en la página.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  handler: null as ((req: Request) => Promise<Response>) | null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  peticionesClaude: [] as Array<Record<string, any>>,
  respuestasClaude: [] as unknown[],
  openai: 0,
  paginas: 0,
}));

vi.mock("npm:@anthropic-ai/sdk@1.20.0", () => {
  class APIError extends Error {
    status?: number;
  }
  return {
    default: class Anthropic {
      static APIError = APIError;
      messages = {
        create: async (p: Record<string, unknown>) => {
          h.peticionesClaude.push(p);
          return h.respuestasClaude.shift();
        },
      };
    },
  };
});
vi.mock("https://deno.land/std@0.168.0/http/server.ts", () => ({ serve: (fn: (r: Request) => Promise<Response>) => { h.handler = fn; } }));
vi.mock("../_shared/audit-client.ts", () => ({ conAuditoriaDePeticion: (_n: string, _f: unknown, handler: unknown) => handler }));
vi.mock("../_shared/registrar-uso-ia.ts", () => ({
  AcumuladorUso: class { llamadas = 0; vacio = true; sumar() {} marcarError() {} },
  registrarUso: async () => {},
}));
vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({
  createClient: () => {
    const consulta = { select: () => consulta, eq: () => consulta, is: () => consulta, limit: () => Promise.resolve({ data: [], error: null }) };
    return {
      auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
      rpc: async () => ({ data: true, error: null }),
      from: () => consulta,
    };
  },
}));

const ENV: Record<string, string | undefined> = { SUPABASE_URL: "https://ejemplo.supabase.co", SUPABASE_ANON_KEY: "anon" };
const IA_BUENA = {
  encontrada: true, motivo: null, vino_evaluado: "Aalto 2021", anada_evaluada: 2021, sin_anada: false,
  puntos_texto: "94", puntos_min: 94, puntos_max: 94, provisional: false, entidad: "Robert Parker Wine Advocate",
  critico: "Luis Gutiérrez", fecha_valoracion: "2024-06", fuente_nombre: "Vin Chicago",
  fuente_url: "https://www.vinchicago.com/aalto-2021", cita: "Wine Advocate 94", discrepancias: [], notas: null,
};
const mensaje = (content: unknown[], extra: Record<string, unknown> = {}) => ({
  id: "msg", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 100, output_tokens: 20, server_tool_use: { web_search_requests: 3 } }, ...extra,
});

beforeAll(() => {
  vi.stubGlobal("Deno", { env: { get: (n: string) => ENV[n] } });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).endsWith("/v1/responses")) {
      h.openai++;
      return new Response(JSON.stringify({
        output: [
          { type: "web_search_call", action: { sources: [{ url: "https://www.vinchicago.com/aalto-2021" }] } },
          { type: "message", content: [{ type: "output_text", text: JSON.stringify(IA_BUENA) }] },
        ],
        usage: { input_tokens: 1, output_tokens: 1 },
      }));
    }
    h.paginas++;
    return new Response("<h1>Aalto 2021</h1><p>Robert Parker's Wine Advocate: 94 points</p>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  h.peticionesClaude = [];
  h.respuestasClaude = [];
  h.openai = 0;
  h.paginas = 0;
  delete ENV.IA_PROVEEDOR_BUSCAR_PUNTUACION_PARKER;
});

// La clave de OpenAI se lee al cargar el módulo: se recarga con o sin ella.
const cargar = async (claveOpenAI: string | undefined) => {
  if (claveOpenAI) ENV.OPENAI_API_KEY = claveOpenAI;
  else delete ENV.OPENAI_API_KEY;
  vi.resetModules();
  await import("../buscar-puntuacion-parker/index.ts");
};

const buscar = async (cuerpo: Record<string, unknown>) => {
  const res = await h.handler!(new Request("https://ejemplo.supabase.co/functions/v1/buscar-puntuacion-parker", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer jwt" },
    body: JSON.stringify(cuerpo),
  }));
  return { status: res.status, body: await res.json() };
};

describe("buscar-puntuacion-parker · Claude", () => {
  it("con el interruptor: busca con Claude (sin clave de OpenAI) y verifica en la página", async () => {
    ENV.IA_PROVEEDOR_BUSCAR_PUNTUACION_PARKER = "anthropic";
    ENV.ANTHROPIC_API_KEY = "sk-ant-general";
    await cargar(undefined);
    h.respuestasClaude = [
      mensaje([
        { type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: "Aalto 2021 Wine Advocate" } },
        { type: "web_search_tool_result", tool_use_id: "srv_1", content: [] },
        { type: "text", text: JSON.stringify(IA_BUENA) },
      ]),
    ];
    const r = await buscar({ nombre: "Aalto 2021", anada: 2021 });
    expect(h.openai).toBe(0);
    expect(h.peticionesClaude).toHaveLength(1);
    const p = h.peticionesClaude[0];
    expect(p.model).toBe("claude-opus-5-5");
    expect(p.tools).toEqual([expect.objectContaining({ type: "web_search_20260318", max_uses: 5 })]);
    expect(p.output_config.format).toBeUndefined();
    expect(p.system).toMatch(/Robert Parker/);
    expect(p.messages[0].content).toMatch(/Añada: 2021/);
    expect(r.body).toMatchObject({ ok: true, desde_cache: false });
    expect(r.body.resultado).toMatchObject({ estado: "verificada", puntos_texto: "94", comprobado_en_pagina: true });
    expect(h.paginas).toBe(1);
  });

  it("URL de un sitio que Claude consultó (resultado de búsqueda o cita): verificada tras ver la página", async () => {
    ENV.IA_PROVEEDOR_BUSCAR_PUNTUACION_PARKER = "anthropic";
    ENV.ANTHROPIC_API_KEY = "sk-ant-general";
    await cargar(undefined);
    h.respuestasClaude = [
      mensaje([
        { type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: "Aalto 2021 Wine Advocate" } },
        {
          type: "web_search_tool_result",
          tool_use_id: "srv_1",
          content: [{ type: "web_search_result", url: "https://www.robertparker.com/x", title: "RP", encrypted_content: "x", page_age: null }],
        },
        {
          type: "text",
          text: JSON.stringify(IA_BUENA),
          citations: [{ type: "web_search_result_location", url: "https://www.vinchicago.com/aalto-2021", title: "VC", cited_text: "94", encrypted_index: "i" }],
        },
      ]),
    ];
    const r = await buscar({ nombre: "Aalto 2021", anada: 2021 });
    expect(r.body.resultado).toMatchObject({ estado: "verificada", puntos_texto: "94", comprobado_en_pagina: true });
    expect(h.paginas).toBe(1);
  });

  it("URL de un sitio que Claude NO consultó: se queda en revisión aunque la página la muestre (igual que OpenAI)", async () => {
    ENV.IA_PROVEEDOR_BUSCAR_PUNTUACION_PARKER = "anthropic";
    ENV.ANTHROPIC_API_KEY = "sk-ant-general";
    await cargar(undefined);
    h.respuestasClaude = [
      mensaje([
        { type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: "Aalto 2021 Wine Advocate" } },
        {
          type: "web_search_tool_result",
          tool_use_id: "srv_1",
          content: [{ type: "web_search_result", url: "https://www.robertparker.com/x", title: "RP", encrypted_content: "x", page_age: null }],
        },
        { type: "text", text: JSON.stringify(IA_BUENA) },
      ]),
    ];
    const r = await buscar({ nombre: "Aalto 2021", anada: 2021 });
    expect(r.body.resultado.estado).toBe("revision");
    expect(r.body.resultado.notas).toMatch(/no es de un sitio consultado/);
  });

  it("si Claude devuelve algo que no es JSON: «fallida» sin romper", async () => {
    ENV.IA_PROVEEDOR_BUSCAR_PUNTUACION_PARKER = "anthropic";
    ENV.ANTHROPIC_API_KEY = "sk-ant-general";
    await cargar(undefined);
    h.respuestasClaude = [mensaje([{ type: "text", text: "No lo he encontrado." }])];
    const r = await buscar({ nombre: "Aalto 2021", anada: 2021 });
    expect(r.status).toBe(500);
    expect(r.body.resultado).toMatchObject({ estado: "fallida", motivo: "busqueda_fallida" });
  });

  it("sin el interruptor va por OpenAI como siempre", async () => {
    ENV.ANTHROPIC_API_KEY = "sk-ant-general";
    await cargar("sk-prueba");
    const r = await buscar({ nombre: "Aalto 2021", anada: 2021 });
    expect(h.peticionesClaude).toEqual([]);
    expect(h.openai).toBe(1);
    expect(r.body.resultado).toMatchObject({ estado: "verificada", puntos_texto: "94" });
  });
});
