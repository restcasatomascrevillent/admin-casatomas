import { describe, it, expect } from "vitest";
import {
  asuntoRespuesta,
  cabecera,
  construirHtmlMensaje,
  direccionRespuesta,
  direccionSinReserva,
  idMensaje,
  normalizarDominio,
  referenciasRespuesta,
  resumenReserva,
  sanearHtml,
  separarCita,
  soloEmail,
  tokenDeDirecciones,
  validarMensaje,
  LIMITE_HTML,
} from "../mensajes-reserva.ts";

const TOKEN = "0123456789abcdef0123456789abcdef";
const NEGOCIO = { nombre: "Casa Tomás", localidad: "Crevillent", direccion: "C/ Mayor 1", telefonoTexto: "966 10 78 87", telefonoDigits: "966107887" };

describe("token del reply_to", () => {
  it("reserva-<token>@dominio y se vuelve a sacar de to/cc/received_for", () => {
    const d = direccionRespuesta(TOKEN.toUpperCase(), " @Recibir.RestauranteCasaTomasCrevillente.es ");
    expect(d).toBe(`reserva-${TOKEN}@recibir.restaurantecasatomascrevillente.es`);
    expect(tokenDeDirecciones([d])).toBe(TOKEN);
    expect(tokenDeDirecciones(["otra@x.es", `"Casa Tomás" <reserva-${TOKEN}@recibir.x.es>`])).toBe(TOKEN);
    expect(tokenDeDirecciones([`Foo <a@b.es>, reserva-${TOKEN}@x.es`])).toBe(TOKEN);
  });
  it("sin dominio, sin token válido o con el id de la reserva: nada (sale sin reply_to)", () => {
    expect(direccionRespuesta(TOKEN, "")).toBeNull();
    expect(direccionRespuesta(TOKEN, undefined)).toBeNull();
    expect(direccionRespuesta(TOKEN, "no es dominio")).toBeNull();
    expect(direccionRespuesta("3f1c2a9e-1b2c-4d5e-8f90-a1b2c3d4e5f6", "x.es")).toBeNull();
    expect(direccionRespuesta(null, "x.es")).toBeNull();
    expect(normalizarDominio("-x.es")).toBeNull();
  });
  it("no se confunde con otras direcciones ni con tokens inventados de otra forma", () => {
    expect(tokenDeDirecciones(["reserva-123@x.es", "hola@x.es", 42, null])).toBeNull();
    expect(tokenDeDirecciones([`noreserva-${TOKEN}@x.es`])).toBeNull();
    expect(tokenDeDirecciones([`reserva-${TOKEN}0@x.es`])).toBeNull();
  });
  it("correos sin reserva: respuestas@dominio (llegan «sin asignar»)", () => {
    expect(direccionSinReserva("recibir.x.es")).toBe("respuestas@recibir.x.es");
    expect(tokenDeDirecciones([direccionSinReserva("recibir.x.es")])).toBeNull();
    expect(direccionSinReserva(null)).toBeNull();
  });
});

describe("cabeceras de hilo", () => {
  it("Message-ID limpio, sin poder colar cabeceras", () => {
    expect(idMensaje("<abc@mail.gmail.com>")).toBe("<abc@mail.gmail.com>");
    expect(idMensaje("abc@x.es")).toBe("<abc@x.es>");
    expect(idMensaje("<a@b>\r\nBcc: x@y.es")).toBeNull();
    expect(idMensaje("sin arroba")).toBeNull();
    expect(idMensaje(null)).toBeNull();
  });
  it("References = las previas + el Message-ID del cliente, sin repetir", () => {
    expect(referenciasRespuesta("<1@x> <2@x>", "<3@x>")).toBe("<1@x> <2@x> <3@x>");
    expect(referenciasRespuesta("<1@x> basura <3@x>", "<3@x>")).toBe("<1@x> <3@x>");
    expect(referenciasRespuesta(null, null)).toBeNull();
  });
  it("cabecera sin distinguir mayúsculas", () => {
    expect(cabecera({ "In-Reply-To": "<a@b>" }, "in-reply-to")).toBe("<a@b>");
    expect(cabecera(null, "x")).toBeNull();
  });
  it("asunto de la respuesta", () => {
    expect(asuntoRespuesta("Tu reserva")).toBe("Re: Tu reserva");
    expect(asuntoRespuesta("RE: Tu reserva")).toBe("RE: Tu reserva");
    expect(asuntoRespuesta("")).toBe("Re: Tu reserva");
  });
});

describe("separarCita", () => {
  it("Gmail en español", () => {
    const t = "Perfecto, allí estaremos.\n\nGracias\n\nEl mar, 17 dic 2026 a las 14:00, Casa Tomás <x@y.es> escribió:\n> Hola Laura\n> ...";
    const r = separarCita(t);
    expect(r.propio).toBe("Perfecto, allí estaremos.\n\nGracias");
    expect(r.citado).toMatch(/^El mar, 17 dic/);
  });
  it("inglés, Outlook y líneas «>»", () => {
    expect(separarCita("Ok\nOn Tue, Dec 17, 2026 at 2:00 PM Casa Tomás <x@y.es> wrote:\n> hi").propio).toBe("Ok");
    expect(separarCita("Vale\n\nDe: Casa Tomás <x@y.es>\nEnviado: martes\nPara: yo").propio).toBe("Vale");
    expect(separarCita("Vale\n-----Original Message-----\nFrom: x").propio).toBe("Vale");
    expect(separarCita("Vale\n> cita\n> más").propio).toBe("Vale");
  });
  it("sin cita, todo es suyo", () => {
    expect(separarCita("Hola\nDe: Madrid vengo")).toEqual({ propio: "Hola\nDe: Madrid vengo", citado: null });
    expect(separarCita(null)).toEqual({ propio: "", citado: null });
  });
});

describe("sanearHtml", () => {
  it("quita scripts, elementos activos, manejadores y URLs peligrosas", () => {
    const sucio = `<div onclick="x()" style="color:red">Hola<script>alert(1)</script><iframe src="https://e.vil"></iframe>
      <a href="javascript:alert(1)">a</a><a href=" jav&#x3a;ascript:alert(2)">b</a><img src=x onerror=alert(1)>
      <svg><script>alert(3)</script></svg><form action="https://e.vil"><input name=p></form>
      <meta http-equiv="refresh" content="0;url=https://e.vil"><base href="https://e.vil">
      <a href="data:text/html,<script>alert(4)</script>">c</a><img src="data:image/png;base64,AAAA">
      <object data="x"></object><embed src="x"><div style="background:url(javascript:alert(5))"></div></div>`;
    const limpio = sanearHtml(sucio, { quitarCita: false })!;
    expect(limpio).not.toMatch(/<script|<iframe|<svg|<form|<input|<meta|<base|<object|<embed|onclick|onerror|javascript:|data:text/i);
    expect(limpio).toContain("Hola");
    expect(limpio).toContain('style="color:red"');
    expect(limpio).toContain('src="data:image/png;base64,AAAA"');
  });
  it("corta la cita (Gmail, Apple, Outlook)", () => {
    expect(sanearHtml('<div>Vale</div><div class="gmail_quote">El lunes escribió…</div>')).toBe("<div>Vale</div>");
    expect(sanearHtml('<p>Ok</p><blockquote type="cite">original</blockquote>')).toBe("<p>Ok</p>");
    expect(sanearHtml('<p>Sí</p><div id="divRplyFwdMsg">De: …</div>')).toBe("<p>Sí</p>");
  });
  it("vacío, solo cita o demasiado grande → null", () => {
    expect(sanearHtml("")).toBeNull();
    expect(sanearHtml(null)).toBeNull();
    expect(sanearHtml('<blockquote>solo cita</blockquote>')).toBeNull();
    expect(sanearHtml("a".repeat(LIMITE_HTML + 1))).toBeNull();
  });
});

describe("validarMensaje / soloEmail", () => {
  it("limpia y exige asunto y texto", () => {
    expect(validarMensaje(" Re:\r\n hola ", "Texto\r\n")).toEqual({ ok: true, asunto: "Re: hola", texto: "Texto" });
    expect(validarMensaje("", "x")).toEqual({ ok: false, error: "asunto_vacio" });
    expect(validarMensaje("a", " ")).toEqual({ ok: false, error: "texto_vacio" });
    expect(validarMensaje("a".repeat(201), "x")).toEqual({ ok: false, error: "asunto_largo" });
    expect(validarMensaje("a", "x".repeat(5001))).toEqual({ ok: false, error: "texto_largo" });
  });
  it("soloEmail", () => {
    expect(soloEmail("Laura <Laura@Mail.com>")).toBe("laura@mail.com");
    expect(soloEmail("x")).toBeNull();
  });
});

describe("correo que sale del panel", () => {
  it("escapa el texto, párrafos, reserva y pie", () => {
    const html = construirHtmlMensaje({ negocio: NEGOCIO, texto: "Hola <b>Laura</b>,\nlínea 2\n\nSegundo", resumenReserva: resumenReserva("2026-12-24", "21:00:00", 4) });
    expect(html).toContain("Hola &lt;b&gt;Laura&lt;/b&gt;,<br>línea 2");
    expect(html.match(/<p style="margin:0 0 16px/g)).toHaveLength(2);
    expect(html).toContain("24 de diciembre de 2026 · 21:00 · 4 personas");
    expect(html).toContain("Puedes responder a este correo.");
  });
});
