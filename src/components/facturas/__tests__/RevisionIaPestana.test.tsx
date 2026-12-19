import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { DatosRevision } from "@/hooks/useRevisionChatIa";

let datos: DatosRevision | undefined;
const decidir = vi.fn();
const revisar = vi.fn();
vi.mock("@/hooks/useRevisionChatIa", () => ({
  useRevisionChatIa: () => ({ data: datos, isLoading: false, error: null }),
  useDecidirRevision: () => ({ mutate: decidir, isPending: false }),
  useRevisarAhora: () => ({ mutate: revisar, isPending: false }),
}));

import { RevisionIaPestana } from "../RevisionIaPestana";

const base = {
  conversacion_id: null, preguntado_en: "2026-12-16T09:00:00Z", respuesta: "No hay compras de Makro.",
  tipo_fallo: null, motivo: null, respuesta_correcta: null, confianza: 0.9, senales: null, decision: "pendiente" as const,
};

describe("RevisionIaPestana", () => {
  beforeEach(() => {
    decidir.mockReset();
    revisar.mockReset();
    datos = {
      disponible: true,
      dias: [{ dia: "2026-12-16", total: 2, revisadas: 2, ultimo_intento: null, terminado_en: "2026-12-17T06:05:00Z", error: null }],
      revisiones: [
        { ...base, id: 1, mensaje_id: "a", dia: "2026-12-16", pregunta: "¿Cuánto gasté en Makro?", veredicto: "incorrecta",
          tipo_fallo: "no_hay_falso", motivo: "Sí hay 3 facturas de Makro en noviembre.", respuesta_correcta: "1.234,56 € sin IVA.",
          senales: { valoracion: -1 } },
        { ...base, id: 2, mensaje_id: "b", dia: "2026-12-16", pregunta: "Última factura de Garre", veredicto: "correcta" },
      ],
    };
  });

  it("el botón avisa de lo que hay por mirar y el panel enseña el fallo con lo que debería decir", () => {
    render(<RevisionIaPestana />);
    const boton = screen.getByTestId("revision-ia-pestana");
    expect(boton.textContent).toContain("IA · 1 por mirar");
    fireEvent.click(boton);
    expect(screen.getByText("Revisión diaria del chat IA")).toBeTruthy();
    expect(screen.getByText("¿Cuánto gasté en Makro?")).toBeTruthy();
    expect(screen.getByText("Dijo «no hay» y sí había")).toBeTruthy();
    expect(screen.getByText("1.234,56 € sin IVA.")).toBeTruthy();
    expect(screen.getByText(/Ver las 1 que está bien/)).toBeTruthy();
    expect(screen.queryByText("Última factura de Garre")).toBeNull();
    fireEvent.click(screen.getByText("Sí, está mal"));
    expect(decidir).toHaveBeenCalledWith({ id: 1, decision: "confirmado" }, expect.anything());
  });

  it("sin la migración aplicada no sale", () => {
    datos = { disponible: false, revisiones: [], dias: [] };
    const { container } = render(<RevisionIaPestana />);
    expect(container.textContent).toBe("");
  });
});
