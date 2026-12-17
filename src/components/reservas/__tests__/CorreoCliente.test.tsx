/**
 * «Correo al cliente» en la ficha de la reserva: conversación, respuestas en iframe aislado,
 * marcar como leídas al abrir y envío por la función correo-cliente-reserva.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({
  mensajes: [] as Array<Record<string, unknown>>,
  errorLectura: null as unknown,
  actualizaciones: [] as Array<{ valores: unknown; ids: unknown }>,
  invoke: vi.fn(),
  toastOk: vi.fn(),
  toastKo: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: mocks.toastOk, error: mocks.toastKo } }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: mocks.invoke },
    from: () => {
      const b: Record<string, unknown> = {};
      let valores: unknown = null;
      b.select = () => b;
      b.eq = () => b;
      b.order = () => Promise.resolve(mocks.errorLectura ? { data: null, error: mocks.errorLectura } : { data: mocks.mensajes, error: null });
      b.update = (v: unknown) => {
        valores = v;
        return b;
      };
      b.in = (_c: string, ids: unknown) => {
        mocks.actualizaciones.push({ valores, ids });
        return Promise.resolve({ error: null });
      };
      return b;
    },
  },
}));

import { CorreoCliente } from "@/components/reservas/CorreoCliente";

const reserva = { id: "res-1", nombre: "Laura Martínez", email: "laura@example.com", fecha: "2026-12-24" };

function montar(r: Parameters<typeof CorreoCliente>[0]["reserva"] = reserva) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CorreoCliente reserva={r} />
    </QueryClientProvider>,
  );
}

const msg = (over: Record<string, unknown>) => ({
  id: "m1", reserva_id: "res-1", direccion: "saliente", estado: "enviado", asunto: "Sobre tu reserva", texto: "Hola Laura",
  html: null, remitente: null, destinatario: "laura@example.com", error: null, enviado_por_email: "pablo@x.es",
  leido_at: null, creado_at: "2026-12-17T14:05:00Z", ...over,
});

beforeEach(() => {
  mocks.mensajes = [];
  mocks.errorLectura = null;
  mocks.actualizaciones = [];
  mocks.invoke.mockReset();
  mocks.toastOk.mockReset();
  mocks.toastKo.mockReset();
});

describe("CorreoCliente", () => {
  it("plegada sin respuestas nuevas; al abrir, asunto y saludo listos", async () => {
    montar();
    const boton = screen.getByRole("button", { name: /Correo al cliente/ });
    expect(boton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(boton);
    expect(await screen.findByText(/Aún no se le ha escrito/)).toBeInTheDocument();
    expect(screen.getByLabelText("Asunto")).toHaveValue("Sobre tu reserva del 24 de diciembre");
    expect(screen.getByLabelText("Mensaje")).toHaveValue("Hola Laura,\n\n");
    // Con solo el saludo no se puede enviar.
    expect(screen.getByRole("button", { name: /Enviar correo/ })).toBeDisabled();
  });

  it("con una respuesta sin leer se abre sola, la pinta en un iframe aislado y la marca como leída", async () => {
    mocks.mensajes = [
      msg({}),
      msg({ id: "m2", direccion: "entrante", estado: "recibido", asunto: "Re: Sobre tu reserva", remitente: "laura@example.com", html: "<p>Perfecto</p>", texto: "Perfecto" }),
    ];
    montar();
    expect(await screen.findByText("1 respuesta nueva")).toBeInTheDocument();
    const iframe = await screen.findByTitle("Respuesta de laura@example.com");
    expect(iframe).toHaveAttribute("sandbox", "allow-same-origin allow-popups allow-popups-to-escape-sandbox");
    expect(iframe.getAttribute("srcdoc")).toContain("<p>Perfecto</p>");
    expect(iframe.getAttribute("srcdoc")).toContain("script-src 'none'");
    expect(screen.getByText("Hola Laura")).toBeInTheDocument();
    await waitFor(() => expect(mocks.actualizaciones).toHaveLength(1));
    expect(mocks.actualizaciones[0].ids).toEqual(["m2"]);
  });

  it("envía por la función y avisa", async () => {
    mocks.invoke.mockResolvedValue({ data: { ok: true, respuestas_en_panel: true }, error: null });
    montar();
    fireEvent.click(screen.getByRole("button", { name: /Correo al cliente/ }));
    fireEvent.change(await screen.findByLabelText("Mensaje"), { target: { value: "Hola Laura,\n\nOs cambiamos a la terraza." } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar correo/ }));
    await waitFor(() => expect(mocks.toastOk).toHaveBeenCalled());
    expect(mocks.invoke).toHaveBeenCalledWith("correo-cliente-reserva", {
      body: { reserva_id: "res-1", asunto: "Sobre tu reserva del 24 de diciembre", mensaje: "Hola Laura,\n\nOs cambiamos a la terraza." },
    });
    expect(mocks.toastOk.mock.calls[0][0]).toMatch(/lo verás aquí/);
  });

  it("si la función rechaza, explica por qué", async () => {
    const respuesta = new Response(JSON.stringify({ ok: false, error: "email_suprimido" }), { status: 409 });
    mocks.invoke.mockResolvedValue({ data: null, error: { message: "Edge Function returned a non-2xx status code", context: respuesta } });
    montar();
    fireEvent.click(screen.getByRole("button", { name: /Correo al cliente/ }));
    fireEvent.change(await screen.findByLabelText("Mensaje"), { target: { value: "Hola" } });
    fireEvent.click(screen.getByRole("button", { name: /Enviar correo/ }));
    await waitFor(() => expect(mocks.toastKo).toHaveBeenCalled());
    expect(mocks.toastKo.mock.calls[0][0]).toMatch(/bloqueado/);
  });

  it("sin email, no hay formulario", async () => {
    montar({ ...reserva, email: null });
    fireEvent.click(screen.getByRole("button", { name: /Correo al cliente/ }));
    expect(await screen.findByText(/no tiene email/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Mensaje")).not.toBeInTheDocument();
  });
});
