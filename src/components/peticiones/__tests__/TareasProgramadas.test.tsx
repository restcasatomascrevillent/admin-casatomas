// Super Admin › Tickets › Tareas programadas: las 5 tareas con su estado en palabras, la del control de fotos sin
// activar, y la subpestaña se abre con ?tab=tareas.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  it("lectura de facturas: lo que espera a las 3:00 y cómo fue la última tanda", () => {
    const cron = { existe: true, activa: true, horario: "0 1,2 * * *", ejecuciones_7d: 14, fallos_7d: 0 };
    const tanda = { dia: "2026-12-29", total: 19, leidas: 17, duplicadas: 2, fallidas: 0, canceladas: 0, en_cola: 0, reintentos: 0, revisadas_ia: 0, ultimo_fin: null };
    const con = (lectura: EstadoTareas["lectura_facturas"]): EstadoTareas =>
      ({ ...ESTADO, tareas: { ...ESTADO.tareas, "facturas-lectura-nocturna": cron }, lectura_facturas: lectura });
    let r = resumirTarea(tarea("lectura-facturas"), con({ nocturna: true, esperando: 3, tanda }));
    expect(r).toMatchObject({ semaforo: "ok", etiqueta: "Activa" });
    expect(r.detalle).toBe("3 documentos esperan a las 3:00. Tanda del 29 dic: 19 documentos (17 leídos, 2 ya existían).");
    r = resumirTarea(tarea("lectura-facturas"), con({ nocturna: true, esperando: 0, tanda: { ...tanda, leidas: 16, duplicadas: 0, fallidas: 1, en_cola: 2, reintentos: 5, revisadas_ia: 1 } }));
    expect(r.semaforo).toBe("error");
    expect(r.detalle).toBe("No hay documentos esperando. Tanda del 29 dic: 19 documentos (16 leídos, 1 sin poder leerse, 2 todavía en cola). 5 reintentos y 1 revisado por Claude.");
    r = resumirTarea(tarea("lectura-facturas"), con({ nocturna: true, esperando: 1, tanda: { ...tanda, reintentos: 1 } }));
    expect(r.semaforo).toBe("aviso");
    expect(r.detalle).toMatch(/^1 documento espera a las 3:00\. .* 1 reintento\.$/);
    r = resumirTarea(tarea("lectura-facturas"), con({ nocturna: false, esperando: 0, tanda: null }));
    expect(r).toMatchObject({ semaforo: "aviso", detalle: "Desactivada: ahora mismo los documentos se leen al subirlos. No hay documentos esperando." });
    // Sin la migración de la lectura nocturna: la tarea no está en pg_cron.
    expect(resumirTarea(tarea("lectura-facturas"), ESTADO).etiqueta).toBe("Sin datos");
  });
  it("revisión de avisos: lo que hizo la última madrugada", () => {
    const cron = { existe: true, activa: true, horario: "*/3 * * * *", ejecuciones_7d: 400, fallos_7d: 0 };
    const tanda = { dia: "2026-12-30", terminada_en: "2026-12-30T04:10:00Z", ultimo_intento: null, error: null, total: 11, correctos: 4, corregidos: 5, borrados: 1, para_dueno: 1, fallidos: 0, pendientes: 0 };
    const con = (revision: EstadoTareas["revision_avisos"]): EstadoTareas =>
      ({ ...ESTADO, tareas: { ...ESTADO.tareas, "avisos-revision-nocturna": cron }, revision_avisos: revision });
    let r = resumirTarea(tarea("revision-avisos"), con({ activa: true, tanda }));
    expect(r.semaforo).toBe("aviso");
    expect(r.detalle).toBe("Revisión del 30 dic: 11 documentos (5 corregidos, 4 estaban bien, 1 borrado, 1 te lo deja a ti).");
    r = resumirTarea(tarea("revision-avisos"), con({ activa: true, tanda: { ...tanda, total: 2, correctos: 1, corregidos: 1, borrados: 0, para_dueno: 0 } }));
    expect(r).toMatchObject({ semaforo: "ok", etiqueta: "Activa", detalle: "Revisión del 30 dic: 2 documentos (1 corregido, 1 estaba bien)." });
    r = resumirTarea(tarea("revision-avisos"), con({ activa: true, tanda: { ...tanda, fallidos: 2, pendientes: 3 } }));
    expect(r.semaforo).toBe("error");
    expect(r.detalle).toMatch(/2 sin poder revisarse, 3 todavía en cola/);
    expect(resumirTarea(tarea("revision-avisos"), con({ activa: true, tanda: { ...tanda, total: 0 } })).detalle).toBe("Revisión del 30 dic: no había nada que revisar.");
    expect(resumirTarea(tarea("revision-avisos"), con({ activa: false, tanda: null }))).toMatchObject({ semaforo: "aviso", detalle: "Desactivada. Aún no ha revisado nada." });
    // Sin la migración: la tarea no está en pg_cron.
    expect(resumirTarea(tarea("revision-avisos"), ESTADO).etiqueta).toBe("Sin datos");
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

  it("lectura de facturas: con documentos esperando, «Leer ahora» lanza la tanda", async () => {
    h.rpc.mockImplementation(async (nombre: string) =>
      nombre === "ocr_nocturna_leer_ahora"
        ? { data: { ok: true, documentos: 2 }, error: null }
        : {
          data: {
            ...ESTADO,
            tareas: { ...ESTADO.tareas, "facturas-lectura-nocturna": { existe: true, activa: true, horario: "0 1,2 * * *" } },
            lectura_facturas: { nocturna: true, esperando: 2, tanda: null },
          },
          error: null,
        });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/super-admin/tickets?tab=tareas"]}><SuperAdminTickets /></MemoryRouter>
      </QueryClientProvider>,
    );
    const tarjeta = await screen.findByTestId("tarea-lectura-facturas");
    expect(tarjeta).toHaveTextContent("Cada madrugada a las 3:00");
    expect(await within(tarjeta).findByText(/2 documentos esperan a las 3:00/)).toBeInTheDocument();
    fireEvent.click(within(tarjeta).getByRole("button", { name: /Leer ahora/ }));
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith("ocr_nocturna_leer_ahora"));
  });

  it("sin documentos esperando no se ofrece «Leer ahora»", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/super-admin/tickets?tab=tareas"]}><SuperAdminTickets /></MemoryRouter>
      </QueryClientProvider>,
    );
    const tarjeta = await screen.findByTestId("tarea-lectura-facturas");
    expect(within(tarjeta).queryByRole("button", { name: /Leer ahora/ })).not.toBeInTheDocument();
  });

  it("revisión de avisos: «Revisar ahora», ver lo que hizo y deshacer un caso", async () => {
    const casos = [
      { id: 7, factura_id: 2471, motivos: ["avisos"], documento: { tipo: "albaran", proveedor: "Cofradía de Santa Pola", numero: "SN-1", total: 1134.11 }, estado: "corregido",
        veredicto: "corregir", explicacion: "El total era 1.134,11 y no 1.634,11.", confianza: 0.95, revisado_en: "2026-12-30T04:05:00Z", deshecho_en: null, se_puede_deshacer: true },
      { id: 8, factura_id: 5349, motivos: ["avisos", "duplicado"], documento: { tipo: "factura", proveedor: null, numero: "SN-MENU" }, estado: "borrado",
        veredicto: "no_es_documento", explicacion: "Es el menú de Nochevieja.", confianza: 0.98, revisado_en: "2026-12-30T04:06:00Z", deshecho_en: null, se_puede_deshacer: true },
    ];
    h.rpc.mockImplementation(async (nombre: string) => {
      if (nombre === "avisos_revision_ahora") return { data: { ok: true, documentos: 3 }, error: null };
      if (nombre === "avisos_revision_resultados") return { data: { dia: "2026-12-30", casos }, error: null };
      if (nombre === "avisos_revision_deshacer") return { data: { ok: true }, error: null };
      return {
        data: {
          ...ESTADO,
          tareas: { ...ESTADO.tareas, "avisos-revision-nocturna": { existe: true, activa: true, horario: "*/3 * * * *" } },
          revision_avisos: { activa: true, tanda: { dia: "2026-12-30", terminada_en: null, ultimo_intento: null, error: null, total: 2, correctos: 0, corregidos: 1, borrados: 1, para_dueno: 0, fallidos: 0, pendientes: 0 } },
        },
        error: null,
      };
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/super-admin/tickets?tab=tareas"]}><SuperAdminTickets /></MemoryRouter>
      </QueryClientProvider>,
    );
    const tarjeta = await screen.findByTestId("tarea-revision-avisos");
    expect(tarjeta).toHaveTextContent("Cada madrugada desde las 4:30");
    expect(await within(tarjeta).findByText(/2 documentos \(1 corregido, 1 borrado\)/)).toBeInTheDocument();
    fireEvent.click(within(tarjeta).getByRole("button", { name: /Revisar ahora/ }));
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith("avisos_revision_ahora"));
    fireEvent.click(within(tarjeta).getByRole("button", { name: /Ver lo que hizo/ }));
    expect(await within(tarjeta).findByText("El total era 1.134,11 y no 1.634,11.")).toBeInTheDocument();
    expect(within(tarjeta).getByText("Albarán · Cofradía de Santa Pola · nº SN-1").closest("a")).toHaveAttribute("href", "/facturas?tab=compras&modo=documentos&doc=2471");
    expect(within(tarjeta).getByText("Se revisó por: avisos de lectura, posible duplicado.")).toBeInTheDocument();
    fireEvent.click(within(tarjeta).getByRole("button", { name: /Recuperar el documento/ }));
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith("avisos_revision_deshacer", { p_caso_id: 8 }));
  });

  it("sin la migración no se ofrece revisar avisos", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/super-admin/tickets?tab=tareas"]}><SuperAdminTickets /></MemoryRouter>
      </QueryClientProvider>,
    );
    const tarjeta = await screen.findByTestId("tarea-revision-avisos");
    expect(within(tarjeta).queryByRole("button", { name: /Revisar ahora/ })).not.toBeInTheDocument();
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
