import { describe, expect, it } from "vitest";
import { ahorroTotal, estadoVigencia, formatoEuros, problemaConArchivo, textoAhorro, type FuenteConocimiento } from "@/lib/facturas/conocimiento";

const fuente = (o: Partial<FuenteConocimiento>): FuenteConocimiento => ({
  id: "x", tipo: "tarifa", titulo: "T", proveedor: null, proveedor_id: null, fecha_documento: null, vigente_hasta: null, descuento_pct: 0,
  notas: null, nombre_archivo: null, lineas_leidas: 0, lineas_casadas: 0, resumen: null, comparado_en: null, activa: true, creado_en: "2026-12-17", ...o,
});

describe("base de conocimiento de Facturas", () => {
  it("estado de vigencia", () => {
    expect(estadoVigencia(fuente({}), "2026-12-17")).toBe("vigente");
    expect(estadoVigencia(fuente({ activa: false }), "2026-12-17")).toBe("archivada");
    expect(estadoVigencia(fuente({ vigente_hasta: "2026-12-16" }), "2026-12-17")).toBe("caducada");
    expect(estadoVigencia(fuente({ vigente_hasta: "2026-12-30" }), "2026-12-17")).toBe("caduca_pronto");
    expect(estadoVigencia(fuente({ vigente_hasta: "2027-03-31" }), "2026-12-17")).toBe("vigente");
  });

  it("ahorro total: solo tarifas activas y vigentes", () => {
    const r = ahorroTotal([
      fuente({ resumen: { productos_interesa: 3, ahorro_anual_interesa: 1000.111 } }),
      fuente({ resumen: { interesa: 2, ahorro_anual_interesa: 50 } }),
      fuente({ activa: false, resumen: { productos_interesa: 9, ahorro_anual_interesa: 9999 } }),
      fuente({ vigente_hasta: "2026-01-01", resumen: { productos_interesa: 9, ahorro_anual_interesa: 9999 } }),
      fuente({ tipo: "documento" }),
    ], "2026-12-17");
    expect(r).toEqual({ productos: 5, euros: 1050.11, tarifas: 2 });
  });

  it("archivos admitidos", () => {
    expect(problemaConArchivo({ name: "t.xlsx", type: "", size: 10 }, "tarifa")).toBeNull();
    expect(problemaConArchivo({ name: "t.txt", type: "text/plain", size: 10 }, "tarifa")).toMatch(/PDF, Excel/);
    expect(problemaConArchivo({ name: "t.txt", type: "text/plain", size: 10 }, "documento")).toBeNull();
    expect(problemaConArchivo({ name: "c.docx", type: "", size: 10 }, "documento")).toMatch(/Word/);
    expect(problemaConArchivo({ name: "t.pdf", type: "", size: 0 }, "tarifa")).toMatch(/vacío/);
    expect(problemaConArchivo({ name: "t.pdf", type: "", size: 9 * 1024 * 1024 }, "tarifa")).toMatch(/8 MB/);
  });

  it("textos", () => {
    expect(formatoEuros(1234.5)).toBe("1.234,50 €");
    expect(formatoEuros(1234567.891)).toBe("1.234.567,89 €");
    expect(textoAhorro(null)).toBeNull();
    expect(textoAhorro({ productos_interesa: 0 })).toBe("Nada más barato que lo que pagas");
    expect(textoAhorro({ productos_interesa: 1, ahorro_anual_interesa: 12 })).toBe("1 más barato · 12,00 €/año");
  });
});
