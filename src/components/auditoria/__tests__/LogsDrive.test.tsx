import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { semanasRecientes } from "@/hooks/useLogsDrive";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { LogsDrive, etiquetaSemana } from "../LogsDrive";

const ARBOL = {
  ok: true,
  carpeta_url: "https://drive.google.com/drive/folders/raiz_logs_1",
  anios: [
    {
      nombre: "2026",
      id: "anio_2026_xx",
      meses: [
        {
          nombre: "12 Diciembre",
          id: "mes_12_xxxxx",
          semanas: [
            {
              nombre: "Semana 2026-12-07",
              id: "sem_1207_xxx",
              url: "https://drive.google.com/drive/folders/sem_1207_xxx",
              ficheros: [
                {
                  id: "fich_admin_x1",
                  nombre: "admin.log",
                  bytes: 12_000,
                  url: "https://drive.google.com/file/d/fich_admin_x1/view",
                },
                {
                  id: "fich_web_xxx1",
                  nombre: "web.log",
                  bytes: 21_000_000,
                  url: "https://drive.google.com/file/d/fich_web_xxx1/view",
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const pintar = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <LogsDrive />
    </QueryClientProvider>,
  );

beforeEach(() => invoke.mockReset());

describe("Logs en Drive", () => {
  it("semanas: lunes de las semanas ya terminadas, en hora de Madrid", () => {
    // Lunes 14/12 a las 00:30 de Madrid (23:30 UTC del domingo): la última terminada es la del 7.
    expect(semanasRecientes(3, new Date("2026-12-13T23:30:00Z"))).toEqual([
      "2026-12-07",
      "2026-11-30",
      "2026-11-23",
    ]);
    // Domingo 13/12 por la tarde: aún no ha terminado la del 7.
    expect(semanasRecientes(2, new Date("2026-12-13T15:00:00Z"))).toEqual([
      "2026-11-30",
      "2026-11-23",
    ]);
  });

  it("etiquetas de semana legibles", () => {
    expect(etiquetaSemana("Semana 2026-12-07")).toBe(
      "Semana del 7 al 13 de dic",
    );
    expect(etiquetaSemana("Semana 2026-11-30")).toBe(
      "Semana del 30 de nov al 6 de dic",
    );
  });

  it("muestra año › mes › semana y abre un log con búsqueda", async () => {
    invoke.mockImplementation(
      async (_f: string, o?: { body: Record<string, unknown> }) => {
        const body = o?.body ?? {};
        if (body.accion === "listar") return { data: ARBOL, error: null };
        if (body.accion === "leer")
          return {
            data: {
              ok: true,
              nombre: "web.log",
              url: "https://drive.google.com/file/d/fich_web_xxx1/view",
              total_lineas: 3,
              coincidencias: body.buscar ? 1 : 3,
              pagina: 0,
              paginas: 1,
              lineas: body.buscar
                ? [{ n: 2, texto: '{"tipo":"error_x"}' }]
                : [1, 2, 3].map((n) => ({ n, texto: `{"n":${n}}` })),
            },
            error: null,
          };
        return { data: null, error: null };
      },
    );
    pintar();
    expect(await screen.findByText("Diciembre")).toBeInTheDocument();
    expect(
      screen.getByText("Semana del 7 al 13 de dic", { selector: "p" }),
    ).toBeInTheDocument();
    expect(screen.getByText("20 MB")).toBeInTheDocument();
    fireEvent.click(screen.getByText("web.log"));
    expect(await screen.findByText('{"n":3}')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Buscar en el log"), {
      target: { value: "error" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Buscar/ }));
    expect(await screen.findByText('{"tipo":"error_x"}')).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("logs-drive", {
      body: { accion: "leer", id: "fich_web_xxx1", pagina: 0, buscar: "error" },
    });
  });

  it("guardar una semana sube los cuatro ficheros uno tras otro", async () => {
    invoke.mockImplementation(
      async (_f: string, o?: { body: Record<string, unknown> }) => {
        const body = o?.body ?? {};
        return body.accion === "listar"
          ? { data: { ok: true, carpeta_url: null, anios: [] }, error: null }
          : { data: { ok: true }, error: null };
      },
    );
    pintar();
    expect(
      await screen.findByText(/Todavía no hay logs en Drive/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Guardar en Drive/ }));
    await waitFor(() =>
      expect(
        invoke.mock.calls.filter(([, o]) => o.body.accion === "exportar"),
      ).toHaveLength(4),
    );
    const fuentes = invoke.mock.calls
      .filter(([, o]) => o.body.accion === "exportar")
      .map(([, o]) => o.body.fuente);
    expect(fuentes).toEqual(["tareas", "auditoria", "web", "admin"]);
  });
});
