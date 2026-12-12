import { describe, expect, it } from "vitest";
import {
  avanceRappel, formularioDe, formularioVacio, leerNumero, textoEstado, textoPeriodo, textoTramos, validarRappel,
  type FormularioRappel, type Rappel,
} from "../rappels";

const RAPPEL: Rappel = {
  id: 7, proveedor_id: 1, nombre: "Rappel 2026", desde: "2026-01-01", hasta: "2026-12-31", medida: "importe", premio: "porcentaje",
  tramos: [{ desde: 20000, valor: 3 }, { desde: 30000, valor: 5 }], activo: true, estado: "en_curso", acumulado: 18500, importe: 18500,
  siguiente: { desde: 20000, valor: 3, falta: 1500, pct: 3, premio_eur: 600 }, proyeccion: 24734.43, proyeccion_llega: true,
};
const form = (c: Partial<FormularioRappel> = {}): FormularioRappel => ({ ...formularioVacio(new Date(2026, 5, 1)), ...c });

describe("rappels · números tecleados", () => {
  it("entiende miles con punto y decimales con coma", () => {
    expect(leerNumero("20.000")).toBe(20000);
    expect(leerNumero("1.234,56")).toBe(1234.56);
    expect(leerNumero("3,5")).toBe(3.5);
    expect(leerNumero("2.5")).toBe(2.5);
    expect(leerNumero(" 20 000 € ")).toBe(20000);
    expect(leerNumero("3 %")).toBe(3);
    expect(leerNumero("")).toBeNull();
    expect(leerNumero("abc")).toBeNull();
    expect(leerNumero("-5")).toBeNull();
  });
});

describe("rappels · formulario", () => {
  it("uno nuevo propone el año natural", () => {
    expect(form()).toMatchObject({ nombre: "Rappel 2026", desde: "2026-01-01", hasta: "2026-12-31", medida: "importe", premio: "porcentaje" });
  });

  it("válido: ordena los tramos y lo deja listo para guardar", () => {
    const v = validarRappel(form({ tramos: [{ desde: "30.000", valor: "5" }, { desde: "20.000", valor: "3" }, { desde: "", valor: "" }], notas: "  Se abona  en enero " }), 4);
    expect(v).toEqual({
      ok: true,
      datos: {
        proveedor_id: 4, nombre: "Rappel 2026", desde: "2026-01-01", hasta: "2026-12-31", medida: "importe", categoria_id: null,
        premio: "porcentaje", tramos: [{ desde: 20000, valor: 3 }, { desde: 30000, valor: 5 }], notas: "Se abona en enero", activo: true,
      },
    });
  });

  it("al editar manda el id y no el proveedor", () => {
    const v = validarRappel(formularioDe(RAPPEL), 1);
    expect(v.ok && v.datos).toMatchObject({ id: 7, tramos: RAPPEL.tramos });
    expect(v.ok && "proveedor_id" in v.datos).toBe(false);
  });

  it("dice qué falta", () => {
    const error = (c: Partial<FormularioRappel>) => {
      const v = validarRappel(form(c), 1);
      return "error" in v ? v.error : null;
    };
    expect(error({ nombre: "  " })).toMatch(/nombre/);
    expect(error({ hasta: "2025-12-31" })).toMatch(/acaba antes/);
    expect(error({ desde: "" })).toMatch(/fechas/);
    expect(error({})).toMatch(/al menos un objetivo/);
    expect(error({ tramos: [{ desde: "20.000", valor: "" }] })).toMatch(/premio/);
    expect(error({ tramos: [{ desde: "0", valor: "3" }] })).toMatch(/mayor que 0/);
    expect(error({ tramos: [{ desde: "20.000", valor: "120" }] })).toMatch(/100/);
    expect(error({ tramos: [{ desde: "20.000", valor: "3" }, { desde: "30.000", valor: "2" }] })).toMatch(/más premio/);
    expect(error({ tramos: [{ desde: "20.000", valor: "3" }, { desde: "20000", valor: "4" }] })).toMatch(/mismo objetivo/);
  });
});

describe("rappels · cómo va", () => {
  it("tramos y periodo", () => {
    expect(textoTramos(RAPPEL)).toBe("3 % desde 20.000 € · 5 % desde 30.000 €");
    expect(textoPeriodo(RAPPEL)).toBe("Del 01/01/2026 al 31/12/2026 · todas sus compras");
    expect(textoPeriodo({ ...RAPPEL, categoria: "Cervezas" })).toBe("Del 01/01/2026 al 31/12/2026 · solo Cervezas");
    expect(textoTramos({ medida: "litros", premio: "importe", tramos: [{ desde: 5000, valor: 500 }] })).toBe("500 € desde 5.000 l");
  });

  it("en curso sin llegar: lo que llevas, lo que falta y el ritmo", () => {
    expect(textoEstado(RAPPEL)).toBe("Llevas 18.500 € · faltan 1.500 € para el tramo de 3 %. Al ritmo actual acabarías en 24.734 €: llegas.");
    expect(avanceRappel(RAPPEL)).toBe(93);
  });

  it("con un tramo alcanzado y otro por delante", () => {
    const r: Rappel = {
      ...RAPPEL, acumulado: 21340, alcanzado: { desde: 20000, valor: 3, pct: 3, premio_eur: 640.2 },
      siguiente: { desde: 30000, valor: 5, falta: 8660, pct: 5, premio_eur: 1500 }, proyeccion: 26000, proyeccion_llega: false,
    };
    expect(textoEstado(r)).toBe(
      "Llevas 21.340 € · tramo de 3 % ya alcanzado: 640,20 € de rappel · faltan 8.660 € para el siguiente tramo de 5 %. Al ritmo actual acabarías en 26.000 €: no llegas.",
    );
    expect(avanceRappel(r)).toBe(71);
  });

  it("futuro, terminado y con todo conseguido", () => {
    expect(textoEstado({ ...RAPPEL, estado: "futuro", desde: "2027-01-01" })).toBe("Empieza el 01/01/2027.");
    expect(textoEstado({ ...RAPPEL, estado: "terminado", proyeccion: undefined })).toBe("Llevas 18.500 €. Periodo cerrado sin llegar al objetivo.");
    const todo: Rappel = { ...RAPPEL, acumulado: 31000, siguiente: undefined, alcanzado: { desde: 30000, valor: 5, premio_eur: 1550 }, proyeccion: undefined };
    expect(textoEstado(todo)).toBe("Llevas 31.000 € · tramo de 5 % ya alcanzado: 1.550 € de rappel.");
    expect(avanceRappel(todo)).toBe(100);
  });
});
