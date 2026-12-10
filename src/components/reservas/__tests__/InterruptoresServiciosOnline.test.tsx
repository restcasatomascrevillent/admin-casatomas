import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { InterruptoresServiciosOnline } from "../InterruptoresServiciosOnline";

const cambiar = vi.fn();
let bloqueados: string[] = [];
let puedeEditar = true;
vi.mock("@/hooks/useServiciosBloqueados", () => ({
  useServiciosBloqueados: () => ({
    estaBloqueado: (t: string) => bloqueados.includes(t),
    cambiar,
    disponible: true,
    guardando: false,
  }),
}));
const mutate = vi.fn();
let cierres: Array<{ fecha: string; turno: string; origen: string }> = [];
vi.mock("@/hooks/useCierresReserva", () => ({
  useCierresReserva: () => ({ data: { cierres, esquemaPendiente: false } }),
  useCambiarCierre: () => ({ mutate, isPending: false }),
}));
vi.mock("@/hooks/useUserRole", () => ({ useCanAccessSection: () => ({ canAccess: puedeEditar }) }));

const pintar = () =>
  render(
    <TooltipProvider>
      <InterruptoresServiciosOnline fecha="2026-11-10" />
    </TooltipProvider>,
  );

describe("Cerrar comida / Cerrar cena", () => {
  beforeEach(() => {
    cambiar.mockClear();
    mutate.mockClear();
    bloqueados = [];
    cierres = [];
    puedeEditar = true;
  });

  it("cerrar pide confirmación (12/11/2026): «No» no cierra y «Sí, cerrar cena» cierra", async () => {
    pintar();
    fireEvent.click(screen.getByRole("button", { name: /Cerrar cena/ }));
    const dialogo = await screen.findByRole("alertdialog");
    expect(dialogo).toHaveTextContent("¿Cerrar cena?");
    expect(cambiar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "No, dejarla abierta" }));
    expect(cambiar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Cerrar cena/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Sí, cerrar cena" }));
    expect(mutate).toHaveBeenCalledWith({ fecha: "2026-11-10", turnos: ["cena"], cerrar: true }, expect.anything());
    expect(cambiar).not.toHaveBeenCalled();
  });

  it("cerrada en el Calendario (10/12/2026): sale «Cena cerrada» y un toque la abre en el Calendario", () => {
    cierres = [{ fecha: "2026-11-10", turno: "cena", origen: "manual" }];
    pintar();
    expect(screen.getByRole("button", { name: /Cerrar comida/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Cena cerrada/ }));
    expect(mutate).toHaveBeenCalledWith({ fecha: "2026-11-10", turnos: ["cena"], cerrar: false }, expect.anything());
    expect(cambiar).not.toHaveBeenCalled();
  });

  it("un cierre de otro día no cuenta", () => {
    cierres = [{ fecha: "2026-11-11", turno: "cena", origen: "manual" }];
    pintar();
    expect(screen.getByRole("button", { name: /Cerrar cena/ })).toBeInTheDocument();
  });

  it("compacta (móvil): los dos botones en una sola fila y sin ayuda (i)", () => {
    render(
      <TooltipProvider>
        <InterruptoresServiciosOnline fecha="2026-11-10" compacta />
      </TooltipProvider>,
    );
    const fila = screen.getByTestId("interruptores-servicios-online");
    expect(fila).toHaveClass("flex-nowrap");
    expect(fila).not.toHaveClass("flex-wrap");
    expect(screen.getByRole("button", { name: /Cerrar comida/ })).toHaveClass("min-h-11", "min-w-0");
    expect(screen.queryByRole("button", { name: "Qué hace cerrar un servicio" })).toBeNull();
  });

  it("cerrado: botón «Comida cerrada» y un toque la vuelve a abrir", () => {
    bloqueados = ["comida"];
    pintar();
    fireEvent.click(screen.getByRole("button", { name: /Comida cerrada/ }));
    expect(cambiar).toHaveBeenCalledWith("comida", false);
    expect(mutate).not.toHaveBeenCalled();
  });

  it("sin permiso de editar los botones están deshabilitados", () => {
    puedeEditar = false;
    pintar();
    expect((screen.getByRole("button", { name: /Cerrar comida/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
