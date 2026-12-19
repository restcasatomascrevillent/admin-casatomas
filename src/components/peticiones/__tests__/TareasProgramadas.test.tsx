// Super Admin › Tickets › Tareas programadas: las 4 tareas con su estado en palabras, la del control de fotos sin
// activar, y la subpestaña se abre con ?tab=tareas.
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EstadoTareas } from "@/lib/tareasProgramadas";

const h = vi.hoisted(() => ({ rpc: vi.fn(), tickets: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: h.rpc } }));
vi.mock("@/components/SuperAdminLayout", () => ({ SuperAdminLayout: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/lib/peticiones", () => ({
  leerMisPeticiones: vi.fn(), leerTickets: h.tickets, pedirAnalisis: vi.fn(), marcarEnAnalisis: vi.fn(),
  crearPeticion: vi.fn(), cambiarEstadoPeticion: vi.fn(), urlCaptura: vi.fn(),
}));

import { TAREAS, resumirTarea } from "@/lib/tareasProgramadas";
import SuperAdminTickets from "@/pages/SuperAdminTickets";

const ESTADO: EstadoTareas = {
  ahora: "2026-12-19T10:00:00Z",
  cron: true,
  tareas: {
    "chat-ia-revision-diaria": {
      existe: true, activa: true, horario: "*/10 * * * *", ejecuciones_7d: 40, fallos_7d: 0,
      ultima: { inicio: "2026-12-19T09:50:00Z", fin: "2026-12-19T09:50:01Z", estado: "succeeded", mensaje: "1 row" }, ultimo_fallo: null,
    },
    "logs-drive-semanal": { existe: true, activa: false, horario: "5 * * * 0,1" },
    "procesar-logs-web": {
      existe: true, activa: true, horario: "*/5 * * * *", ejecuciones_7d: 2000, fallos_7d: 1,
      ultima: { inicio: "2026-12-19T09:55:00Z", fin: null, estado: "succeeded", mensaje: null },
      ultimo_fallo: { inicio: "2026-12-18T03:00:00Z", mensaje: "timeout" },
    },
  },
  revision_ia: { dia: "2026-12-18", total: 8, revisadas: 8, ultimo_intento: null, terminado_en: "2026-12-19T06:01:00Z", error: null },
  logs_diarios: { tanda_hora: 7, tanda_ultimo_dia: "2026-12-19", ultimo_ok: "2026-12-19T09:55:00Z", ultimo_error: null },
};
const tarea = (c: string) => TAREAS.find((t) => t.clave === c)!;

describe("resumirTarea", () => {
  it("revisión IA: activa y con el último día revisado", () => {
    const r = resumirTarea(tarea("revision-ia"), ESTADO);
    expect(r.semaforo).toBe("ok");
    expect(r.detalle).toMatch(/8 de 8 respuestas/);
  });
  it("logs a Drive en pausa", () => {
    expect(resumirTarea(tarea("logs-drive"), ESTADO)).toMatchObject({ semaforo: "pausa", etiqueta: "En pausa" });
  });
  it("logs diarios: la tanda a las 7 y un fallo en la semana es un aviso", () => {
    const r = resumirTarea(tarea("logs-diarios"), ESTADO);
    expect(r.semaforo).toBe("aviso");
    expect(r.detalle).toMatch(/Última tanda a Linear: .* \(a las 7:00\)/);
  });
  it("la última ejecución fallida es un error", () => {
    const e: EstadoTareas = { ...ESTADO, revision_ia: null, tareas: { ...ESTADO.tareas, "chat-ia-revision-diaria": {
      existe: true, activa: true, ultima: { inicio: "2026-12-19T09:50:00Z", fin: null, estado: "failed", mensaje: "x" } } } };
    expect(resumirTarea(tarea("revision-ia"), e)).toMatchObject({ semaforo: "error", etiqueta: "Falló" });
  });
  it("sin la tarea en pg_cron: «No instalada»", () => {
    const e: EstadoTareas = { ...ESTADO, tareas: { ...ESTADO.tareas, "logs-drive-semanal": { existe: false } } };
    expect(resumirTarea(tarea("logs-drive"), e).etiqueta).toBe("No instalada");
  });
  it("control de fotos de la carta y vinos: sin activar, no hace nada", () => {
    expect(resumirTarea(tarea("fotos-carta-vinos"), ESTADO)).toMatchObject({ semaforo: "inactiva", etiqueta: "Sin activar" });
  });
});

describe("SuperAdminTickets › Tareas programadas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.tickets.mockResolvedValue([]);
    h.rpc.mockResolvedValue({ data: ESTADO, error: null });
  });

  it("?tab=tareas abre la subpestaña con las 4 tareas", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/super-admin/tickets?tab=tareas"]}><SuperAdminTickets /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId("tareas-programadas")).toBeInTheDocument();
    expect(h.rpc).toHaveBeenCalledWith("tareas_programadas_estado");
    expect(await within(screen.getByTestId("tarea-revision-ia")).findByText("Activa")).toBeInTheDocument();
    expect(screen.getByTestId("tarea-logs-drive")).toHaveTextContent("Subida de logs y auditoría a Drive");
    expect(screen.getByTestId("tarea-logs-diarios")).toHaveTextContent("Revisión diaria de logs");
    expect(screen.getByTestId("tarea-fotos-carta-vinos")).toHaveTextContent("Sin activar");
  });

  it("sin la migración avisa de que falta", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: "Could not find the function public.tareas_programadas_estado" } });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/super-admin/tickets?tab=tareas"]}><SuperAdminTickets /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/Falta aplicar en Supabase la migración/)).toBeInTheDocument();
  });
});
