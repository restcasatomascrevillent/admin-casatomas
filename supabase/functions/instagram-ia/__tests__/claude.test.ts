// @vitest-environment node
/**
 * instagram-ia con Claude detrás del interruptor (fase 2 IA, 17/12/2026).
 * Sin red: Supabase simulado con un fetch falso y el SDK de Anthropic
 * sustituido por uno que guarda las peticiones. Con IA_PROVEEDOR_INSTAGRAM_IA=
 * anthropic los textos y la descripción de la foto van a Claude sin necesitar
 * la clave de OpenAI; sin el interruptor, todo sigue por OpenAI.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  peticiones: [] as Array<Record<string, any>>,
  respuestas: [] as unknown[],
}));

vi.mock("https://esm.sh/@supabase/supabase-js@2.57.4", () => ({ createClient: vi.fn() }));
vi.mock("npm:@anthropic-ai/sdk@1.20.0", () => {
  class APIError extends Error {
    status?: number;
  }
  return {
    default: class Anthropic {
      static APIError = APIError;
      messages = {
        create: async (p: Record<string, unknown>) => {
          h.peticiones.push(p);
          return h.respuestas.shift();
        },
      };
    },
  };
});

import { claudeDeInstagram, manejarIA, OPENAI } from "../ia.ts";
import { describirFoto } from "../vision.ts";
import { olvidarSecretos } from "../../_shared/instagram/secretos.ts";
import { AcumuladorUso, type OpcionesRegistro } from "../../_shared/registrar-uso-ia.ts";

const SB = "https://sfonaclosuafvlhutkon.supabase.co";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c3VhcmlvLTEifQ.firmaSecretaDelUsuario123";
const USUARIO = "11111111-1111-4111-8111-111111111111";
const ENV_CLAUDE = { SUPABASE_URL: SB, SUPABASE_ANON_KEY: "clave-publica", IA_PROVEEDOR_INSTAGRAM_IA: "anthropic", ANTHROPIC_API_KEY: "sk-ant-de-pruebas-0123456789" };
const GUIA = { version: 3, guia: "Cálido, familiar y honesto. Sin emoji.", hashtags_base: ["#CasaTomás", "#Crevillent"], ctas: ["Reservar mesa", "Ver carta"] };

const resp = (estado: number, cuerpo: unknown, cab: Record<string, string> = {}) =>
  new Response(cuerpo === null ? null : JSON.stringify(cuerpo), { status: estado, headers: { "Content-Type": "application/json", ...cab } });

function falso() {
  const openai: string[] = [];
  const f = vi.fn(async (entrada: string | URL | Request, init: RequestInit = {}) => {
    const url = String(entrada);
    const metodo = (init.method ?? "GET").toUpperCase();
    if (url === `${SB}/auth/v1/user`) return resp(200, { id: USUARIO });
    if (url === `${SB}/rest/v1/rpc/can_edit_section` || url === `${SB}/rest/v1/rpc/can_read_section`) return resp(200, true);
    if (url === `${SB}/rest/v1/rpc/instagram_ia_reservar_cupo`) return resp(200, { ok: true, usadas: 1, cupo: 100 });
    if (url.startsWith(`${SB}/rest/v1/rpc/instagram_que_funciona`)) return resp(404, { message: "no existe" });
    if (url.startsWith(`${SB}/rest/v1/instagram_sugerencias_ia`) && metodo === "POST") return resp(201, [{ id: "99999999-9999-4999-8999-999999999999" }]);
    if (url.startsWith(`${SB}/rest/v1/instagram_guias_marca`)) return resp(200, [GUIA]);
    if (url.startsWith(`${SB}/rest/v1/Platos?select=nombre`)) return resp(200, [{ nombre: "Pulpo a la gallega" }]);
    if (url.startsWith(OPENAI)) {
      openai.push(url);
      return resp(200, { choices: [{ message: { content: JSON.stringify({ tipo: "plato", que_se_ve: "Pulpo", texto_legible: "", producto: "", ambiente: "", alt_text: "Pulpo", rotulos_casan: true, motivo_rotulos: "" }) } }] });
    }
    throw new Error(`fetch no previsto: ${metodo} ${url}`);
  });
  return { f, openai };
}

const mensajeClaude = (datos: unknown) => ({
  id: "msg", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "end_turn", stop_sequence: null,
  content: [{ type: "text", text: JSON.stringify(datos) }], usage: { input_tokens: 900, output_tokens: 300 },
});
const variante = (n: number) => ({
  gancho: `Gancho ${n}.`,
  caption: `Gancho ${n}. Un mediodía de otoño en Casa Tomás. Te esperamos.`,
  hashtags: ["#CasaTomás", "#Crevillent", "#Otoño"],
  alt_text: "Comedor con mesas puestas.",
  platos_citados: [],
});

let registros: Array<{ uso: AcumuladorUso; opciones: OpcionesRegistro }>;
const registrar = async (uso: AcumuladorUso, opciones: OpcionesRegistro) => {
  registros.push({ uso, opciones });
};

beforeEach(() => {
  olvidarSecretos();
  registros = [];
  h.peticiones = [];
  h.respuestas = [];
});

const peticion = (cuerpo: unknown) =>
  new Request("https://x.supabase.co/functions/v1/instagram-ia", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${JWT}` },
    body: JSON.stringify(cuerpo),
  });

describe("instagram-ia · Claude", () => {
  it("sugerir_texto con el interruptor: Claude (Sonnet) con esquema, sin clave de OpenAI, y su fila de uso", async () => {
    h.respuestas = [mensajeClaude({ variantes: [variante(1), variante(2), variante(3)] })];
    const { f, openai } = falso();
    const r = await manejarIA(
      peticion({ accion: "sugerir_texto", marca: "casa-tomas", formato: "post", plantilla: "ct-foto-titular", textos: { titular: "Otoño" } }),
      { env: ENV_CLAUDE, fetch: f, registrar },
    );
    const j = await r.json();
    expect(r.status).toBe(200);
    expect(j.variantes).toHaveLength(3);
    expect(openai).toEqual([]);
    const p = h.peticiones[0];
    expect(p.model).toBe("claude-sonnet-5-5");
    expect(p.output_config.format.type).toBe("json_schema");
    expect(JSON.stringify(p.system)).toMatch(/Casa Tom/);
    expect(p.messages[0].content).toContain("<<<DATOS");
    const filasClaude = registros.filter((x) => x.uso.proveedor === "anthropic");
    expect(filasClaude).toHaveLength(1);
    expect(filasClaude[0].uso.modelo).toBe("claude-sonnet-5-5");
  });

  it("describirFoto con Claude: la imagen va por URL y se limpia la descripción", async () => {
    h.respuestas = [mensajeClaude({ tipo: "vino", que_se_ve: "Una botella", texto_legible: "Domaine de la Combe", producto: "Muscadet", ambiente: "", alt_text: "Botella de vino blanco", rotulos_casan: false, motivo_rotulos: "Hablan del comedor" })];
    const { f, openai } = falso();
    const uso = new AcumuladorUso("instagram-ia", "gpt-4.1", "vision");
    const url = `${SB}/storage/v1/object/public/instagram/tmp/foto.jpg`;
    const d = await describirFoto(f, "", "gpt-4.1", url, "casa-tomas", { titular: "Nuestros espacios" }, uso, OPENAI, claudeDeInstagram(ENV_CLAUDE, "vision"));
    expect(openai).toEqual([]);
    expect(d.descripcion).toMatchObject({ tipo: "vino", producto: "Muscadet", rotulos_casan: false });
    expect(h.peticiones[0].messages[0].content).toContainEqual({ type: "image", source: { type: "url", url } });
  });

  it("sin el interruptor, describirFoto y los textos van por OpenAI como siempre", async () => {
    const { f, openai } = falso();
    const uso = new AcumuladorUso("instagram-ia", "gpt-4.1", "vision");
    const envSin = { SUPABASE_URL: SB, ANTHROPIC_API_KEY: "sk-ant-de-pruebas-0123456789" };
    const d = await describirFoto(f, "sk-openai", "gpt-4.1", `${SB}/x.jpg`, "casa-tomas", {}, uso, OPENAI, claudeDeInstagram(envSin, "vision"));
    expect(d.descripcion).toMatchObject({ tipo: "plato" });
    expect(openai).toHaveLength(1);
    expect(h.peticiones).toEqual([]);
    // Y sin clave de OpenAI (ni interruptor) sigue el 503 de siempre.
    const r = await manejarIA(peticion({ accion: "sugerir_texto", marca: "casa-tomas", formato: "post", plantilla: "ct-foto-titular" }), {
      env: { SUPABASE_URL: SB, SUPABASE_ANON_KEY: "clave-publica", ANTHROPIC_API_KEY: "sk-ant" },
      fetch: f,
      registrar,
    });
    expect(r.status).toBe(503);
  });
});
