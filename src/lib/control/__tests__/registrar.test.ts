import { beforeEach, describe, expect, it } from "vitest";
import { _olvidarLecturas, apuntarLectura, asociarFotoALectura, lecturaDeFoto } from "../registrar";

describe("lecturas de etiqueta → foto del vino guardado", () => {
  beforeEach(() => _olvidarLecturas());

  it("encuentra la lectura por la misma foto, o por la encuadrada del lote", () => {
    const leida = new Blob(["a"]);
    const encuadrada = new Blob(["b"]);
    apuntarLectura("lec-1", leida);
    asociarFotoALectura(leida, encuadrada);
    expect(lecturaDeFoto(encuadrada)).toBe("lec-1");
    expect(lecturaDeFoto(leida)).toBe("lec-1");
  });

  it("sin la misma foto, usa la lectura más reciente aún sin usar de la última media hora", () => {
    const ahora = Date.now();
    apuntarLectura("vieja");
    apuntarLectura("nueva");
    expect(lecturaDeFoto(new Blob(["otra"]), ahora)).toBe("nueva");
    expect(lecturaDeFoto(new Blob(["otra"]), ahora)).toBe("vieja"); // la nueva ya está usada
    expect(lecturaDeFoto(new Blob(["otra"]), ahora)).toBeNull();
    apuntarLectura("caducada");
    expect(lecturaDeFoto(new Blob(["x"]), ahora + 31 * 60_000)).toBeNull();
  });
});
