import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { InterruptoresFotosPlatos } from "../InterruptoresFotosPlatos";

const mock = vi.hoisted(() => ({ mutate: vi.fn(), casaTomas: false }));
vi.mock("@/hooks/useConfiguracionWeb", () => ({
  useConfiguracionWeb: () => ({
    mostrarFotosPlatos: { casa_tomas: mock.casaTomas, touza: true },
    noDisponible: false,
    isLoading: false,
    isError: false,
    cambiarFotosPlatos: { mutate: mock.mutate, isPending: false },
  }),
}));

beforeEach(() => {
  mock.mutate.mockClear();
  mock.casaTomas = false;
});

describe("Interruptores «Fotos de platos» por web", () => {
  it("enseña el estado de cada web y enciende las de Casa Tomás", () => {
    render(<InterruptoresFotosPlatos />);
    const casaTomas = screen.getByRole("switch", { name: "Fotos de platos en Casa Tomás" });
    expect(casaTomas).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Fotos de platos en Touza" })).toBeChecked();
    fireEvent.click(casaTomas);
    expect(mock.mutate).toHaveBeenCalledWith({ web: "casa_tomas", mostrar: true });
  });

  it("con solo «Ver» enseña el estado sin interruptores", () => {
    render(<InterruptoresFotosPlatos soloLectura />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByText(/apagadas/)).toBeInTheDocument();
  });
});
