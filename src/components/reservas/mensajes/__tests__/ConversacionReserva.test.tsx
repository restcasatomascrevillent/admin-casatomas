import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { MensajeReserva } from "@/lib/reservas/mensajesReserva";

const estado = vi.hoisted(() => ({
  datos: { mensajes: [] as unknown[], envios: [] as unknown[] },
  marcar: vi.fn(),
  enviar: vi.fn(),
}));

vi.mock("@/hooks/useMensajesReserva", () => ({
  useConversacionReserva: () => ({ data: estado.datos, isLoading: false, isError: false }),
  useMarcarLeidos: () => ({ mutate: estado.marcar }),
  useEnviarMensaje: () => ({ mutate: estado.enviar, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ConversacionReserva } from "../ConversacionReserva";

const m = (id: string, over: Partial<MensajeReserva> = {}): MensajeReserva => ({
  id, reserva_id: "r1", direccion: "entrante", estado: "recibido", de: "laura@x.es", para: null, asunto: "Re: Reserva confirmada",
  texto: "Llegaremos tarde", texto_citado: null, html_saneado: null, error: null, leido: false, enviado_por_email: null,
  created_at: "2026-12-17T10:00:00Z", ...over,
});
const reserva = { id: "r1", nombre: "Laura Pérez", email: "laura@x.es", fecha: "2026-12-24" };

beforeEach(() => {
  estado.datos = { mensajes: [], envios: [] };
  estado.marcar.mockReset();
  estado.enviar.mockReset();
});

describe("ConversacionReserva", () => {
  it("con respuestas sin leer se abre sola, las marca leídas y contesta en su hilo", () => {
    estado.datos = {
      envios: [{ id: "e1", tipo_email: "confirmada", destinatario: "laura@x.es", resultado: "enviado", creado_at: "2026-12-17T09:00:00Z" }],
      mensajes: [m("m1")],
    };
    render(<ConversacionReserva reserva={reserva} />);
    expect(screen.getByText("1 sin leer")).toBeInTheDocument();
    expect(screen.getByText("Reserva confirmada")).toBeInTheDocument();
    expect(estado.marcar).toHaveBeenCalledWith(["m1"]);
    expect(screen.getByText(/Contestas a/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Asunto")).toBeNull();

    const enviar = screen.getByRole("button", { name: /Enviar/ });
    expect(enviar).toBeDisabled(); // solo el saludo
    fireEvent.change(screen.getByLabelText("Mensaje"), { target: { value: "Hola Laura,\n\nSin problema." } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar/ }));
    expect(estado.enviar).toHaveBeenCalledWith(
      expect.objectContaining({ reservaId: "r1", responderA: "m1", texto: "Hola Laura,\n\nSin problema." }),
      expect.anything(),
    );
  });

  it("sin mensajes del cliente: cerrada; al abrir, correo nuevo con asunto", () => {
    render(<ConversacionReserva reserva={reserva} />);
    expect(screen.queryByLabelText("Mensaje")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Mensajes/ }));
    expect(screen.getByLabelText("Asunto")).toHaveValue("Sobre tu reserva del 24 de diciembre");
    expect(screen.getByText(/Correo nuevo a/)).toBeInTheDocument();
    expect(estado.marcar).not.toHaveBeenCalled();
  });

  it("sin email en la reserva ni respuestas: no deja escribir", () => {
    render(<ConversacionReserva reserva={{ ...reserva, email: null }} />);
    fireEvent.click(screen.getByRole("button", { name: /Mensajes/ }));
    expect(screen.getByText(/no tiene email/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Mensaje")).toBeNull();
  });
});
