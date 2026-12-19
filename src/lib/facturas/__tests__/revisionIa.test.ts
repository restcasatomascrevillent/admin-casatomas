import { describe, expect, it } from "vitest";
import { ordenarRevisiones, resumenPorDia, type RevisionChatIa, textoBoton, textoDia } from "../revisionIa";

let n = 0;
const rev = (o: Partial<RevisionChatIa>): RevisionChatIa => ({
  id: ++n, mensaje_id: `m${n}`, conversacion_id: null, dia: "2026-12-16", preguntado_en: "2026-12-16T09:00:00Z",
  pregunta: "q", respuesta: "r", veredicto: "correcta", tipo_fallo: null, motivo: null, respuesta_correcta: null,
  confianza: 0.9, senales: null, decision: "pendiente", ...o,
});

describe("revisionIa", () => {
  it("resume cada día: acierto sobre las valoradas, por decidir y pendientes", () => {
    const r = resumenPorDia(
      [
        rev({}), rev({}), rev({ veredicto: "mejorable" }), rev({ veredicto: "incorrecta", decision: "confirmado" }),
        rev({ veredicto: "sin_valorar" }), rev({ dia: "2026-12-15" }),
      ],
      [
        { dia: "2026-12-16", total: 7, revisadas: 6, ultimo_intento: null, terminado_en: null, error: "x: OpenAI 500" },
        { dia: "2026-12-14", total: 0, revisadas: 0, ultimo_intento: null, terminado_en: "2026-12-15T07:00:00Z", error: null },
      ],
    );
    expect(r.map((d) => d.dia)).toEqual(["2026-12-16", "2026-12-15", "2026-12-14"]);
    expect(r[0]).toMatchObject({ total: 7, correctas: 2, mejorables: 1, incorrectas: 1, sinValorar: 1, acierto: 50, porDecidir: 1, pendientes: 2, terminado: false, error: "x: OpenAI 500" });
    expect(r[1]).toMatchObject({ total: 1, acierto: 100, porDecidir: 0 });
    expect(r[2]).toMatchObject({ total: 0, acierto: null, terminado: true });
  });

  it("ordena primero lo que hay que mirar", () => {
    const l = ordenarRevisiones([
      rev({ veredicto: "correcta", preguntado_en: "2026-12-16T08:00:00Z" }),
      rev({ veredicto: "mejorable" }),
      rev({ veredicto: "incorrecta", preguntado_en: "2026-12-16T10:00:00Z" }),
      rev({ veredicto: "incorrecta", preguntado_en: "2026-12-16T07:00:00Z" }),
    ]);
    expect(l.map((x) => [x.veredicto, x.preguntado_en?.slice(11, 13)])).toEqual([
      ["incorrecta", "07"], ["incorrecta", "10"], ["mejorable", "09"], ["correcta", "08"],
    ]);
  });

  it("texto del botón y de los días", () => {
    const [d] = resumenPorDia([rev({}), rev({ veredicto: "incorrecta" })], []);
    expect(textoBoton(d)).toEqual({ corto: "IA · 1 por mirar", aviso: true });
    const [bien] = resumenPorDia([rev({}), rev({ veredicto: "incorrecta", decision: "descartado" })], []);
    expect(textoBoton(bien)).toEqual({ corto: "IA 50 % bien", aviso: false });
    expect(textoBoton(undefined).corto).toBe("Revisión IA");
    expect(textoDia("2026-12-16")).toBe("mié, 16 dic");
  });
});
