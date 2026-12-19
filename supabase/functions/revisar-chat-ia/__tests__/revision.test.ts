// revisar-chat-ia: pistas, respuestas que no gastan IA, mensaje del revisor, lectura del veredicto
// y el recorrido de un día (lotes, fallos, día terminado o no, autenticación).
import { describe, expect, it, vi } from "vitest";
import { systemPrompt } from "../../chat-facturas/herramientas.ts";
import { ayerMadrid, CONCURRENCIA, crearManejador, type DependenciasRevision, type FilaDia, LOTE, revisarDia } from "../manejador.ts";
import {
  consultasARepetir,
  leerValoracion,
  MAX_CHARS_MENSAJE,
  MAX_CONSULTAS_REPETIDAS,
  mensajeRevision,
  type Pendiente,
  senalesDe,
  sistemaRevisor,
  trazaDeAdjuntos,
  type Valoracion,
  valoracionSinIa,
} from "../revision.ts";

const contexto = (herramientas: unknown[], extra: Record<string, unknown> = {}) => [
  { tipo: "grafica", datos: {} },
  { tipo: "contexto", datos: { modelo: "gpt-4.1-mini", herramientas, ...extra } },
];

const pendiente = (o: Partial<Pendiente> = {}): Pendiente => ({
  mensaje_id: "11111111-1111-1111-1111-111111111111",
  pregunta_id: "22222222-2222-2222-2222-222222222222",
  conversacion_id: "33333333-3333-3333-3333-333333333333",
  preguntado_en: "2026-12-16T09:00:00Z",
  respondido_en: "2026-12-16T09:00:20Z",
  pregunta: "¿Cuánto gasté en Makro en noviembre?",
  respuesta: "En noviembre gastaste 1.234,56 € en Makro.",
  adjuntos: contexto([{ nombre: "ficha_proveedor", argumentos: { proveedor: "makro", desde: "2026-11-01", hasta: "2026-11-30" }, resultado: "completada" }]),
  historial: [],
  siguiente: null,
  feedback: null,
  ...o,
});

describe("traza y pistas", () => {
  it("lee herramientas, aviso y modelo del adjunto contexto e ignora lo que no tiene forma", () => {
    const t = trazaDeAdjuntos(contexto([
      { nombre: "compras_producto", argumentos: { producto: "gamba" }, resultado: "completada" },
      { nombre: "Mal Nombre", argumentos: {} },
      "basura",
      { nombre: "ranking", resultado: "fallida", error: "timeout" },
    ], { aviso: "sin_datos" }));
    expect(t.herramientas.map((h) => h.nombre)).toEqual(["compras_producto", "ranking"]);
    expect(t.herramientas[1].error).toBe("timeout");
    expect(t.aviso).toBe("sin_datos");
    expect(t.modelo).toBe("gpt-4.1-mini");
    expect(trazaDeAdjuntos(null)).toEqual({ herramientas: [], aviso: null, modelo: null });
  });

  it("repite solo lo ejecutado, sin duplicados y con tope", () => {
    const hs = [
      { nombre: "ranking", argumentos: { a: 1 }, resultado: "completada", error: null },
      { nombre: "ranking", argumentos: { a: 1 }, resultado: "completada", error: null },
      { nombre: "ficha_proveedor", argumentos: {}, resultado: "no_ejecutada", error: null },
      ...Array.from({ length: 10 }, (_, i) => ({ nombre: "resumen_periodo", argumentos: { i }, resultado: "completada", error: null })),
    ];
    const r = consultasARepetir(hs);
    expect(r).toHaveLength(MAX_CONSULTAS_REPETIDAS);
    expect(r[0]).toEqual({ nombre: "ranking", argumentos: { a: 1 } });
    expect(r.some((x) => x.nombre === "ficha_proveedor")).toBe(false);
  });

  it("👎 manda sobre 👍, repregunta rápida sí y un «gracias» no", () => {
    const s = senalesDe(pendiente({
      feedback: [{ valoracion: 1, comentario: null }, { valoracion: -1, comentario: "  sí que hay  " }],
      siguiente: { contenido: "Makro noviembre 2026 total", segundos: 42 },
    }));
    expect(s.valoracion).toBe(-1);
    expect(s.comentario).toBe("sí que hay");
    expect(s.repregunta).toEqual({ texto: "Makro noviembre 2026 total", segundos: 42 });
    expect(senalesDe(pendiente({ siguiente: { contenido: "Gracias!", segundos: 10 } })).repregunta).toBeUndefined();
    expect(senalesDe(pendiente({ siguiente: { contenido: "otra cosa", segundos: 600 } })).repregunta).toBeUndefined();
    expect(senalesDe(pendiente({ adjuntos: [] })).sin_herramientas).toBe(true);
  });
});

describe("sin IA", () => {
  it("parada → sin_valorar; error del servicio o aviso error → fallo_tecnico; lo demás se revisa", () => {
    expect(valoracionSinIa(pendiente({ respuesta: "Has parado la consulta. Escribe otra pregunta…" }))?.veredicto).toBe("sin_valorar");
    expect(valoracionSinIa(pendiente({ respuesta: "⚠️ La consulta no ha llegado o ha tardado demasiado…" }))?.veredicto).toBe("fallo_tecnico");
    expect(valoracionSinIa(pendiente({ respuesta: "La consulta ha tardado demasiado y se ha cancelado. Pulsa…" }))?.tipo_fallo).toBe("error_tecnico");
    expect(valoracionSinIa(pendiente({ adjuntos: contexto([], { aviso: "error" }) }))?.veredicto).toBe("fallo_tecnico");
    expect(valoracionSinIa(pendiente())).toBeNull();
    expect(valoracionSinIa(pendiente({ adjuntos: contexto([], { aviso: "sin_datos" }) }))).toBeNull();
  });
});

describe("revisor", () => {
  it("revisa con las reglas del propio chat y la fecha de la pregunta", () => {
    const s = sistemaRevisor(systemPrompt("2026-12-16"));
    expect(s).toContain("Hoy es 2026-12-16");
    expect(s).toContain("no_hay_falso");
    expect(s).toContain("datos_cambiados");
  });

  it("el mensaje lleva hilo, pregunta, respuesta, consultas repetidas y pistas, con tope", () => {
    const m = mensajeRevision(
      pendiente({ historial: [{ rol: "user", contenido: "hola" }, { rol: "assistant", contenido: "¿En qué te ayudo?" }] }),
      [{ nombre: "ficha_proveedor", argumentos: { proveedor: "makro" }, contenido: '{"gasto_total":1234.56}', fallo: false }],
      { valoracion: -1, comentario: "mal", repregunta: { texto: "otra vez", segundos: 30 } },
    );
    expect(m).toContain("HILO ANTERIOR:\nUsuario: hola\nChat: ¿En qué te ayudo?");
    expect(m).toContain("PREGUNTA:\n¿Cuánto gasté en Makro en noviembre?");
    expect(m).toContain('[1] ficha_proveedor {"proveedor":"makro"}\n{"gasto_total":1234.56}');
    expect(m).toContain("marcó 👎: «mal»");
    expect(m).toContain("A los 30 s volvió a preguntar: «otra vez»");
    expect(m).toMatch(/FECHA DE LA PREGUNTA: .*16 de diciembre de 2026/);
    expect(mensajeRevision(pendiente(), [], {})).toContain("CONSULTAS DEL CHAT: ninguna.");
    const largo = mensajeRevision(pendiente({ respuesta: "x".repeat(80_000) }),
      Array.from({ length: 6 }, () => ({ nombre: "ranking", argumentos: {}, contenido: "y".repeat(20_000), fallo: false })), {});
    expect(largo.length).toBeLessThanOrEqual(MAX_CHARS_MENSAJE + 20);
  });

  it("lee el veredicto, limpia lo incoherente y rechaza lo que no vale", () => {
    expect(leerValoracion({ veredicto: "correcta", tipo_fallo: "cifra_erronea", motivo: " Cuadra ", respuesta_correcta: "x", confianza: 1.7 }))
      .toEqual({ veredicto: "correcta", tipo_fallo: "ninguno", motivo: "Cuadra", respuesta_correcta: null, confianza: 1, datos_cambiados: false });
    expect(leerValoracion({ veredicto: "incorrecta", tipo_fallo: "ninguno", motivo: "No cuadra", respuesta_correcta: "Fueron 980 €", confianza: 0.834, datos_cambiados: true }))
      .toEqual({ veredicto: "incorrecta", tipo_fallo: "otro", motivo: "No cuadra", respuesta_correcta: "Fueron 980 €", confianza: 0.83, datos_cambiados: true });
    expect(() => leerValoracion({ veredicto: "buena" })).toThrow(/veredicto válido/);
    expect(() => leerValoracion(null)).toThrow();
  });
});

// ─── Recorrido de un día ─────────────────────────────────────────────────────

const ok: Valoracion = { veredicto: "correcta", tipo_fallo: "ninguno", motivo: "Cuadra", respuesta_correcta: null, confianza: 0.9 };

function simulado(n: number, o: { falla?: (p: Pendiente, intento: number) => boolean; dia?: FilaDia | null; ahora?: () => number } = {}) {
  const todas = Array.from({ length: n }, (_, i) => pendiente({ mensaje_id: `00000000-0000-0000-0000-${String(i).padStart(12, "0")}` }));
  const guardadas = new Map<string, { veredicto: string; motivo: string | null }>();
  const intentos = new Map<string, number>();
  const dias: FilaDia[] = [];
  const deps: DependenciasRevision = {
    autorizar: vi.fn(async () => ({ ok: true as const, userId: "servidor", email: null })),
    pendientes: vi.fn(async (_dia: string, limite: number) => {
      const quedan = todas.filter((p) => !guardadas.has(p.mensaje_id));
      return { total: todas.length, pendientes: quedan.length, lote: quedan.slice(0, limite) };
    }),
    repetir: vi.fn(async (_q, hs) => hs.map((h) => ({ ...h, contenido: "{}", fallo: false }))),
    valorar: vi.fn(async ({ mensaje }) => {
      const p = todas.find((x) => mensaje.includes(x.pregunta))!;
      return { valoracion: ok, modelo: "gpt-4.1", _p: p };
    }),
    guardar: vi.fn(async (f) => { guardadas.set(f.mensaje_id, { veredicto: f.veredicto, motivo: f.motivo }); }),
    leerDia: vi.fn(async () => o.dia ?? null),
    guardarDia: vi.fn(async (f) => { dias.push(f); }),
    ahora: o.ahora ?? (() => Date.parse("2026-12-17T07:10:00Z")),
  };
  if (o.falla) {
    let llamada = 0;
    deps.valorar = vi.fn(async () => {
      const p = todas[llamada++ % todas.length];
      const k = (intentos.get(p.mensaje_id) ?? 0) + 1;
      intentos.set(p.mensaje_id, k);
      if (o.falla!(p, k)) throw new Error("OpenAI 500");
      return { valoracion: ok, modelo: "gpt-4.1" };
    });
  }
  return { deps, todas, guardadas, dias };
}

describe("revisarDia", () => {
  it("revisa todo por lotes y da el día por terminado", async () => {
    const { deps, guardadas, dias } = simulado(LOTE * 2 + 1);
    const r = await revisarDia("2026-12-16", deps);
    expect(guardadas.size).toBe(LOTE * 2 + 1);
    expect(r).toMatchObject({ ok: true, total: 13, revisadas: 13, pendientes: 0, terminado: true, nuevas: { correcta: 13 } });
    expect(dias.at(-1)).toMatchObject({ dia: "2026-12-16", total: 13, revisadas: 13, error: null });
    expect(dias.at(-1)?.terminado_en).toBeTruthy();
    expect(deps.repetir).toHaveBeenCalledWith("¿Cuánto gasté en Makro en noviembre?", [{ nombre: "ficha_proveedor", argumentos: { proveedor: "makro", desde: "2026-11-01", hasta: "2026-11-30" } }]);
  });

  it("hoy no se da por terminado aunque no quede nada", async () => {
    const { deps } = simulado(2);
    expect((await revisarDia("2026-12-17", deps)).terminado).toBe(false);
  });

  it("los fallos y las paradas no gastan IA", async () => {
    const { deps, todas, guardadas } = simulado(2);
    todas[0].respuesta = "Has parado la consulta.";
    todas[1].respuesta = "⚠️ No he conseguido sacar una respuesta de esta consulta.";
    await revisarDia("2026-12-16", deps);
    expect(deps.valorar).not.toHaveBeenCalled();
    expect([...guardadas.values()].map((g) => g.veredicto)).toEqual(["sin_valorar", "fallo_tecnico"]);
  });

  it("si la IA falla, para, apunta el mensaje y no da el día por terminado", async () => {
    const { deps, dias, todas } = simulado(4, { falla: (p) => p.mensaje_id === todas[1].mensaje_id });
    const r = await revisarDia("2026-12-16", deps);
    expect(r.ok).toBe(false);
    expect(r.terminado).toBe(false);
    expect(dias.at(-1)?.error).toBe(`${todas[1].mensaje_id}: OpenAI 500`);
    expect(dias.at(-1)?.terminado_en).toBeNull();
  });

  it("el mismo mensaje que falló la vez anterior se apunta como sin_valorar y sigue", async () => {
    const base = simulado(4);
    const malo = base.todas[1].mensaje_id;
    const { deps, guardadas } = simulado(4, { falla: (p) => p.mensaje_id === malo, dia: { dia: "2026-12-16", error: `${malo}: OpenAI 500` } });
    const r = await revisarDia("2026-12-16", deps);
    expect(r).toMatchObject({ ok: true, terminado: true, revisadas: 4 });
    expect(guardadas.get(malo)).toEqual({ veredicto: "sin_valorar", motivo: "No se pudo revisar: OpenAI 500" });
  });

  it("sin tiempo deja el resto para la siguiente llamada", async () => {
    let t = Date.parse("2026-12-17T07:10:00Z");
    const { deps } = simulado(LOTE * 3, { ahora: () => (t += 60_000) });
    const r = await revisarDia("2026-12-16", deps);
    expect(r.revisadas).toBeLessThan(LOTE * 3);
    expect(r.pendientes).toBe(LOTE * 3 - r.revisadas);
    expect(r.terminado).toBe(false);
  });

  it("revisa de CONCURRENCIA en CONCURRENCIA", async () => {
    let enMarcha = 0;
    let maximo = 0;
    const { deps } = simulado(LOTE);
    deps.valorar = vi.fn(async () => {
      enMarcha++;
      maximo = Math.max(maximo, enMarcha);
      await new Promise((r) => setTimeout(r, 5));
      enMarcha--;
      return { valoracion: ok, modelo: "m" };
    });
    await revisarDia("2026-12-16", deps);
    expect(maximo).toBe(CONCURRENCIA);
  });
});

describe("manejador", () => {
  const peticion = (cuerpo: unknown, metodo = "POST") =>
    new Request("http://x/revisar-chat-ia", { method: metodo, body: metodo === "POST" ? JSON.stringify(cuerpo) : undefined });

  it("sin día revisa ayer (Madrid)", async () => {
    const { deps } = simulado(1);
    const r = await (await crearManejador(deps)(peticion({ accion: "revisar" }))).json();
    expect(r.dia).toBe("2026-12-16");
    expect(ayerMadrid(Date.parse("2026-12-16T23:30:00Z"))).toBe("2026-12-16"); // ya es 17 en Madrid
  });

  it("rechaza acción, día raro o futuro, y respeta la autorización", async () => {
    const { deps } = simulado(1);
    const h = crearManejador(deps);
    expect((await h(peticion({ accion: "otra" }))).status).toBe(400);
    expect((await h(peticion({ accion: "revisar", dia: "16/12/2026" }))).status).toBe(400);
    expect((await h(peticion({ accion: "revisar", dia: "2026-12-18" }))).status).toBe(400);
    expect((await h(peticion(null, "GET"))).status).toBe(405);
    deps.autorizar = vi.fn(async () => ({ ok: false as const, status: 403 as const, response: new Response("no", { status: 403 }) }));
    expect((await crearManejador(deps)(peticion({ accion: "revisar" }))).status).toBe(403);
  });
});
