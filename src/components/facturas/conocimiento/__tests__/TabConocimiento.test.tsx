import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { TabConocimiento } from "../TabConocimiento";
import type { FuenteConocimiento } from "@/lib/facturas/conocimiento";

const fuentes: FuenteConocimiento[] = [
  {
    id: "1", tipo: "tarifa", titulo: "Tarifa Levante 2027", proveedor: "Aceites Levante", proveedor_id: 2, fecha_documento: "2026-12-15",
    vigente_hasta: null, descuento_pct: 5, notas: null, nombre_archivo: "levante.xlsx", lineas_leidas: 120, lineas_casadas: 14,
    resumen: { productos_interesa: 3, ahorro_anual_interesa: 1234.5 }, comparado_en: "2026-12-17", activa: true, creado_en: "2026-12-17",
  },
  {
    id: "2", tipo: "nota", titulo: "Makro: 5 % por volumen", proveedor: "Makro", proveedor_id: 1, fecha_documento: null,
    vigente_hasta: null, descuento_pct: 0, notas: null, nombre_archivo: null, lineas_leidas: 1, lineas_casadas: 0,
    resumen: null, comparado_en: null, activa: false, creado_en: "2026-12-16",
  },
];

const mutacion = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
vi.mock("@/hooks/useConocimiento", () => ({
  useFuentesConocimiento: () => ({ data: { fuentes, faltaMigracion: false }, isLoading: false, error: null }),
  useActualizarConocimiento: () => mutacion,
  useBorrarConocimiento: () => mutacion,
  useRecompararTarifa: () => mutacion,
  useSubirConocimiento: () => mutacion,
  useLineasTarifa: () => ({ data: [], isLoading: false }),
  useTextoDocumento: () => ({ data: "", isLoading: false }),
}));

describe("Facturas › Conocimiento", () => {
  it("enseña el ahorro posible, las entradas y sus datos", () => {
    render(<TabConocimiento puedeEditar onPreguntar={vi.fn()} />);
    expect(screen.getByText(/3 productos salen más baratos en tus tarifas/)).toBeInTheDocument();
    expect(screen.getByText("1.234,50 € al año")).toBeInTheDocument();
    expect(screen.getByText("Tarifa Levante 2027")).toBeInTheDocument();
    expect(screen.getByText(/120 artículos, 14 que compras/)).toBeInTheDocument();
    expect(screen.getByText("−5 %")).toBeInTheDocument();
    expect(screen.getByText("Archivada")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Tarifa$/ })).toBeInTheDocument();
  });

  it("sin «Editar» no hay botones de subir ni menú; las preguntas de ejemplo van al chat", async () => {
    const preguntar = vi.fn();
    const { rerender } = render(<TabConocimiento puedeEditar={false} />);
    expect(screen.queryByRole("button", { name: /Documento$/ })).toBeNull();
    expect(screen.queryByLabelText(/Opciones de/)).toBeNull();
    rerender(<TabConocimiento puedeEditar onPreguntar={preguntar} />);
    fireEvent.click(screen.getByRole("button", { name: /más barato el aceite/ }));
    expect(preguntar).toHaveBeenCalledWith("¿Dónde está más barato el aceite de oliva?");
  });

  it("filtra por tipo", async () => {
    render(<TabConocimiento puedeEditar />);
    fireEvent.click(screen.getByRole("button", { name: "Notas (1)" }));
    expect(screen.queryByText("Tarifa Levante 2027")).toBeNull();
    expect(screen.getByText("Makro: 5 % por volumen")).toBeInTheDocument();
  });
});
