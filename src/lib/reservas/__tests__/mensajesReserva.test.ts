import { describe, it, expect } from "vitest";
import {
  unirConversacion, ultimoEntrante, sinLeer, asuntoRespuesta, asuntoNuevo, saludo, textoError, htmlParaIframe, extracto,
  type MensajeReserva,
} from "../mensajesReserva";

const m = (id: string, over: Partial<MensajeReserva> = {}): MensajeReserva => ({
  id, reserva_id: "r", direccion: "entrante", estado: "recibido", de: "a@x.es", para: null, asunto: "Re: x",
  texto: "hola", texto_citado: null, html_saneado: null, error: null, leido: false, enviado_por_email: null,
  created_at: "2026-12-17T10:00:00Z", ...over,
});

describe("mensajesReserva", () => {
  it("une automáticos y mensajes por orden de fecha", () => {
    const l = unirConversacion(
      [{ id: "e1", tipo_email: "confirmada", destinatario: "a@x.es", resultado: "enviado", creado_at: "2026-12-17T09:00:00Z" }],
      [m("b", { created_at: "2026-12-17T11:00:00Z", direccion: "saliente", estado: "enviado" }), m("a")],
    );
    expect(l.map((x) => x.id)).toEqual(["auto-e1", "a", "b"]);
  });

  it("último entrante y sin leer ignoran los salientes", () => {
    const lista = [m("a"), m("b", { created_at: "2026-12-17T12:00:00Z" }), m("c", { direccion: "saliente", created_at: "2026-12-18T00:00:00Z", leido: true })];
    expect(ultimoEntrante(lista)?.id).toBe("b");
    expect(sinLeer([...lista, m("d", { leido: true })]).map((x) => x.id)).toEqual(["a", "b"]);
    expect(ultimoEntrante([])).toBeNull();
  });

  it("asuntos y saludo", () => {
    expect(asuntoRespuesta("Tu reserva")).toBe("Re: Tu reserva");
    expect(asuntoRespuesta("RE: Tu reserva")).toBe("RE: Tu reserva");
    expect(asuntoRespuesta("")).toBe("Re: Tu reserva");
    expect(asuntoNuevo("2026-12-24")).toBe("Sobre tu reserva del 24 de diciembre");
    expect(asuntoNuevo(null)).toBe("Sobre tu reserva");
    expect(saludo("Laura Pérez")).toBe("Hola Laura,\n\n");
    expect(saludo("")).toBe("Hola,\n\n");
  });

  it("errores en lenguaje del personal", () => {
    expect(textoError("email_suprimido")).toMatch(/bloqueado/);
    expect(textoError("No tienes permiso para esta acción.")).toMatch(/permiso/);
    expect(textoError("raro")).toMatch(/No se ha podido enviar/);
  });

  it("el HTML del iframe lleva CSP sin scripts; el texto se escapa", () => {
    const h = htmlParaIframe("<p>hola</p>", null);
    expect(h).toContain("default-src 'none'");
    expect(h).not.toMatch(/script-src/);
    expect(h).toContain("<p>hola</p>");
    expect(htmlParaIframe(null, "<script>x</script>")).toContain("&lt;script&gt;x&lt;/script&gt;");
  });

  it("extracto corta y quita saltos", () => {
    expect(extracto("a\n\nb")).toBe("a b");
    expect(extracto("x".repeat(200), 10)).toHaveLength(10);
  });
});
