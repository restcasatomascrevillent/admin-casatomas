import { describe, expect, it } from "vitest";
import { coincideBusqueda, normalizarBusqueda } from "@/lib/buscadorCarta";

describe("buscador de la carta", () => {
  it("ignora mayúsculas, tildes y espacios de sobra", () => {
    expect(normalizarBusqueda("  Cóctel   de  PIÑA ")).toBe("coctel de pina");
    expect(coincideBusqueda({ nombre: "Cóctel Mojito" }, "coctel")).toBe(true);
    expect(coincideBusqueda({ nombre: "Ostra con caviar" }, "CAVIAR")).toBe(true);
  });

  it("busca en nombre, descripción, categoría y, en los vinos, denominación, región, país y uva", () => {
    expect(coincideBusqueda({ nombre: "Ostra", descripcion: "Con caviar oscietra" }, "oscietra")).toBe(true);
    expect(coincideBusqueda({ nombre: "Paella", categoria: "ARROCES" }, "arroces")).toBe(true);
    expect(coincideBusqueda({ nombre: "Pesquera", denominacion_origen: "Ribera del Duero" }, "ribera")).toBe(true);
    expect(coincideBusqueda({ nombre: "Albariño X", ubicacion_region: "Galicia" }, "galicia")).toBe(true);
    expect(coincideBusqueda({ nombre: "Tinto", ingredientes: "Tempranillo" }, "tempranillo")).toBe(true);
  });

  it("cada palabra puede estar en un campo distinto y en cualquier orden", () => {
    const vino = { nombre: "Pesquera Crianza", categoria: "VINOS TINTOS", denominacion_origen: "Ribera del Duero" };
    expect(coincideBusqueda(vino, "tinto ribera")).toBe(true);
    expect(coincideBusqueda(vino, "blanco ribera")).toBe(false);
  });

  it("sin nada escrito coincide todo; con campos vacíos no falla", () => {
    expect(coincideBusqueda({ nombre: null }, "   ")).toBe(true);
    expect(coincideBusqueda({ nombre: null, descripcion: undefined }, "algo")).toBe(false);
  });
});
