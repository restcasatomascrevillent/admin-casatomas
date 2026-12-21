import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { eventosDesdeAuditoria, eventosDesdeFacturas, eventosDesdeTareas } from "@/lib/control/calendario";

const hoy = new Date();
const enHoy = (h: number) => new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), h).toISOString();

vi.mock("@/hooks/useControlAuditoria", () => ({
  useControlAuditoria: () => ({
    isLoading: false,
    isFetching: false,
    error: null,
    data: {
      truncado: false,
      fallos: [],
      eventos: [
        ...eventosDesdeFacturas([
          { id: "1", created_at: enHoy(9), nombre_original: "casimiro.pdf", estado: "fallido", error: "Foto borrosa", factura_id: null, creado_por: null },
        ]),
        ...eventosDesdeTareas({
          revision_ia: [],
          dias: [
            { dia: "x", tarea: "procesar-logs-web", horario: "*/5 * * * *", ejecuciones: 12, fallos: 0, primera: enHoy(0), ultima: enHoy(11), ultimo_estado: "succeeded", ultimo_mensaje: "1 row", ultimo_fallo_en: null, ultimo_fallo: null, segundos_media: 2 },
            { dia: "x", tarea: "facturas-alertas", horario: "15 6 * * *", ejecuciones: 1, fallos: 1, primera: enHoy(6), ultima: enHoy(6), ultimo_estado: "failed", ultimo_mensaje: "ERROR: sin conexión", ultimo_fallo_en: enHoy(6), ultimo_fallo: "ERROR: sin conexión", segundos_media: 1 },
          ],
        }),
        ...eventosDesdeAuditoria([
          {
            id: "p",
            created_at: enHoy(10),
            actor_user_id: null,
            actor_email: null,
            actor_label: "pablo@casatomas.local",
            accion: "ejecutar",
            tabla: "control_panel",
            registro_id: "5",
            detalles: { tipo_evento: "foto_carta", tabla_ficha: "Platos", nombre: "Ostra", foto_final: "https://x/o.webp", miniatura: "data:image/jpeg;base64,AA", recorte: "con_fondo" },
            user_agent: null,
          },
        ]),
      ],
    },
  }),
}));

// La ventana del día reutiliza el detalle de la Lista, que tira de Supabase al importarse.
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const { CalendarioControl } = await import("../CalendarioControl");

describe("CalendarioControl", () => {
  it("marca el día con sus tipos y abre la ventana grande con cada acción", () => {
    render(<CalendarioControl />);
    const dia = screen.getByRole("button", { name: /Facturas 1, Fotos de platos 1, Tareas programadas 2, 2 con fallo/ });
    fireEvent.click(dia);
    const ventana = screen.getByRole("dialog");
    expect(within(ventana).getByText("Ha subido «casimiro.pdf»")).toBeInTheDocument();
    expect(within(ventana).getByText("Motivo del fallo: Foto borrosa")).toBeInTheDocument();
    expect(within(ventana).getByText("Ha subido la foto del plato «Ostra»")).toBeInTheDocument();
    expect(within(ventana).getByAltText("Foto subida")).toHaveAttribute("src", "data:image/jpeg;base64,AA");
    expect(within(ventana).getByAltText("Foto que ha quedado en la ficha")).toHaveAttribute("src", "https://x/o.webp");

    // Tareas programadas: primero la que falló, abierta con su motivo; la otra dice cuántas veces y cómo acabó.
    const tareas = within(ventana).getByRole("region", { name: "Tareas programadas" });
    const filas = within(tareas).getAllByRole("listitem");
    expect(filas[0]).toHaveTextContent("Revisa las facturas y prepara las alertas de precios: 1 vez, falló");
    expect(filas[0]).toHaveTextContent("Último fallo (06:00): ERROR: sin conexión");
    expect(filas[1]).toHaveTextContent("Agrupa los errores de la web y prepara los tickets: 12 veces, todas bien");

    // Solo facturas.
    fireEvent.click(within(ventana).getByRole("button", { name: /Facturas · 1/ }));
    expect(within(ventana).queryByText("Ha subido la foto del plato «Ostra»")).not.toBeInTheDocument();
  });
});
