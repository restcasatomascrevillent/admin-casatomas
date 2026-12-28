// Lectura nocturna de facturas: qué enseña «Cargar» de la cola de las 03:00 (lib/facturas/lecturaNocturna.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ consultas: [] as { ops: [string, unknown[]][] }[], respuestas: [] as unknown[] }));
vi.mock("@/integrations/supabase/client", () => {
  const cadena = (ops: [string, unknown[]][]): unknown =>
    new Proxy({}, {
      get(_o, prop: string) {
        if (prop === "then") {
          const n = h.consultas.push({ ops }) - 1;
          return (ok: (v: unknown) => unknown) => Promise.resolve(h.respuestas[n] ?? { data: [], error: null }).then(ok);
        }
        return (...a: unknown[]) => cadena([...ops, [prop, a]]);
      },
    });
  return { supabase: { from: (t: string) => cadena([["from", [t]]]) } };
});

import { agruparNocturnos, leerLecturaNocturna, situacion, textoNocturno, type TrabajoNocturno } from "../lecturaNocturna";

const t = (x: Partial<TrabajoNocturno>): TrabajoNocturno => ({
  id: "1", estado: "programado", nombre_original: "a.pdf", created_at: "2026-12-28T18:00:00Z", terminado_at: null,
  nocturna_dia: null, fallos_nocturnos: 0, error: null, revision_ia: null, ...x,
});

beforeEach(() => {
  h.consultas.length = 0;
  h.respuestas.length = 0;
});

describe("situacion y textoNocturno", () => {
  it("lo recién subido espera a las 03:00", () => {
    expect(situacion(t({}))).toBe("esperando");
    expect(textoNocturno(t({}))).toBe("Se leerá esta madrugada (03:00).");
  });
  it("la tanda en marcha: en cola, leyéndose, reintentando y con Claude", () => {
    const n = { nocturna_dia: "2026-12-29" };
    expect(textoNocturno(t(n))).toBe("En la cola de esta noche.");
    expect(textoNocturno(t({ ...n, estado: "pagina1" }))).toBe("Leyéndose…");
    expect(textoNocturno(t({ ...n, fallos_nocturnos: 2 }))).toBe("Falló y espera su reintento (2 de 3).");
    expect(textoNocturno(t({ ...n, estado: "consolidando", fallos_nocturnos: 2 }))).toBe("Leyéndose (reintento 2 de 3)…");
    expect(situacion(t({ ...n, estado: "revisando", fallos_nocturnos: 4 }))).toBe("revisando");
    expect(textoNocturno(t({ ...n, estado: "revisando", fallos_nocturnos: 4 }))).toMatch(/Claude está revisando/);
  });
  it("un fallido de la noche enseña la explicación de Claude; sin ella, un texto normal (nunca el error técnico)", () => {
    const f = { estado: "fallido", nocturna_dia: "2026-12-29", error: "canceling statement due to statement timeout" };
    expect(textoNocturno(t({ ...f, revision_ia: { explicacion: " El PDF está dañado: vuelve a subirlo. " } }))).toBe("El PDF está dañado: vuelve a subirlo.");
    expect(textoNocturno(t(f))).toBe("No se ha podido leer tras varios intentos.");
  });
  it("lo que se lee al momento (sin tanda) no es de aquí", () => {
    expect(situacion(t({ estado: "pagina1" }))).toBeNull();
    expect(situacion(t({ estado: "fallido" }))).toBeNull();
    expect(situacion(t({ estado: "completado", nocturna_dia: "2026-12-29" }))).toBeNull();
  });
  it("agrupa en esperando, en marcha y fallidos", () => {
    const r = agruparNocturnos([
      t({ id: "a" }), t({ id: "b", nocturna_dia: "2026-12-29" }), t({ id: "c", estado: "revisando", nocturna_dia: "2026-12-29" }),
      t({ id: "d", estado: "fallido", nocturna_dia: "2026-12-29" }), t({ id: "e", estado: "pagina1" }),
    ]);
    expect([r.esperando.map((x) => x.id), r.enMarcha.map((x) => x.id), r.fallidos.map((x) => x.id)]).toEqual([["a"], ["b", "c"], ["d"]]);
  });
});

describe("leerLecturaNocturna", () => {
  const AHORA = Date.parse("2026-12-29T09:00:00Z");
  it("pide la cola y los fallidos de la noche de los últimos 3 días; con usuario, solo los suyos", async () => {
    h.respuestas.push(
      { data: [t({ id: "a" }), t({ id: "x", estado: "pagina1" })], error: null },
      { data: [t({ id: "f", estado: "fallido", nocturna_dia: "2026-12-29" })], error: null },
    );
    const r = await leerLecturaNocturna("u1", AHORA);
    expect(r.map((x) => x.id)).toEqual(["a", "f"]); // el que se lee al momento (x) no sale
    const [cola, fallidos] = h.consultas.map((c) => c.ops);
    expect(cola).toContainEqual(["eq", ["creado_por", "u1"]]);
    expect(cola).toContainEqual(["in", ["estado", ["programado", "revisando", "pendiente", "pagina1", "paginas", "consolidando"]]]);
    expect(fallidos).toContainEqual(["eq", ["estado", "fallido"]]);
    expect(fallidos).toContainEqual(["not", ["nocturna_dia", "is", null]]);
    expect(fallidos).toContainEqual(["gte", ["terminado_at", "2026-12-26T09:00:00.000Z"]]);
  });
  it("sin usuario lee lo de todos", async () => {
    await leerLecturaNocturna(null, AHORA);
    expect(h.consultas[0].ops.some(([m, a]) => m === "eq" && a[0] === "creado_por")).toBe(false);
  });
  it("sin la migración (columnas que no existen) devuelve [] sin error", async () => {
    h.respuestas.push({ data: null, error: { message: "column ocr_trabajos.nocturna_dia does not exist" } });
    expect(await leerLecturaNocturna("u1", AHORA)).toEqual([]);
  });
});
