import { describe, it, expect } from "vitest";
import {
  construirHtmlMensaje,
  direccionRespuesta,
  extracto,
  limpiarHtmlRecibido,
  normalizarDominio,
  reservaDeDirecciones,
  resumenReserva,
  soloEmail,
  textoSinCita,
  validarMensaje,
  LIMITE_HTML_RECIBIDO,
} from "../mensajes-cliente.ts";

const ID = "3f1c2a9e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const NEGOCIO = { nombre: "Casa Tomás", localidad: "Crevillent", direccion: "C/ Mayor 1", telefonoTexto: "966 10 78 87", telefonoDigits: "966107887" };

describe("dirección de respuesta de la reserva", () => {
  it("reserva-<id>@dominio, y se vuelve a leer desde to/received_for", () => {
    const d = direccionRespuesta(ID.toUpperCase(), " @Respuestas.CasaTomas.es ");
    expect(d).toBe(`reserva-${ID}@respuestas.casatomas.es`);
    expect(reservaDeDirecciones([d])).toBe(ID);
    expect(reservaDeDirecciones(["otra@x.es", `Casa Tomás <reserva-${ID}@abc.resend.app>`])).toBe(ID);
  });
  it("sin dominio válido o con id raro, no hay dirección", () => {
    expect(direccionRespuesta(ID, "")).toBeNull();
    expect(direccionRespuesta(ID, "no es un dominio")).toBeNull();
    expect(direccionRespuesta("123", "x.resend.app")).toBeNull();
    expect(normalizarDominio(undefined)).toBeNull();
  });
  it("no confunde otras direcciones", () => {
    expect(reservaDeDirecciones(["reserva-123@x.es", "hola@x.es", 42, null])).toBeNull();
    expect(reservaDeDirecciones([`noreserva-${ID}@x.es`])).toBeNull();
  });
});

describe("soloEmail", () => {
  it("saca la dirección de «Nombre <correo>» en minúsculas", () => {
    expect(soloEmail("Laura <Laura@Mail.com>")).toBe("laura@mail.com");
    expect(soloEmail(" a@b.es ")).toBe("a@b.es");
    expect(soloEmail("sin arroba")).toBeNull();
    expect(soloEmail(null)).toBeNull();
  });
});

describe("validarMensaje", () => {
  it("limpia espacios y exige asunto y mensaje", () => {
    expect(validarMensaje("  Hola   mundo ", "Texto\r\n")).toEqual({ ok: true, asunto: "Hola mundo", mensaje: "Texto" });
    expect(validarMensaje("", "x")).toEqual({ ok: false, error: "asunto_vacio" });
    expect(validarMensaje("a", "   ")).toEqual({ ok: false, error: "mensaje_vacio" });
    expect(validarMensaje("a".repeat(201), "x")).toEqual({ ok: false, error: "asunto_largo" });
    expect(validarMensaje("a", "x".repeat(5001))).toEqual({ ok: false, error: "mensaje_largo" });
    expect(validarMensaje(1, {})).toEqual({ ok: false, error: "asunto_vacio" });
  });
});

describe("construirHtmlMensaje", () => {
  it("escapa el texto, separa párrafos y lleva el resumen y el pie del negocio", () => {
    const html = construirHtmlMensaje({
      negocio: NEGOCIO,
      nombre: "Laura",
      mensaje: "Hola <b>Laura</b>,\nlínea 2\n\nSegundo párrafo",
      resumenReserva: "24 de diciembre de 2026 · 21:00 · 4 personas",
    });
    expect(html).toContain("Hola &lt;b&gt;Laura&lt;/b&gt;,<br>línea 2");
    expect(html).not.toContain("<b>Laura</b>");
    expect(html.match(/<p style="margin:0 0 16px/g)).toHaveLength(2);
    expect(html).toContain("24 de diciembre de 2026 · 21:00 · 4 personas");
    expect(html).toContain("Puedes responder a este correo.");
    expect(html).toContain('href="tel:966107887"');
  });
  it("sin resumen no pinta la caja de la reserva", () => {
    expect(construirHtmlMensaje({ negocio: NEGOCIO, nombre: null, mensaje: "x", resumenReserva: null })).not.toContain("Tu reserva");
  });
});

describe("resumenReserva", () => {
  it("fecha, hora y personas", () => {
    expect(resumenReserva("2026-12-24", "21:00:00", 4)).toBe("24 de diciembre de 2026 · 21:00 · 4 personas");
    expect(resumenReserva("2026-01-05", null, 1)).toBe("5 de enero de 2026 · 1 persona");
    expect(resumenReserva(null, null, 0)).toBeNull();
  });
});

describe("limpiarHtmlRecibido", () => {
  it("quita scripts, iframes, manejadores y enlaces javascript:", () => {
    const sucio = `<div onclick="x()">Hola<script>alert(1)</script><iframe src="https://e.vil"></iframe><a href="javascript:alert(1)">a</a><img src=x onerror=alert(1)><meta http-equiv="refresh" content="0;url=https://e.vil"></div>`;
    const limpio = limpiarHtmlRecibido(sucio)!;
    expect(limpio).not.toMatch(/script|iframe|onclick|onerror|javascript:|http-equiv/i);
    expect(limpio).toContain("Hola");
    expect(limpio).toContain('href="#"');
  });
  it("vacío o demasiado grande → null", () => {
    expect(limpiarHtmlRecibido("")).toBeNull();
    expect(limpiarHtmlRecibido(null)).toBeNull();
    expect(limpiarHtmlRecibido("a".repeat(LIMITE_HTML_RECIBIDO + 1))).toBeNull();
  });
});

describe("textoSinCita / extracto", () => {
  it("se queda con lo que escribió el cliente, sin la cita", () => {
    const t = "Perfecto, allí estaremos.\n\nGracias\n\nEl mar, 17 dic 2026 a las 14:00, Casa Tomás <x@y.es> escribió:\n> Hola Laura\n> ...";
    expect(textoSinCita(t)).toBe("Perfecto, allí estaremos.\n\nGracias");
    expect(textoSinCita("Ok\nOn Tue, Dec 17, 2026 at 2:00 PM Casa Tomás <x@y.es> wrote:\n> hi")).toBe("Ok");
    expect(textoSinCita("Vale\n-----Original Message-----\nFrom: x")).toBe("Vale");
    expect(textoSinCita(null)).toBe("");
  });
  it("extracto corta con puntos suspensivos", () => {
    expect(extracto("a  b\nc")).toBe("a b c");
    expect(extracto("x".repeat(200), 10)).toBe("xxxxxxxxx…");
  });
});
