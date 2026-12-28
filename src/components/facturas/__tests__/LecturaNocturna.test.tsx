// «Cargar» › lectura de madrugada: lo que espera a las 03:00 (se puede quitar), la tanda en marcha y lo que no se
// pudo leer, con la explicación de Claude y «Reintentar ahora».
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrabajoNocturno } from "@/lib/facturas/lecturaNocturna";

const h = vi.hoisted(() => ({
  leer: vi.fn(), descartar: vi.fn(), reintentar: vi.fn(),
  permisos: { consultar: true, editar: true, subir: true, cargando: false },
}));
vi.mock("@/lib/facturas/lecturaNocturna", async (original) => ({
  ...(await original<typeof import("@/lib/facturas/lecturaNocturna")>()),
  leerLecturaNocturna: h.leer,
}));
vi.mock("@/lib/facturas/documentoLargo", () => ({ descartarTrabajo: h.descartar, reintentarTrabajo: h.reintentar }));
vi.mock("@/lib/facturas/colaSubida", () => ({ POSICION_AVISOS: "top-center" }));
vi.mock("@/hooks/useAuth", () => ({ useUsuarioIdOpcional: () => "u1" }));
vi.mock("@/hooks/usePermisosFacturas", () => ({ usePermisosFacturas: () => h.permisos }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { LecturaNocturna } from "../LecturaNocturna";

const t = (x: Partial<TrabajoNocturno>): TrabajoNocturno => ({
  id: "1", estado: "programado", nombre_original: "a.pdf", created_at: "2026-12-28T18:00:00Z", terminado_at: null,
  nocturna_dia: null, fallos_nocturnos: 0, error: null, revision_ia: null, ...x,
});
const montar = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <LecturaNocturna />
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.permisos = { consultar: true, editar: true, subir: true, cargando: false };
  h.descartar.mockResolvedValue({ disponible: true, ok: true });
  h.reintentar.mockResolvedValue({ disponible: true, ok: true, estado: "reanudado" });
});

describe("LecturaNocturna", () => {
  it("sin nada en la cola no pinta nada", async () => {
    h.leer.mockResolvedValue([]);
    const { container } = montar();
    await waitFor(() => expect(h.leer).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("enseña lo que espera a las 03:00 y deja quitarlo", async () => {
    h.leer.mockResolvedValue([t({ id: "a", nombre_original: "luga.pdf" }), t({ id: "b", nombre_original: "makro.jpg" })]);
    montar();
    expect(await screen.findByText("2 documentos se leerán esta madrugada (03:00)")).toBeInTheDocument();
    expect(screen.getByText("luga.pdf")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Quitar makro.jpg de la lectura de madrugada" }));
    await waitFor(() => expect(h.descartar).toHaveBeenCalledWith("b"));
    // Quien consulta Facturas ve lo de todos.
    expect(h.leer).toHaveBeenCalledWith(null);
  });

  it("quien solo sube ve solo lo suyo", async () => {
    h.permisos = { consultar: false, editar: false, subir: true, cargando: false };
    h.leer.mockResolvedValue([t({})]);
    montar();
    expect(await screen.findByText("1 documento se leerá esta madrugada (03:00)")).toBeInTheDocument();
    expect(h.leer).toHaveBeenCalledWith("u1");
  });

  it("con muchos documentos la lista empieza plegada", async () => {
    h.leer.mockResolvedValue(Array.from({ length: 19 }, (_x, i) => t({ id: `d${i}`, nombre_original: `doc-${i}.pdf` })));
    montar();
    expect(await screen.findByText("19 documentos se leerán esta madrugada (03:00)")).toBeInTheDocument();
    expect(screen.queryByText("doc-0.pdf")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ver lista" }));
    expect(screen.getByText("doc-18.pdf")).toBeInTheDocument();
  });

  it("la tanda en marcha: lo que se está leyendo no se puede quitar; lo que espera turno, sí", async () => {
    const n = { nocturna_dia: "2026-12-29" };
    h.leer.mockResolvedValue([t({ ...n, id: "a", estado: "pagina1", nombre_original: "uno.pdf" }), t({ ...n, id: "b", nombre_original: "dos.pdf", fallos_nocturnos: 1 })]);
    montar();
    expect(await screen.findByText("Leyendo la tanda de esta noche: quedan 2 documentos")).toBeInTheDocument();
    expect(screen.getByText("Leyéndose…")).toBeInTheDocument();
    expect(screen.getByText("Falló y espera su reintento (1 de 3).")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Quitar uno.pdf/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Quitar dos.pdf/ })).toBeInTheDocument();
  });

  it("lo que no se pudo leer sale con la explicación de Claude y se puede reintentar o quitar", async () => {
    h.leer.mockResolvedValue([
      t({ id: "f", estado: "fallido", nocturna_dia: "2026-12-29", nombre_original: "rota.pdf", error: "statement timeout", revision_ia: { explicacion: "El PDF está dañado: vuelve a subirlo." } }),
    ]);
    montar();
    const caja = (await screen.findByText("1 documento no se pudo leer de madrugada")).closest("div")!;
    expect(within(caja).getByText("El PDF está dañado: vuelve a subirlo.")).toBeInTheDocument();
    expect(screen.queryByText(/statement timeout/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar ahora rota.pdf" }));
    await waitFor(() => expect(h.reintentar).toHaveBeenCalledWith("f"));
    fireEvent.click(screen.getByRole("button", { name: "Quitar rota.pdf" }));
    await waitFor(() => expect(h.descartar).toHaveBeenCalledWith("f"));
  });
});
