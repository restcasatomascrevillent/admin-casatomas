/**
 * mensajes-reserva: permisos (sin permiso de edición no envía), contestar en el mismo hilo
 * (In-Reply-To/References, Re:, a quien escribió), reply_to de la reserva y guardado como 'saliente'.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { manejar, type Dependencias } from "../logica.ts";

const TOKEN = "0123456789abcdef0123456789abcdef";
const R = "11111111-1111-4111-8111-111111111111";
const M = "22222222-2222-4222-8222-222222222222";
const reserva = { id: R, nombre: "Laura", email: "laura@x.es", fecha: "2026-12-24", hora: "21:00:00", numero_comensales: 4, marca: null, token_respuesta: TOKEN };
const entrante = { id: M, de: "laura@x.es", asunto: "Re: Tu reserva confirmada", message_id: "<abc@mail.gmail.com>", referencias: "<orig@resend.dev>", reserva_id: R, direccion: "entrante" };

let insertados: Array<Record<string, unknown>>;
let suprimida: Record<string, unknown> | null;

function supabase() {
  return {
    from(tabla: string) {
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({
          data: tabla === "reservas" ? reserva : tabla === "mensajes_reserva" ? entrante : tabla === "direcciones_email_suprimidas" ? suprimida : null,
          error: null,
        }),
        insert: async (f: Record<string, unknown>) => (insertados.push(f), { error: null }),
      };
      return b;
    },
  };
}

const fetchResend = vi.fn(async () => new Response(JSON.stringify({ id: "re_1" }), { status: 200 }));

function deps(over: Partial<Dependencias> = {}): Dependencias {
  return {
    autorizar: async () => ({ ok: true, userId: "u1", email: "camarero@x.es" }),
    supabase,
    fetch: fetchResend as unknown as typeof fetch,
    resendApiKey: "re_x",
    resendFrom: "Casa Tomás <reservas@restaurantecasatomascrevillente.es>",
    dominioRespuestas: "recibir.restaurantecasatomascrevillente.es",
    uuid: () => "33333333-3333-4333-8333-333333333333",
    ...over,
  };
}

const pedir = (body: unknown) => new Request("https://x/functions/v1/mensajes-reserva", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  insertados = [];
  suprimida = null;
  fetchResend.mockClear();
});

describe("mensajes-reserva", () => {
  it("sin permiso de edición en Reservas: no lee ni envía nada", async () => {
    const res = await manejar(pedir({ reserva_id: R, texto: "hola", responder_a: M }), deps({
      autorizar: async () => ({ ok: false, response: new Response(JSON.stringify({ error: "No tienes permiso para esta acción." }), { status: 403 }) }),
      supabase: () => { throw new Error("no debería leer"); },
    }));
    expect(res.status).toBe(403);
    expect(fetchResend).not.toHaveBeenCalled();
  });

  it("contesta en el mismo hilo: Re:, In-Reply-To/References, a quien escribió y con el reply_to de la reserva", async () => {
    const res = await manejar(pedir({ reserva_id: R, texto: "Sin problema, os esperamos.", responder_a: M }), deps());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, estado: "enviado" });
    const [url, init] = fetchResend.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    const cuerpo = JSON.parse(String(init.body));
    expect(cuerpo).toMatchObject({
      from: "Casa Tomás <reservas@restaurantecasatomascrevillente.es>",
      to: ["laura@x.es"],
      subject: "Re: Tu reserva confirmada",
      reply_to: `reserva-${TOKEN}@recibir.restaurantecasatomascrevillente.es`,
      headers: { "In-Reply-To": "<abc@mail.gmail.com>", References: "<orig@resend.dev> <abc@mail.gmail.com>" },
      text: "Sin problema, os esperamos.",
    });
    expect(insertados[0]).toMatchObject({ reserva_id: R, direccion: "saliente", estado: "enviado", resend_email_id: "re_1", enviado_por: "u1", in_reply_to: "<abc@mail.gmail.com>" });
  });

  it("correo nuevo (sin mensaje al que contestar): pide asunto y va al email de la reserva, sin In-Reply-To", async () => {
    expect((await manejar(pedir({ reserva_id: R, texto: "hola" }), deps())).status).toBe(400);
    const res = await manejar(pedir({ reserva_id: R, texto: "hola", asunto: "Sobre tu reserva" }), deps());
    expect(res.status).toBe(200);
    const cuerpo = JSON.parse(String((fetchResend.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(cuerpo.to).toEqual(["laura@x.es"]);
    expect(cuerpo.headers).toBeUndefined();
  });

  it("sin RESERVAS_REPLY_DOMAIN no lleva reply_to", async () => {
    await manejar(pedir({ reserva_id: R, texto: "hola", responder_a: M }), deps({ dominioRespuestas: null }));
    expect(JSON.parse(String((fetchResend.mock.calls[0] as unknown as [string, RequestInit])[1].body)).reply_to).toBeUndefined();
  });

  it("dirección bloqueada: no envía", async () => {
    suprimida = { motivo: "bounced" };
    const res = await manejar(pedir({ reserva_id: R, texto: "hola", responder_a: M }), deps());
    expect(res.status).toBe(409);
    expect(fetchResend).not.toHaveBeenCalled();
  });

  it("si Resend falla, queda guardado como 'fallido'", async () => {
    const res = await manejar(pedir({ reserva_id: R, texto: "hola", responder_a: M }), deps({
      fetch: (async () => new Response(JSON.stringify({ message: "rate limit" }), { status: 429 })) as unknown as typeof fetch,
    }));
    expect(res.status).toBe(502);
    expect(insertados[0]).toMatchObject({ estado: "fallido", error: "rate limit" });
  });

  it("datos inválidos", async () => {
    expect((await manejar(pedir({ reserva_id: "x", texto: "hola" }), deps())).status).toBe(400);
    expect((await manejar(pedir({ reserva_id: R, texto: "hola", responder_a: "x" }), deps())).status).toBe(400);
    expect((await manejar(new Request("https://x", { method: "GET" }), deps())).status).toBe(405);
  });
});

describe("mensajes-reserva en la demo", () => {
  it("a un destinatario no permitido no envía", async () => {
    const res = await manejar(pedir({ reserva_id: R, texto: "hola", responder_a: M }), deps({ permitido: () => false }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "demo_destinatario_no_permitido" });
    expect(fetchResend).not.toHaveBeenCalled();
  });
});
