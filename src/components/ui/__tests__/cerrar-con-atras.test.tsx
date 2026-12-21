import { useState } from "react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { capasDelEstado } from "@/components/ui/cerrar-con-atras";

// «Atrás» del móvil (Android) cierra la ventana abierta en vez de salir de la pantalla.

const matchMediaOriginal = window.matchMedia;

function simularDedo(coarse: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: coarse && query.includes("coarse"),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

function Prueba({ bloquearEscape = false }: { bloquearEscape?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button onClick={() => setAbierto(true)}>Abrir</button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent onEscapeKeyDown={(e) => bloquearEscape && e.preventDefault()}>
          <DialogTitle>Editar vino</DialogTitle>
          <button onClick={() => setAbierto(false)}>Guardar</button>
        </DialogContent>
      </Dialog>
    </>
  );
}

describe("CerrarConAtras", () => {
  beforeEach(() => {
    window.history.replaceState({ idx: 0 }, "", "/gestor-web?tab=carta");
  });
  afterEach(() => {
    window.matchMedia = matchMediaOriginal;
  });

  it("con dedo, «Atrás» cierra la ventana y se queda en la misma pantalla", async () => {
    simularDedo(true);
    render(<Prueba />);
    fireEvent.click(screen.getByText("Abrir"));
    expect(await screen.findByText("Editar vino")).toBeInTheDocument();
    expect(capasDelEstado(window.history.state)).toHaveLength(1);

    window.history.back();

    await waitFor(() => expect(screen.queryByText("Editar vino")).not.toBeInTheDocument());
    expect(window.location.pathname + window.location.search).toBe("/gestor-web?tab=carta");
    expect(capasDelEstado(window.history.state)).toHaveLength(0);
  });

  it("al cerrar con un botón, quita su entrada (el siguiente «Atrás» no se pierde)", async () => {
    simularDedo(true);
    render(<Prueba />);
    fireEvent.click(screen.getByText("Abrir"));
    await screen.findByText("Editar vino");
    expect(capasDelEstado(window.history.state)).toHaveLength(1);

    fireEvent.click(screen.getByText("Guardar"));

    await waitFor(() => expect(screen.queryByText("Editar vino")).not.toBeInTheDocument());
    await waitFor(() => expect(capasDelEstado(window.history.state)).toHaveLength(0));
  });

  it("una ventana que no se deja cerrar (guardando) sigue abierta y vuelve a apilar su entrada", async () => {
    simularDedo(true);
    render(<Prueba bloquearEscape />);
    fireEvent.click(screen.getByText("Abrir"));
    await screen.findByText("Editar vino");

    window.history.back();

    await waitFor(() => expect(capasDelEstado(window.history.state)).toHaveLength(1));
    expect(screen.getByText("Editar vino")).toBeInTheDocument();
  });

  it("sin dedo (escritorio) no toca el historial", async () => {
    simularDedo(false);
    render(<Prueba />);
    fireEvent.click(screen.getByText("Abrir"));
    await screen.findByText("Editar vino");
    expect(capasDelEstado(window.history.state)).toHaveLength(0);
  });
});
