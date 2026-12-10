import { describe, expect, it } from "vitest";
import { conSubconceptos, erroresFactura, facturaSchema, nuevaFactura, nuevaLinea, precioDeSubconceptos, subconceptosConImporte, subconceptosVisibles, totalesRecibo, type Factura } from "../modelo";

const sub = (concepto: string, importe?: number) => ({ id: crypto.randomUUID(), concepto, ...(importe !== undefined ? { importe } : {}) });

describe("subconceptos de un concepto del recibo", () => {
  it("con importes, el precio del concepto es su suma y el total del recibo cuadra", () => {
    const l = conSubconceptos({ ...nuevaLinea("Soporte"), precio: 999 }, [sub("Arreglo de reservas", 40.1), sub("Nuevo informe", 59.9), sub("Llamadas")]);
    expect(subconceptosConImporte(l)).toBe(true);
    expect(precioDeSubconceptos(l)).toBe(100);
    expect(l.precio).toBe(100);
    const f: Factura = { ...nuevaFactura(), numero: "R-1", cliente: { nombre: "Casa Tomás", nif: "", direccion: "", email: "" }, lineas: [{ ...l, concepto: "Soporte" }] };
    expect(totalesRecibo(f).total).toBe(100);
    expect(erroresFactura(f)).toEqual([]);
  });
  it("sin importes son solo texto: el precio puesto a mano no cambia", () => {
    const l = conSubconceptos({ ...nuevaLinea("Módulo"), precio: 30 }, [sub("Carta"), sub("Vinos")]);
    expect(subconceptosConImporte(l)).toBe(false);
    expect(l.precio).toBe(30);
  });
  it("sin subconceptos el concepto queda como los de antes (sin el campo)", () => {
    const l = conSubconceptos({ ...nuevaLinea(), subconceptos: [sub("x", 1)] }, []);
    expect("subconceptos" in l).toBe(false);
  });
  it("los recibos guardados antes se siguen leyendo y los nuevos conservan los subconceptos", () => {
    const antiguo = nuevaFactura();
    expect(facturaSchema.parse(antiguo).lineas[0].subconceptos).toBeUndefined();
    const nuevo = { ...antiguo, lineas: [conSubconceptos(antiguo.lineas[0], [sub("Hosting", 5)])] };
    expect(facturaSchema.parse(nuevo).lineas[0].subconceptos).toEqual(nuevo.lineas[0].subconceptos);
  });
  it("pide descripción en cada subconcepto para emitir, y la vista no enseña los vacíos", () => {
    const l = conSubconceptos({ ...nuevaLinea(), concepto: "Soporte" }, [sub(""), sub("Arreglo", 10)]);
    const f: Factura = { ...nuevaFactura(), numero: "R-1", cliente: { nombre: "Casa Tomás", nif: "", direccion: "", email: "" }, lineas: [l] };
    expect(erroresFactura(f)).toContain("Todos los subconceptos deben tener una descripción.");
    expect(subconceptosVisibles(l).map(s => s.concepto)).toEqual(["Arreglo"]);
  });
});
