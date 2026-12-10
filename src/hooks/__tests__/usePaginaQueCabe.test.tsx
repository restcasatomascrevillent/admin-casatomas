import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { usePaginaQueCabe } from "@/hooks/usePaginaQueCabe";

describe("usePaginaQueCabe", () => {
  it("sin contenedor medido (jsdom) enseña todas las filas en una sola página", () => {
    const filas = Array.from({ length: 15 }, (_, i) => i);
    const { result } = renderHook(() => usePaginaQueCabe(filas, null));
    expect(result.current.visibles).toEqual(filas);
    expect(result.current.paginas).toBe(1);
    expect(result.current.pagina).toBe(0);
  });

  it("si la página pedida ya no existe se queda en la última", () => {
    const { result } = renderHook(() => usePaginaQueCabe([1, 2, 3], null));
    act(() => result.current.setPagina(5));
    expect(result.current.pagina).toBe(0);
    expect(result.current.visibles).toEqual([1, 2, 3]);
  });
});
