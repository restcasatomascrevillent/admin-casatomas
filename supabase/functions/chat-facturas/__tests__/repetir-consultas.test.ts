// repetirConsultas (revisión diaria del chat IA): repite cada herramienta con sus argumentos por el mismo
// camino que el bucle y devuelve el resultado que leería el modelo; un fallo no para el resto.
import { describe, expect, it } from "vitest";
import { repetirConsultas } from "../bucle.ts";

function acumulador(modelo: string) {
  return { modelo, llamadas: 0, sumar() { this.llamadas++; }, marcarError() {} };
}

describe("repetirConsultas", () => {
  it("repite las consultas en orden y apunta los fallos sin parar", async () => {
    const llamadas: string[] = [];
    const sb = {
      rpc(fn: string) {
        llamadas.push(fn);
        if (fn === "asociar_termino_agente") return Promise.resolve({ data: null, error: null });
        if (fn === "ranking_agente") return Promise.resolve({ data: null, error: { message: "relation does not exist" } });
        return Promise.resolve({ data: { total_documentos: 3, gasto_total: 100 }, error: null });
      },
      from() { throw new Error("sin tablas"); },
    };
    const r = await repetirConsultas({
      supabase: sb,
      claveOpenAI: "x",
      pregunta: "¿Cuánto llevo gastado?",
      herramientas: [
        { nombre: "estadisticas_globales", argumentos: {} },
        { nombre: "ranking", argumentos: { que: "proveedores" } },
        { nombre: "estadisticas_globales", argumentos: {} },
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      usoChat: acumulador("m") as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      usoEmbed: acumulador("e") as any,
      fetchImpl: (() => { throw new Error("sin red"); }) as unknown as typeof fetch,
    });
    expect(r.map((x) => x.nombre)).toEqual(["estadisticas_globales", "ranking", "estadisticas_globales"]);
    expect(r[0].fallo).toBe(false);
    expect(JSON.parse(r[0].contenido)).toMatchObject({ gasto_total: 100 });
    // La segunda vez se vuelve a consultar (sin memoria entre consultas), no se da por repetida.
    expect(JSON.parse(r[2].contenido)).toMatchObject({ gasto_total: 100 });
    expect(r[1].contenido).toMatch(/error/);
  });
});
