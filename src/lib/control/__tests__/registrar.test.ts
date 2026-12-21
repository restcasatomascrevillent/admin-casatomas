import { describe, expect, it } from "vitest";
import { apuntarLectura, asociarFotoALectura, enlazarCopiaDeFoto, lecturaDeFoto } from "../registrar";

describe("identificador que une la lectura de la etiqueta con la subida del vino", () => {
  it("la misma foto que se leyó, o la encuadrada del lote", () => {
    const leida = new Blob(["a"]);
    const encuadrada = new Blob(["b"]);
    apuntarLectura("lec-1", leida);
    asociarFotoALectura(leida, encuadrada);
    expect(lecturaDeFoto(encuadrada)).toBe("lec-1");
    expect(lecturaDeFoto(leida)).toBe("lec-1");
  });

  it("móvil: se lee la copia reducida y se guarda la original, con el mismo identificador", () => {
    const original = new Blob(["grande"]);
    const reducida = new Blob(["peq"]);
    enlazarCopiaDeFoto(original, reducida);
    apuntarLectura("lec-2", reducida);
    expect(lecturaDeFoto(original)).toBe("lec-2");
    // También si la copia se enlaza después de leerla.
    const original2 = new Blob(["grande2"]);
    const reducida2 = new Blob(["peq2"]);
    apuntarLectura("lec-3", reducida2);
    enlazarCopiaDeFoto(original2, reducida2);
    expect(lecturaDeFoto(original2)).toBe("lec-3");
  });

  it("una foto que no se leyó no se une a ninguna lectura, aunque haya una reciente", () => {
    apuntarLectura("lec-4", new Blob(["x"]));
    expect(lecturaDeFoto(new Blob(["otra"]))).toBeNull();
    expect(lecturaDeFoto(null)).toBeNull();
  });

  it("si se vuelve a leer la misma foto, vale la última lectura", () => {
    const foto = new Blob(["a"]);
    apuntarLectura("primera", foto);
    apuntarLectura("segunda", foto);
    expect(lecturaDeFoto(foto)).toBe("segunda");
  });
});
