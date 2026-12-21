import { describe, expect, it } from "vitest";
import { scrollCorregido } from "@/hooks/useScrollAtascado";

const iphone = { altoDocumento: 844, altoVentana: 844, altoVisible: 844 };

describe("scrollCorregido", () => {
  it("no toca una página que está en su sitio", () => {
    expect(scrollCorregido({ ...iphone, scrollY: 0 })).toBeNull();
  });

  it("devuelve arriba la página que se quedó subida sin tener scroll (captura del 21/12/2026)", () => {
    expect(scrollCorregido({ ...iphone, scrollY: 105 })).toBe(0);
  });

  it("con el teclado abierto no corrige: iOS sube la página para enseñar el campo", () => {
    expect(scrollCorregido({ ...iphone, altoVisible: 508, scrollY: 105 })).toBeNull();
  });

  it("respeta el scroll normal de una página larga", () => {
    expect(scrollCorregido({ ...iphone, altoDocumento: 2000, scrollY: 600 })).toBeNull();
    expect(scrollCorregido({ ...iphone, altoDocumento: 2000, scrollY: 1156 })).toBeNull();
  });

  it("en una página larga pasada de su final, vuelve al final", () => {
    expect(scrollCorregido({ ...iphone, altoDocumento: 2000, scrollY: 1300 })).toBe(1156);
  });
});
