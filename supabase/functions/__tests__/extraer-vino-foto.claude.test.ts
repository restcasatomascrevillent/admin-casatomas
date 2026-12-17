// extraer-vino-foto · Claude detrás del interruptor (fase 2 IA, 17/12/2026).
// Handler real; Supabase simulado y el SDK de Anthropic sustituido por uno
// falso que guarda las peticiones. Con IA_PROVEEDOR_EXTRAER_VINO_FOTO=anthropic
// las tres llamadas (lectura con foto, búsqueda web y precio) van a Claude sin
// necesitar la clave de OpenAI; sin el interruptor, todo sigue por OpenAI.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  handler: null as ((req: Request) => Promise<Response>) | null,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  peticionesClaude: [] as Array<Record<string, any>>,
  respuestasClaude: [] as unknown[],
  openai: [] as string[],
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
    from: () => ({ select: () => ({ limit: async () => ({ data: [], error: null }) }) }),
  }),
}));

const ENV: Record<string, string | undefined> = { SUPABASE_URL: "https://ejemplo.supabase.co", SUPABASE_ANON_KEY: "anon" };
const LECTURA = {
  nombre: "Pazo Señoráns 2023", categoria: null, descripcion: null, ingredientes: "Albariño", denominacion_origen: "D.O. Rías Baixas",
  ubicacion_region: "Galicia", ubicacion_pais: "España", contiene_sulfitos: true, recorte: { x: 0.1, y: 0.1, w: 0.5, h: 0.8 },
  bodega: "Pazo Señoráns", cuvee: null, anada: 2023, sin_anada: false, identificacion_ambigua: false, motivo_ambiguedad: null, puntuaciones_etiqueta: [],
};
const FICHA = {
  ficha_encontrada: true,
  descripcion: "Elaboración: fermentado en depósito de acero y criado sobre lías finas. · Cata: nariz de fruta blanca y flores; boca fresca y salina. · Maridaje: marisco y pescados.",
  ingredientes: "Albariño", denominacion_origen: "D.O. Rías Baixas", ubicacion_region: "Meis, Pontevedra",
  ofertas: [{ tienda: "Tienda A", url: "https://tienda-a.es/pazo", precio: 18, formato_cl: 75 }, { tienda: "Tienda B", url: "https://tienda-b.es/pazo", precio: 20, formato_cl: 75 }],
};
const mensaje = (content: unknown[], extra: Record<string, unknown> = {}) => ({
  id: "msg", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 100, output_tokens: 20 }, ...extra,
});
const texto = (v: unknown) => ({ type: "text", text: JSON.stringify(v) });
const resultado = (url: string) => ({ type: "web_search_result", url, title: "t", encrypted_content: "x", page_age: null });

beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: (n: string) => ENV[n] } });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    h.openai.push(String(url));
    if (String(url).endsWith("/v1/responses")) {
      return new Response(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ ficha_encontrada: false, ofertas: [] }) }] }] }));
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(LECTURA) } }] }));
  }));
});
// La clave de OpenAI se lee al cargar el módulo: se recarga con o sin ella.
const cargar = async (claveOpenAI: string | undefined) => {
  if (claveOpenAI) ENV.OPENAI_API_KEY = claveOpenAI;
  else delete ENV.OPENAI_API_KEY;
  vi.resetModules();
  await import("../extraer-vino-foto/index.ts");
};
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  h.peticionesClaude = [];
  h.respuestasClaude = [];
  h.openai = [];
  delete ENV.IA_PROVEEDOR_EXTRAER_VINO_FOTO;
  delete ENV.ANTHROPIC_API_KEY_VINOS;
});

const leer = async () => {
  const res = await h.handler!(new Request("https://ejemplo.supabase.co/functions/v1/extraer-vino-foto", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer jwt" },
    body: JSON.stringify({ imagen: "data:image/jpeg;base64,AAAA" }),
  }));
  return { status: res.status, body: await res.json() };
};

describe("extraer-vino-foto · Claude", () => {
  it("con el interruptor en anthropic: lectura, búsqueda y precio con Claude, sin clave de OpenAI", async () => {
    ENV.IA_PROVEEDOR_EXTRAER_VINO_FOTO = "anthropic";
    ENV.ANTHROPIC_API_KEY_VINOS = "sk-ant-vinos";
    await cargar(undefined);
    h.respuestasClaude = [
      mensaje([texto(LECTURA)]),
      mensaje(
        [
          { type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: "Pazo Señoráns 2023 precio" } },
          { type: "web_search_tool_result", tool_use_id: "srv_1", content: [resultado("https://tienda-a.es/pazo"), resultado("https://tienda-b.es/pazo")] },
          { type: "text", text: `Aquí está:\n${JSON.stringify(FICHA)}` },
        ],
        { usage: { input_tokens: 500, output_tokens: 200, server_tool_use: { web_search_requests: 2 } } },
      ),
      mensaje([texto({ precio_sugerido: 52.3, precio_razon: "Tienda ~19 € × 2,7" })]),
    ];

    const r = await leer();
    expect(r.status).toBe(200);
    expect(h.openai).toEqual([]);
    expect(h.peticionesClaude).toHaveLength(3);
    const [lectura, busqueda, precio] = h.peticionesClaude;
    expect(lectura.model).toBe("claude-opus-5-5");
    expect(lectura.output_config.format.type).toBe("json_schema");
    expect(lectura.messages[0].content).toContainEqual({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } });
    expect(busqueda.tools).toEqual([expect.objectContaining({ type: "web_search_20260318", max_uses: 5, user_location: { type: "approximate", country: "ES" } })]);
    expect(busqueda.output_config.format).toBeUndefined();
    expect(busqueda.messages[0].content).toMatch(/Devuelve SOLO un objeto JSON/);
    expect(precio.output_config.format.type).toBe("json_schema");

    expect(r.body.ok).toBe(true);
    expect(r.body.vino).toMatchObject({
      nombre: "Pazo Señoráns 2023",
      anada: 2023,
      precio_mercado: 19,
      descripcion: FICHA.descripcion,
      ubicacion_region: "Meis, Pontevedra",
      precio_sugerido: 52.5,
      precio_razon: "Tienda ~19 € × 2,7",
    });
    expect(r.body.vino.precio_mercado_fuentes).toHaveLength(2);
  });

  it("las ofertas se filtran por los sitios que Claude consultó (resultados y citas), como con OpenAI", async () => {
    ENV.IA_PROVEEDOR_EXTRAER_VINO_FOTO = "anthropic";
    ENV.ANTHROPIC_API_KEY_VINOS = "sk-ant-vinos";
    await cargar(undefined);
    const ficha = { ...FICHA, ofertas: [...FICHA.ofertas, { tienda: "Inventada", url: "https://no-consultada.es/pazo", precio: 90, formato_cl: 75 }] };
    h.respuestasClaude = [
      mensaje([texto(LECTURA)]),
      mensaje(
        [
          { type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: "Pazo Señoráns 2023 precio" } },
          {
            type: "web_search_tool_result",
            tool_use_id: "srv_1",
            content: [{ type: "web_search_result", url: "https://www.tienda-a.es/pazo", title: "A", encrypted_content: "x", page_age: null }],
          },
          {
            type: "text",
            text: JSON.stringify(ficha),
            citations: [{ type: "web_search_result_location", url: "https://tienda-b.es/otra", title: "B", cited_text: "20 €", encrypted_index: "i" }],
          },
        ],
        { usage: { input_tokens: 500, output_tokens: 200, server_tool_use: { web_search_requests: 1 } } },
      ),
      mensaje([texto({ precio_sugerido: 52.3, precio_razon: "Tienda ~19 € × 2,7" })]),
    ];

    const r = await leer();
    expect(r.status).toBe(200);
    expect(r.body.vino.precio_mercado).toBe(19);
    expect(r.body.vino.precio_mercado_fuentes.map((f: { url: string }) => f.url).sort()).toEqual(["https://tienda-a.es/pazo", "https://tienda-b.es/pazo"]);
  });

  it("sin sitios consultados (fuentes vacías) se descartan TODAS las ofertas; la ficha se conserva", async () => {
    ENV.IA_PROVEEDOR_EXTRAER_VINO_FOTO = "anthropic";
    ENV.ANTHROPIC_API_KEY_VINOS = "sk-ant-vinos";
    await cargar(undefined);
    h.respuestasClaude = [
      mensaje([texto(LECTURA)]),
      mensaje(
        [
          { type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: "Pazo Señoráns 2023 precio" } },
          { type: "web_search_tool_result", tool_use_id: "srv_1", content: [] },
          { type: "text", text: JSON.stringify(FICHA) },
        ],
        { usage: { input_tokens: 500, output_tokens: 200, server_tool_use: { web_search_requests: 1 } } },
      ),
      mensaje([texto({ precio_sugerido: null, precio_razon: null })]),
    ];
    const r = await leer();
    expect(r.status).toBe(200);
    expect(r.body.vino.precio_mercado).toBeNull();
    expect(r.body.vino.precio_mercado_fuentes ?? []).toEqual([]);
    expect(r.body.vino.descripcion).toBe(FICHA.descripcion);
  });

  it("si la búsqueda con Claude falla, sigue con la lectura", async () => {
    ENV.IA_PROVEEDOR_EXTRAER_VINO_FOTO = "anthropic";
    ENV.ANTHROPIC_API_KEY_VINOS = "sk-ant-vinos";
    await cargar(undefined);
    h.respuestasClaude = [mensaje([texto(LECTURA)]), mensaje([{ type: "text", text: "no he encontrado nada" }])];
    const r = await leer();
    expect(r.body).toMatchObject({ ok: true, vino: { nombre: "Pazo Señoráns 2023", precio_mercado: null, precio_sugerido: null } });
    expect(h.peticionesClaude).toHaveLength(2);
  });

  it("sin el interruptor va por OpenAI como siempre", async () => {
    ENV.ANTHROPIC_API_KEY_VINOS = "sk-ant-vinos";
    await cargar("sk-prueba");
    const r = await leer();
    expect(r.body.ok).toBe(true);
    expect(h.peticionesClaude).toEqual([]);
    expect(h.openai.some((u) => u.endsWith("/chat/completions"))).toBe(true);
    expect(h.openai.some((u) => u.endsWith("/v1/responses"))).toBe(true);
  });

  it("sin interruptor y sin clave de OpenAI sigue exigiéndola", async () => {
    ENV.ANTHROPIC_API_KEY_VINOS = "sk-ant-vinos";
    await cargar(undefined);
    const r = await leer();
    expect(r.status).toBe(500);
    expect(r.body.error).toMatch(/OPENAI_API_KEY/);
  });
});
