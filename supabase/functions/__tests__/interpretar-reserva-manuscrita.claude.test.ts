// interpretar-reserva-manuscrita · Claude detrás del interruptor (fase 2 IA, 17/12/2026).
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
vi.mock("../_shared/audit-client.ts", () => ({ conAuditoriaDePeticion: (_n: string, _f: unknown, handler: unknown) => handler }));
vi.mock("../_shared/registrar-uso-ia.ts", () => ({
  AcumuladorUso: class { llamadas = 0; vacio = true; sumar() {} marcarError() {} },
  registrarUso: async () => {},
}));
vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    rpc: async () => ({ data: true, error: null }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  }),
}));

const ENV: Record<string, string | undefined> = { SUPABASE_URL: "https://ejemplo.supabase.co", SUPABASE_ANON_KEY: "anon" };
const LECTURA = { texto: "Esther 2px salón 13 noviembre 14:15", nombre: "Esther", telefono: null, email: null, comensales: 2, espacio: "salón", fecha: "13 noviembre", dia: 13, mes: 11, anio: null, hora: "14:15", notas: null };

beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: (n: string) => ENV[n] } });
  vi.stubGlobal("fetch", vi.fn(async () => {
    h.openai++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(LECTURA) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
  }));
  await import("../interpretar-reserva-manuscrita/index.ts");
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  h.peticionesClaude = [];
  h.respuestasClaude = [];
  h.openai = 0;
  delete ENV.IA_PROVEEDOR_INTERPRETAR_RESERVA_MANUSCRITA;
  delete ENV.OPENAI_API_KEY;
  ENV.ANTHROPIC_API_KEY = "sk-ant-general";
});

const interpretar = async () => {
  const res = await h.handler!(new Request("https://ejemplo.supabase.co/functions/v1/interpretar-reserva-manuscrita", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer jwt" },
    body: JSON.stringify({ imagen: "data:image/png;base64,AAAA", espacios: ["Salón"], fecha_pagina: "2026-11-10" }),
  }));
  return { status: res.status, body: await res.json() };
};

describe("interpretar-reserva-manuscrita · Claude", () => {
  it("con el interruptor: lee la foto con Claude (Sonnet), sin clave de OpenAI", async () => {
    ENV.IA_PROVEEDOR_INTERPRETAR_RESERVA_MANUSCRITA = "anthropic";
    h.respuestasClaude = [{
      id: "msg", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "end_turn", stop_sequence: null,
      content: [{ type: "text", text: JSON.stringify(LECTURA) }], usage: { input_tokens: 10, output_tokens: 10 },
    }];
    const r = await interpretar();
    expect(h.openai).toBe(0);
    const p = h.peticionesClaude[0];
    expect(p.model).toBe("claude-sonnet-5-5");
    expect(p.system).toMatch(/libro de reservas escrito a mano/);
    expect(p.messages[0].content).toContainEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } });
    expect(p.output_config.format.schema.required).toContain("comensales");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, lectura: { nombre: "Esther", comensales: 2, hora: "14:15" } });
  });

  it("sin el interruptor va por OpenAI (y sin su clave, 500 como siempre)", async () => {
    const sinClave = await interpretar();
    expect(sinClave.status).toBe(500);
    expect(h.peticionesClaude).toEqual([]);
    ENV.OPENAI_API_KEY = "sk-prueba";
    const r = await interpretar();
    expect(h.openai).toBe(1);
    expect(h.peticionesClaude).toEqual([]);
    expect(r.body).toMatchObject({ ok: true, lectura: { nombre: "Esther" } });
  });
});
