/**
 * resend-webhook › email.received (respuestas.ts): token → reserva, «sin asignar», no duplicar si Resend
 * repite el evento, cita y HTML saneado, aviso en la campana y paso de Telegram.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { guardarRespuestaCliente } from "../respuestas.ts";

const TOKEN = "0123456789abcdef0123456789abcdef";
const RESERVA = { id: "11111111-1111-4111-8111-111111111111", nombre: "Laura", email: "laura@x.es", estado: "confirmada", token_respuesta: TOKEN };

type Fila = Record<string, unknown>;
let db: Record<string, Fila[]>;
let telegramActivo = true;

/** Supabase de mentira: lo justo para las consultas de respuestas.ts. */
function falso() {
  return {
    from(tabla: string) {
      const filtros: Array<[string, unknown]> = [];
      let modo: "select" | "upsert" | "insert" = "select";
      let fila: Fila | null = null;
      let ignorar = false;
      const filas = () => (db[tabla] ?? []).filter((f) => filtros.every(([c, v]) => f[c] === v));
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => (filtros.push([c, v]), b),
        maybeSingle: async () => {
          if (tabla === "avisos_telegram_config") return { data: { activo: telegramActivo }, error: null };
          return { data: filas()[0] ?? null, error: null };
        },
        upsert: (f: Fila, o: { ignoreDuplicates?: boolean }) => ((modo = "upsert"), (fila = f), (ignorar = !!o?.ignoreDuplicates), b),
        insert: async (f: Fila) => {
          modo = "insert";
          (db[tabla] ??= []).push({ ...f });
          return { error: null };
        },
        then: (ok: (v: unknown) => unknown) => {
          if (modo === "upsert" && fila) {
            const existe = (db[tabla] ?? []).some((x) => x.resend_email_id === fila!.resend_email_id);
            if (existe && ignorar) return Promise.resolve({ data: [], error: null }).then(ok);
            const nueva = { id: `m${(db[tabla] ?? []).length + 1}`, ...fila };
            (db[tabla] ??= []).push(nueva);
            return Promise.resolve({ data: [{ id: nueva.id }], error: null }).then(ok);
          }
          return Promise.resolve({ data: filas(), error: null }).then(ok);
        },
      };
      return b;
    },
  };
}

const evento = (to: string[], id = "in_1") => ({
  type: "email.received",
  data: { email_id: id, from: "laura@x.es", to, subject: "Re: Tu reserva", message_id: "<abc@mail.gmail.com>" },
});

const correo = {
  subject: "Re: Tu reserva",
  text: "Llegaremos 10 min tarde.\n\nEl mar, 17 dic 2026, Casa Tomás <r@x.es> escribió:\n> Tu reserva está confirmada",
  html: '<div>Llegaremos 10 min tarde.<img src=x onerror="alert(1)"></div><div class="gmail_quote">original</div><script>alert(2)</script>',
  headers: { from: "Laura <laura@x.es>", "in-reply-to": "<orig@resend.dev>", references: "<orig@resend.dev>" },
  message_id: "<abc@mail.gmail.com>",
};

beforeEach(() => {
  db = { reservas: [{ ...RESERVA }], mensajes_reserva: [], notificaciones_dashboard: [], avisos_telegram_reservas: [] };
  telegramActivo = true;
});

describe("guardarRespuestaCliente", () => {
  it("con token de una reserva: la guarda en ella, sin cita y saneada, avisa en la campana y en Telegram", async () => {
    const r = await guardarRespuestaCliente(falso(), evento([`reserva-${TOKEN}@recibir.x.es`]), { leerCorreo: async () => correo });
    expect(r).toBe(`reserva:${RESERVA.id}`);
    const m = db.mensajes_reserva[0];
    expect(m).toMatchObject({
      reserva_id: RESERVA.id, direccion: "entrante", estado: "recibido", de: "laura@x.es", asunto: "Re: Tu reserva",
      texto: "Llegaremos 10 min tarde.", resend_email_id: "in_1", message_id: "<abc@mail.gmail.com>", in_reply_to: "<orig@resend.dev>",
    });
    expect(m.texto_citado).toMatch(/^El mar, 17 dic/);
    expect(m.html_saneado).not.toMatch(/script|onerror|gmail_quote|original/);
    expect(m.html_saneado).toContain("Llegaremos 10 min tarde.");
    expect(db.notificaciones_dashboard).toHaveLength(1);
    expect(db.notificaciones_dashboard[0]).toMatchObject({ tipo: "reserva_mensaje", referencia_tipo: "reserva", referencia_id: RESERVA.id });
    expect(String(db.notificaciones_dashboard[0].mensaje)).toContain("Llegaremos 10 min tarde.");
    expect(db.avisos_telegram_reservas).toEqual([{ reserva_id: RESERVA.id, evento: "respuesta", quien: "cliente", estado: "confirmada" }]);
  });

  it("un webhook repetido no duplica el mensaje ni el aviso", async () => {
    const dep = { leerCorreo: async () => correo };
    await guardarRespuestaCliente(falso(), evento([`reserva-${TOKEN}@recibir.x.es`]), dep);
    const r = await guardarRespuestaCliente(falso(), evento([`reserva-${TOKEN}@recibir.x.es`]), dep);
    expect(r).toBe("repetido");
    expect(db.mensajes_reserva).toHaveLength(1);
    expect(db.notificaciones_dashboard).toHaveLength(1);
    expect(db.avisos_telegram_reservas).toHaveLength(1);
  });

  it("token inventado: se guarda «sin asignar» (no se descarta) y el aviso lleva a Mensajes", async () => {
    const r = await guardarRespuestaCliente(falso(), evento(["reserva-ffffffffffffffffffffffffffffffff@recibir.x.es"]), { leerCorreo: async () => correo });
    expect(r).toBe("sin_asignar");
    expect(db.mensajes_reserva[0].reserva_id).toBeNull();
    expect(db.notificaciones_dashboard[0]).toMatchObject({ tipo: "reserva_mensaje", referencia_tipo: "mensaje_sin_asignar" });
    expect(db.avisos_telegram_reservas).toHaveLength(0);
  });

  it("a otra dirección del dominio (sin token): también «sin asignar»", async () => {
    expect(await guardarRespuestaCliente(falso(), evento(["respuestas@recibir.x.es"]), { leerCorreo: async () => correo })).toBe("sin_asignar");
  });

  it("si Resend no da el texto, se guarda igual con lo del webhook", async () => {
    const r = await guardarRespuestaCliente(falso(), evento([`reserva-${TOKEN}@recibir.x.es`]), { leerCorreo: async () => null });
    expect(r).toBe(`reserva:${RESERVA.id}`);
    expect(db.mensajes_reserva[0]).toMatchObject({ asunto: "Re: Tu reserva", texto: null, html_saneado: null, de: "laura@x.es" });
  });

  it("con Telegram apagado no apunta nada en Telegram", async () => {
    telegramActivo = false;
    await guardarRespuestaCliente(falso(), evento([`reserva-${TOKEN}@recibir.x.es`]), { leerCorreo: async () => correo });
    expect(db.avisos_telegram_reservas).toHaveLength(0);
  });

  it("avisa si escribe desde otro correo que el de la reserva", async () => {
    await guardarRespuestaCliente(falso(), evento([`reserva-${TOKEN}@recibir.x.es`]), {
      leerCorreo: async () => ({ ...correo, headers: { ...correo.headers, from: "Otro <otro@y.es>" } }),
    });
    expect(String(db.notificaciones_dashboard[0].mensaje)).toContain("escribe desde otro@y.es");
  });
});
