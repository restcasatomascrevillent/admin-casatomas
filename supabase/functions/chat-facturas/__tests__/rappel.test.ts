import { describe, expect, it } from "vitest";
import {
  bloqueRappel, cantidadEs, esConsultaDePrecio, fechaEs, frasesRappel, MAX_PROVEEDORES_RAPPEL, NOTA_RAPPEL,
  numeroEs, pctEs, precioConRappel, precioEs, preciosDeResultado,
} from "../rappel.ts";
import { prepararLlamada, TOOLS } from "../herramientas.ts";

// Un rappel tal como lo devuelve rappels_agente (migración 20261230100000).
const ANUAL = {
  proveedor: "DISTRIBUCIONES DE BEBIDAS CATRAL, S.L.", nombre: "Rappel 2026", desde: "2026-01-01", hasta: "2026-12-31",
  medida: "importe", premio: "porcentaje", estado: "en_curso", acumulado: 18500, importe: 18500, aplica: true,
  siguiente: { desde: 20000, valor: 3, falta: 1500, pct: 3, premio_eur: 600 },
  proyeccion: 24734.43, proyeccion_llega: true,
};

describe("rappel · formato", () => {
  it("números, precios, porcentajes, cantidades y fechas en español", () => {
    expect(numeroEs(1234.5)).toBe("1.234,50");
    expect(numeroEs(1234567.891, 0)).toBe("1.234.568");
    expect(precioEs(12.4)).toBe("12,40 €");
    expect(precioEs(0.4567)).toBe("0,4567 €");
    expect(pctEs(3)).toBe("3 %");
    expect(pctEs(2.5)).toBe("2,5 %");
    expect(cantidadEs(18500, "importe")).toBe("18.500 €");
    expect(cantidadEs(1200, "litros")).toBe("1.200 l");
    expect(cantidadEs(350.5, "kilos")).toBe("350,5 kg");
    expect(fechaEs("2026-12-31")).toBe("31/12/2026");
  });

  it("el precio con rappel se redondea como una línea de factura", () => {
    expect(precioConRappel(12, 3)).toBe(11.64);
    expect(precioConRappel(41.85, 5)).toBe(39.76);
    expect(precioConRappel(0.5, 3)).toBe(0.485);
  });
});

describe("rappel · precios del resultado", () => {
  it("solo las consultas de precio llevan rappel", () => {
    expect(esConsultaDePrecio("compras_producto_agente")).toBe(true);
    expect(esConsultaDePrecio("historial_precios_agente")).toBe(true);
    expect(esConsultaDePrecio("ficha_proveedor_agente")).toBe(false);
  });

  it("primero la última factura, después el último precio de cada proveedor (el coste real si lo hay)", () => {
    const r = preciosDeResultado({
      ultima_factura: { proveedor: "Catral", producto: "HEINEKEN 1/3", unidad: "caja", precio_unitario: 25.57 },
      por_proveedor: [
        { proveedor: "CATRAL", unidad: "caja", ultimo_precio: 25.57 },
        { proveedor: "Makro", unidad: "caja", ultimo_precio: 27, ultimo_coste_efectivo: 26.1 },
        { proveedor: "Sin precio", ultimo_precio: null },
      ],
    });
    expect(r.producto).toBe("HEINEKEN 1/3");
    expect(r.precios).toEqual([
      { proveedor: "Catral", precio: 25.57, unidad: "caja" },
      { proveedor: "Makro", precio: 26.1, unidad: "caja" },
    ]);
  });

  it("sin datos, con error o sin precio: nada", () => {
    expect(preciosDeResultado({ sin_datos: true, ultima_factura: { proveedor: "X", precio_unitario: 1 } }).precios).toEqual([]);
    expect(preciosDeResultado({ error: "x" }).precios).toEqual([]);
    expect(preciosDeResultado([{ proveedor: "X" }]).precios).toEqual([]);
    expect(preciosDeResultado(null).precios).toEqual([]);
    expect(preciosDeResultado({ total_documentos: 3 }).precios).toEqual([]);
  });

  it("como mucho cuatro proveedores", () => {
    const por_proveedor = Array.from({ length: 9 }, (_, i) => ({ proveedor: `P${i}`, ultimo_precio: 10 + i }));
    expect(preciosDeResultado({ por_proveedor }).precios).toHaveLength(MAX_PROVEEDORES_RAPPEL);
  });
});

describe("rappel · frases", () => {
  it("aún no alcanzado: «si se cumple… te saldría a», con lo que falta y el ritmo", () => {
    expect(frasesRappel(ANUAL, 12)).toEqual([
      "Si se cumple el rappel «Rappel 2026» (3 % al llegar a 20.000 € antes del 31/12/2026; llevas 18.500 €, faltan 1.500 €): " +
      "te saldría a 11,64 € en vez de 12,00 €. Al ritmo actual acabarías en 24.734 €: llegarías.",
    ]);
  });

  it("tramo alcanzado y otro por encima: «te sale a» y «si llegas… sube al»", () => {
    const r = {
      ...ANUAL, acumulado: 21340, proyeccion: 26000, proyeccion_llega: false,
      alcanzado: { desde: 20000, valor: 3, pct: 3, premio_eur: 640.2 },
      siguiente: { desde: 30000, valor: 5, falta: 8660, pct: 5, premio_eur: 1500 },
    };
    expect(frasesRappel(r, 12)).toEqual([
      "Rappel «Rappel 2026» ya alcanzado (3 % por pasar de 20.000 €; llevas 21.340 €): te sale a 11,64 € en vez de 12,00 €.",
      "Si llegas a 30.000 € antes del 31/12/2026 (faltan 8.660 €) sube al 5 %: te saldría a 11,40 € en vez de 12,00 €. " +
      "Al ritmo actual acabarías en 26.000 €: no llegarías.",
    ]);
  });

  it("último tramo alcanzado: solo «te sale a»", () => {
    const r = { ...ANUAL, acumulado: 31000, siguiente: undefined, proyeccion: undefined, proyeccion_llega: undefined, alcanzado: { desde: 30000, valor: 5, pct: 5 } };
    expect(frasesRappel(r, 12)).toEqual([
      "Rappel «Rappel 2026» ya alcanzado (5 % por pasar de 30.000 €; llevas 31.000 €): te sale a 11,40 € en vez de 12,00 €.",
    ]);
  });

  it("en litros, de una familia y con premio fijo: dice el importe y su porcentaje equivalente", () => {
    const r = {
      proveedor: "Catral", nombre: "Cerveza 2026", hasta: "2026-12-31", medida: "litros", categoria: "Cervezas", premio: "importe",
      acumulado: 3200, aplica: true, siguiente: { desde: 5000, valor: 500, falta: 1800, pct: 7.14, premio_eur: 500 },
    };
    expect(frasesRappel(r, 25.57)).toEqual([
      "Si se cumple el rappel «Cerveza 2026» (500 €, un 7,14 % al llegar a 5.000 l en Cervezas antes del 31/12/2026; llevas 3.200 l, " +
      "faltan 1.800 l): te saldría a 23,74 € en vez de 25,57 €.",
    ]);
    // Sin saber si el producto es de esa familia, se avisa.
    expect(frasesRappel({ ...r, aplica: undefined }, 25.57)[0]).toMatch(/^Solo si este producto cuenta como Cervezas: Si se cumple el rappel/);
  });

  it("sin porcentaje calculable (premio fijo sin compras todavía): no dice nada", () => {
    expect(frasesRappel({ nombre: "X", medida: "litros", premio: "importe", acumulado: 0, siguiente: { desde: 100, valor: 50, falta: 100 } }, 10)).toEqual([]);
  });
});

describe("rappel · bloque del resultado", () => {
  const precios = [{ proveedor: "Catral", precio: 12, unidad: "botella" }, { proveedor: "Makro", precio: 11 }];

  it("frases por proveedor, casando por el nombre pedido (el de la factura puede no ser el canónico)", () => {
    const b = bloqueRappel(precios, { rappels: [{ ...ANUAL, pedido: ["Catral"] }] });
    expect(b).toEqual({
      como_leer: NOTA_RAPPEL,
      proveedores: [{ proveedor: "Catral", precio_factura: 12, unidad: "botella", lineas: [expect.stringContaining("te saldría a 11,64 €")] }],
    });
    // Por el nombre canónico también (sin acentos ni mayúsculas).
    expect(bloqueRappel([{ proveedor: "distribuciones de bebidas catral, s.l.", precio: 12 }], { rappels: [ANUAL] })?.proveedores).toHaveLength(1);
  });

  it("sin rappels, con una respuesta rara o si no aplican: null", () => {
    expect(bloqueRappel(precios, { rappels: [], sin_rappel: true })).toBeNull();
    expect(bloqueRappel(precios, { total_documentos: 3, gasto_total: 100 })).toBeNull();
    expect(bloqueRappel(precios, null)).toBeNull();
    expect(bloqueRappel([], { rappels: [ANUAL] })).toBeNull();
    expect(bloqueRappel(precios, { rappels: [{ ...ANUAL, pedido: ["Catral"], aplica: false }] })).toBeNull();
    expect(bloqueRappel(precios, { rappels: [{ ...ANUAL, pedido: ["Otro proveedor"] }] })).toBeNull();
  });

  it("como mucho dos rappels por proveedor", () => {
    const tres = [1, 2, 3].map((i) => ({ ...ANUAL, nombre: `R${i}`, pedido: ["Catral"] }));
    expect(bloqueRappel(precios, { rappels: tres })?.proveedores[0].lineas).toHaveLength(2);
  });
});

describe("rappel · herramienta `rappels`", () => {
  it("se traduce a rappels_agente, con los próximos y los recién cerrados", () => {
    expect(prepararLlamada("rappels", { proveedor: " Catral " })).toMatchObject({
      tipo: "rpc", rpc: "rappels_agente",
      params: { p_proveedores: ["Catral"], p_producto: null, p_hoy: null, p_solo_vigentes: false },
      notaRespuesta: expect.stringContaining("No calcules nada"),
    });
    expect(prepararLlamada("rappels", { proveedor: null })).toMatchObject({ params: { p_proveedores: null } });
    expect(TOOLS.find((t) => t.function.name === "rappels")!.function.parameters.required).toEqual(["proveedor"]);
  });
});
