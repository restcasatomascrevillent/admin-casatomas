// procesar-dibujo-perimetro · Claude detrás del interruptor (fase 2 IA, 17/12/2026).
// Handler real; Supabase y el SDK de Anthropic simulados.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  handler: null as ((req: Request) => Promise<Response>) | null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  peticionesClaude: [] as Array<Record<string, any>>,
  respuestasClaude: [] as unknown[],
  openai: 0,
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
vi.mock("../_shared/audit-client.ts", () => ({
  conAuditoriaDePeticion: (_n: string, _f: unknown, handler: unknown) => handler,
  clienteConAuditoria: (f: unknown) => f,
}));
vi.mock("../_shared/registrar-uso-ia.ts", () => ({
  AcumuladorUso: class { llamadas = 0; vacio = true; sumar() {} marcarError() {} },
  registrarUso: async () => {},
}));
vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    rpc: async () => ({ data: true, error: null }),
  }),
}));

const ENV: Record<string, string | undefined> = { SUPABASE_URL: "https://ejemplo.supabase.co", SUPABASE_ANON_KEY: "anon" };
const FORMA = {
  walls: [
    { x1: 0, y1: 0, x2: 4, y2: 0, length: 4 },
    { x1: 4, y1: 0, x2: 4, y2: 3, length: 3 },
    { x1: 4, y1: 3, x2: 0, y2: 3, length: 4 },
    { x1: 0, y1: 3, x2: 0, y2: 0, length: 3 },
  ],
  corners: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }],
  perimeter: 14,
  area: 12,
};

beforeAll(() => {
  vi.stubGlobal("Deno", { env: { get: (n: string) => ENV[n] } });
  vi.stubGlobal("fetch", vi.fn(async () => {
    h.openai++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(FORMA) }, finish_reason: "stop" }], usage: {} }));
  }));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  h.peticionesClaude = [];
  h.respuestasClaude = [];
  h.openai = 0;
  delete ENV.IA_PROVEEDOR_PROCESAR_DIBUJO_PERIMETRO;
});

const cargar = async (claveOpenAI: string | undefined) => {
  if (claveOpenAI) ENV.OPENAI_API_KEY = claveOpenAI;
  else delete ENV.OPENAI_API_KEY;
  vi.resetModules();
  await import("../procesar-dibujo-perimetro/index.ts");
};

const procesar = async () => {
  const res = await h.handler!(new Request("https://ejemplo.supabase.co/functions/v1/procesar-dibujo-perimetro", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer jwt" },
    body: JSON.stringify({ points: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 150 }], canvasWidth: 800, canvasHeight: 600, pixelsPerMeter: 50 }),
  }));
  return { status: res.status, body: await res.json() };
};

describe("procesar-dibujo-perimetro · Claude", () => {
  it("con el interruptor: Claude (Sonnet) con esquema, sin clave de OpenAI", async () => {
    ENV.IA_PROVEEDOR_PROCESAR_DIBUJO_PERIMETRO = "anthropic";
    ENV.ANTHROPIC_API_KEY = "sk-ant-general";
    await cargar(undefined);
    h.respuestasClaude = [{
      id: "msg", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "end_turn", stop_sequence: null,
      content: [{ type: "text", text: JSON.stringify(FORMA) }], usage: { input_tokens: 10, output_tokens: 10 },
    }];
    const r = await procesar();
    expect(h.openai).toBe(0);
    const p = h.peticionesClaude[0];
    expect(p.model).toBe("claude-sonnet-5-5");
    expect(p.system).toMatch(/^Eres un experto en arquitectura/);
    expect(p.messages[0].content).toMatch(/Los puntos están en metros/);
    expect(p.output_config.format.schema.properties.walls.type).toBe("array");
    expect(r.body).toMatchObject({ perimeter: 14, area: 12 });
    expect(r.body.walls[0]).toEqual({ x1: 0, y1: 0, x2: 200, y2: 0, lengthMeters: 4 });
  });

  it("sin el interruptor va por OpenAI como siempre", async () => {
    ENV.ANTHROPIC_API_KEY = "sk-ant-general";
    await cargar("sk-prueba");
    const r = await procesar();
    expect(h.peticionesClaude).toEqual([]);
    expect(h.openai).toBe(1);
    expect(r.body).toMatchObject({ perimeter: 14, area: 12 });
  });
});
