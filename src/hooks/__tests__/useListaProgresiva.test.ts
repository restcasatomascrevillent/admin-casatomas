import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { elementosVisibles, LOTE_LISTA, useListaProgresiva } from "@/hooks/useListaProgresiva";

describe("elementosVisibles", () => {
  it("pinta un lote de entrada y uno más cada vez", () => {
    expect(elementosVisibles(300, 1)).toBe(LOTE_LISTA);
    expect(elementosVisibles(300, 3)).toBe(LOTE_LISTA * 3);
  });

  it("nunca pasa del total", () => {
    expect(elementosVisibles(10, 1)).toBe(10);
    expect(elementosVisibles(30, 5)).toBe(30);
  });
});

describe("useListaProgresiva", () => {
  it("sin IntersectionObserver (jsdom) pinta la lista entera", () => {
    const { result } = renderHook(() => useListaProgresiva(300, "todos"));
    expect(result.current.visibles).toBe(300);
    expect(result.current.quedan).toBe(0);
  });
});
