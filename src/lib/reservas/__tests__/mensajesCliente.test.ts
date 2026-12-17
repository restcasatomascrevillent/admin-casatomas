import { describe, it, expect } from "vitest";
import {
  asuntoPorDefecto,
  fechaCorta,
  htmlParaIframe,
  mensajePorDefecto,
  sinLeer,
  textoErrorEnvio,
  type MensajeClienteReserva,
} from "../mensajesCliente";

const base: MensajeClienteReserva = {
  id: "1", reserva_id: "r", direccion: "entrante", estado: "recibido", asunto: "Re", texto: "hola", html: null,
  remitente: "a@b.es", destinatario: null, error: null, enviado_por_email: null, leido_at: null, creado_at: "2026-12-17T14:05:00Z",
};

describe("textos por defecto", () => {
  it("asunto con el día de la reserva", () => {
    expect(asuntoPorDefecto("2026-12-24")).toBe("Sobre tu reserva del 24 de diciembre");
    expect(asuntoPorDefecto(null)).toBe("Sobre tu reserva");
    expect(asuntoPorDefecto("basura")).toBe("Sobre tu reserva");
  });
  it("saludo con el nombre de pila", () => {
    expect(mensajePorDefecto("Laura Martínez")).toBe("Hola Laura,\n\n");
    expect(mensajePorDefecto("  ")).toBe("Hola,\n\n");
    expect(mensajePorDefecto(null)).toBe("Hola,\n\n");
  });
});

describe("textoErrorEnvio", () => {
  it("traduce los códigos de la función", () => {
    expect(textoErrorEnvio("reserva_sin_email")).toMatch(/no tiene email/);
    expect(textoErrorEnvio("email_suprimido")).toMatch(/bloqueado/);
    expect(textoErrorEnvio("No tienes permiso para esta acción.")).toMatch(/permiso/);
    expect(textoErrorEnvio("raro")).toMatch(/No se ha podido enviar/);
    expect(textoErrorEnvio(null)).toMatch(/No se ha podido enviar/);
  });
});

describe("htmlParaIframe", () => {
  it("mete la CSP sin scripts y los enlaces a otra pestaña dentro del <head>", () => {
    const h = htmlParaIframe("<html><head><title>x</title></head><body>Hola</body></html>", null);
    expect(h).toMatch(/<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'/);
    expect(h).toContain('<base target="_blank">');
    expect(h).toContain("<body>Hola</body>");
  });
  it("sin <head>, la cabecera va delante", () => {
    expect(htmlParaIframe("<p>hola</p>", null)).toMatch(/^<meta charset="utf-8">.*<p>hola<\/p>$/);
  });
  it("sin HTML, el texto escapado", () => {
    const h = htmlParaIframe(null, "1 < 2 & <script>");
    expect(h).toContain("1 &lt; 2 &amp; &lt;script&gt;");
    expect(h).not.toContain("<script>");
  });
});

describe("sinLeer / fechaCorta", () => {
  it("solo respuestas sin leer", () => {
    const lista = [base, { ...base, id: "2", leido_at: "2026-12-17T15:00:00Z" }, { ...base, id: "3", direccion: "saliente" as const, estado: "enviado" as const }];
    expect(sinLeer(lista).map((m) => m.id)).toEqual(["1"]);
  });
  it("fecha corta, con año solo si no es el actual", () => {
    expect(fechaCorta("2026-12-17T14:05:00", new Date("2026-12-20T00:00:00"))).toBe("17 dic, 14:05");
    expect(fechaCorta("2025-12-17T14:05:00", new Date("2026-12-20T00:00:00"))).toBe("17 dic 2025, 14:05");
    expect(fechaCorta("x")).toBe("");
  });
});
