/**
 * Familias de vinos (17/12/2026, dueño: «que se ordene por familias, por ejemplo los de Pago de
 * Carraovejas juntos»). Nombres reales de la carta.
 */
import { describe, expect, it } from "vitest";
import { agruparPorFamilia, clavePorNombre, familiaConocida, familiasDeVinos, ordenarPorFamilia } from "../familias-vino";

const vinos = (...nombres: string[]) => nombres.map((nombre, i) => ({ id: `v${i}`, nombre }));

describe("familiaConocida", () => {
  it("junta los vinos de un mismo grupo aunque el nombre no empiece igual", () => {
    for (const n of ["Pago de Carraovejas 2023", "Carraovejas El Anejón 2018 (Magnum)", "Ossian", "Mein (Castes Brancas) 2024", "Emilio Rojo Castes Branco 2022"]) {
      expect(familiaConocida(n)?.nombre).toBe("Pago de Carraovejas");
    }
    for (const n of ["Único 2010 (Vega Sicilia)", "Vega Sicilia Valbuena 2019", "Alión 2020", "Macán Clásico 2020"]) {
      expect(familiaConocida(n)?.nombre).toBe("Vega Sicilia");
    }
    expect(familiaConocida("Lagar de Cervera 2024")?.nombre).toBe("La Rioja Alta");
    expect(familiaConocida("L. Roederer Collection 243")?.nombre).toBe("Louis Roederer");
  });

  it("solo palabras enteras; «Emilio Moro» no es «Emilio Rojo»", () => {
    expect(familiaConocida("Monúnico")).toBeNull();
    expect(familiaConocida("Emilio Moro La Revelía")?.nombre).toBe("Emilio Moro");
    expect(familiaConocida("Agustí Torelló Mata")?.nombre).toBe("Agustí Torelló Mata");
  });
});

describe("clavePorNombre", () => {
  it("hasta la primera palabra propia, sin añada ni formato", () => {
    expect(clavePorNombre("Tomás Postigo 2022 (Magnum)")).toEqual({ clave: "tomas postigo", nombre: "Tomás Postigo" });
    expect(clavePorNombre("Pago de los Capellanes Crianza 2022")).toEqual({ clave: "pago de los capellanes", nombre: "Pago de los Capellanes" });
    expect(clavePorNombre("Dominio de Calogía Doble M 2020")?.clave).toBe("dominio de calogia");
    expect(clavePorNombre("G.H. Martel Premier Cru")?.nombre).toBe("G.H. Martel");
    expect(clavePorNombre("2020")).toBeNull();
  });
});

describe("familiasDeVinos y agrupar", () => {
  it("solo hay familia si la comparten dos vinos; nombres de pila y «Dominio» no juntan bodegas distintas", () => {
    const f = familiasDeVinos(vinos("Juan Valdelana", "Juan Gil Nácar", "Dominio de Calogía 2020", "Dominio del Pidio 2021", "Juan Valdelana Finca La Media Luna"));
    expect(f.get("v0")).toBe("Juan Valdelana");
    expect(f.get("v4")).toBe("Juan Valdelana");
    expect(f.has("v1")).toBe(false);
    expect(f.has("v2")).toBe(false);
    expect(f.has("v3")).toBe(false);
  });

  it("alarga el nombre con «de …» o «& …» si todos lo comparten", () => {
    const f = familiasDeVinos(vinos("Casar de Burbia Hombros", "Casar de Burbia Godello", "Juvé & Camps Milesimé", "Juvé & Camps Gran Juvé", "Pazo Señorans Albariño 2025", "Pazo Señorans Albariño Selección"));
    expect(f.get("v0")).toBe("Casar de Burbia");
    expect(f.get("v2")).toBe("Juvé & Camps");
    expect(f.get("v4")).toBe("Pazo Señorans");
  });

  it("agrupa: familias por nombre y, al final, el resto; dentro, el orden que traía", () => {
    const grupos = agruparPorFamilia(vinos("Pago de Carraovejas 2023", "Krug", "Ossian", "Vega Sicilia Valbuena 2019", "Alión 2020", "Arzuaga 2022"));
    expect(grupos.map((g) => [g.familia, g.vinos.map((v) => v.nombre)])).toEqual([
      ["Pago de Carraovejas", ["Pago de Carraovejas 2023", "Ossian"]],
      ["Vega Sicilia", ["Vega Sicilia Valbuena 2019", "Alión 2020"]],
      [null, ["Arzuaga 2022", "Krug"]],
    ]);
  });

  it("orden plano: la familia en su sitio alfabético y sus vinos juntos", () => {
    expect(ordenarPorFamilia(vinos("Ossian", "Krug", "Pago de Carraovejas 2023", "Arzuaga 2022")).map((v) => v.nombre)).toEqual([
      "Arzuaga 2022",
      "Krug",
      "Ossian",
      "Pago de Carraovejas 2023",
    ]);
  });
});
