import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { semanasRecientes } from "@/hooks/useLogsDrive";
import {
  cuentaDeLog,
  etiquetaSemana,
  diasDeSemana,
  estadoSemana,
  fechaHoraMadrid,
  infoDeLog,
  lineaLegible,
  proximaCopia,
  semanasPendientes,
} from "@/lib/logsDrive";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { LogsDrive } from "../LogsDrive";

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
                  lineas: 13,
                  guardado: "2026-12-13T23:05:20.000Z",
                },
                {
                  id: "fich_audit_x1",
                  nombre: "auditoria.log",
                  bytes: 4_500_000,
                  url: "https://drive.google.com/file/d/fich_audit_x1/view",
                  lineas: 6421,
                  guardado: "2026-12-13T23:05:31.000Z",
                },
                {
                  id: "fich_web_xxx1",
                  nombre: "web.log",
                  bytes: 21_000_000,
                  url: "https://drive.google.com/file/d/fich_web_xxx1/view",
                  lineas: 24752,
                  guardado: "2026-12-13T23:05:40.000Z",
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

beforeEach(() => {
  invoke.mockReset();
  // Lunes 21/12/2026 a las 09:00 de Madrid: la última semana terminada es la del 14.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-21T08:00:00Z"));
});
afterEach(() => vi.useRealTimers());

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

  it("lo que se explica: qué es cada fichero, estado, pendientes y próxima copia", () => {
    expect(infoDeLog("auditoria.log").titulo).toBe("Auditoría del panel");
    expect(cuentaDeLog(infoDeLog("auditoria.log"), 6421)).toBe(
      "6.421 registros",
    );
    expect(cuentaDeLog(infoDeLog("tareas-programadas.log"), 1)).toBe(
      "1 ejecución",
    );
    expect(cuentaDeLog(infoDeLog("web.log"), 0)).toBe("Sin eventos");
    expect(cuentaDeLog(infoDeLog("web.log"), null)).toBe("");

    const semana = ARBOL.anios[0].meses[0].semanas[0];
    expect(estadoSemana(semana)).toMatchObject({
      completa: false,
      faltan: ["Tareas automáticas"],
      registros: 13 + 6421 + 24752,
      guardado: "2026-12-13T23:05:40.000Z",
    });
    expect(fechaHoraMadrid("2026-12-13T23:05:40.000Z")).toBe(
      "lun 14 dic, 00:05",
    );
    // De las cuatro últimas semanas: la del 14 no está, la del 7 está a medias, las otras dos tampoco están.
    expect(
      semanasPendientes(ARBOL, semanasRecientes(4, new Date())).map((p) => [
        p.lunes,
        p.nada,
        p.faltan,
      ]),
    ).toEqual([
      ["2026-12-14", true, []],
      ["2026-12-07", false, ["Tareas automáticas"]],
      ["2026-11-30", true, []],
      ["2026-11-23", true, []],
    ]);
    expect(proximaCopia("2026-12-14")).toEqual({
      dia: "2026-12-28",
      cuando: "lunes, 28 de diciembre a las 00:05",
      semana: "2026-12-21",
    });
    expect(diasDeSemana("2026-11-30").map((d) => d.corta)).toEqual([
      "lun 30",
      "mar 1",
      "mié 2",
      "jue 3",
      "vie 4",
      "sáb 5",
      "dom 6",
    ]);
  });

  it("cada línea se dice para personas, con la hora de Madrid", () => {
    expect(
      lineaLegible(
        '{"jobname": "avisos-telegram-resumen", "status": "succeeded", "start_time": "2026-12-07T08:00:00.1+00:00", "end_time": "2026-12-07T08:00:00.142+00:00"}',
      ),
    ).toEqual({
      hora: "lun 7 · 09:00:00",
      titulo: "avisos-telegram-resumen",
      detalle: "Bien · 42 ms",
      fallo: false,
    });
    expect(
      lineaLegible(
        '{"jobname":"x","status":"failed","return_message":"ERROR: timeout\\nCONTEXT: …","start_time":"2026-12-07 08:00:00+00","end_time":"2026-12-07 08:00:02.5+00"}',
      ),
    ).toMatchObject({ detalle: "Falló · 2,5 s · ERROR: timeout", fallo: true });
    expect(
      lineaLegible(
        '{"ocurrido_en":"2026-12-06 23:07:52.313+00","tipo":"pagina_vista","categoria":"actividad","ruta":"/carta/carnes","dispositivo":"movil","navegador":"Safari"}',
      ),
    ).toEqual({
      hora: "lun 7 · 00:07:52",
      titulo: "Página vista",
      detalle: "/carta/carnes · movil Safari",
      fallo: false,
    });
    expect(
      lineaLegible(
        '{"ocurrido_en":"2026-12-11T09:43:03+00:00","tipo":"error_integracion","categoria":"error","objetivo":"cron:x","mensaje":"ERROR: boom\\nmás"}',
      ),
    ).toMatchObject({
      titulo: "Error de una integración",
      detalle: "cron:x · ERROR: boom",
      fallo: true,
    });
    expect(lineaLegible("no es json")).toBeNull();
    expect(lineaLegible('{"n":1}')).toBeNull();
  });

  it("dice qué se ha guardado, qué falta y qué es cada fichero", async () => {
    invoke.mockImplementation(async () => ({ data: ARBOL, error: null }));
    pintar();
    expect(await screen.findByText("Diciembre 2026")).toBeInTheDocument();
    const estado = screen.getByRole("region", { name: "Estado de las copias" });
    expect(
      within(estado).getByText("Semana del 7 al 13 de dic"),
    ).toBeInTheDocument();
    expect(
      within(estado).getByText(
        /Incompleta: falta Tareas automáticas · guardada el lun 14 dic, 00:05/,
      ),
    ).toBeInTheDocument();
    expect(
      within(estado).getByText("Lunes, 28 de diciembre a las 00:05"),
    ).toBeInTheDocument();
    expect(within(estado).getByText(/1 semana · 24,3 MB/)).toBeInTheDocument();
    expect(
      within(estado).getByRole("link", {
        name: /Abrir la carpeta LOGS en Drive/,
      }),
    ).toHaveAttribute("href", ARBOL.carpeta_url);

    const pendientes = screen.getByRole("region", {
      name: "Semanas sin guardar",
    });
    expect(
      within(pendientes).getByText("Semana del 14 al 20 de dic"),
    ).toBeInTheDocument();
    expect(
      within(pendientes).getAllByRole("button", { name: /Guardar en Drive/ }),
    ).toHaveLength(4);

    // La explicación de los cuatro ficheros y, en la semana, cada uno con su nombre y su cuenta.
    expect(
      screen.getAllByText("Auditoría del panel").length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      screen.getByText(/Saber quién cambió algo y cuándo/),
    ).toBeInTheDocument();
    expect(screen.getByText(/6\.421 registros · 4,3 MB/)).toBeInTheDocument();
    expect(screen.getByText(/24\.752 eventos · 20 MB/)).toBeInTheDocument();
    expect(screen.getByText("Falta: Tareas automáticas")).toBeInTheDocument();
  });

  it("abre un log con sus líneas legibles, filtra por día y deja solo los errores", async () => {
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
                ? [
                    {
                      n: 2,
                      texto:
                        '{"ocurrido_en":"2026-12-08T10:00:00+00:00","tipo":"error_js","categoria":"error","ruta":"/reservas","mensaje":"boom"}',
                    },
                  ]
                : [
                    {
                      n: 1,
                      texto:
                        '{"ocurrido_en":"2026-12-08T09:00:00+00:00","tipo":"pagina_vista","ruta":"/carta"}',
                    },
                    { n: 3, texto: "línea suelta" },
                  ],
            },
            error: null,
          };
        return { data: null, error: null };
      },
    );
    pintar();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Abrir Visitas y errores de la web",
      }),
    );
    expect(await screen.findByText("Página vista")).toBeInTheDocument();
    expect(screen.getByText("mar 8 · 10:00:00")).toBeInTheDocument();
    expect(screen.getByText("línea suelta")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "mar 8" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("logs-drive", {
        body: {
          accion: "leer",
          id: "fich_web_xxx1",
          pagina: 0,
          buscar: undefined,
          dia: "2026-12-08",
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Solo errores" }));
    expect(await screen.findByText("error js")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("logs-drive", {
      body: {
        accion: "leer",
        id: "fich_web_xxx1",
        pagina: 0,
        buscar: '"error"',
        dia: "2026-12-08",
      },
    });
  });

  it("la auditoría de un día se lee de Drive como «Por día», sin revertir", async () => {
    const entrada = (id: string, extra: Record<string, unknown>) => ({
      id,
      created_at: "2026-12-09T10:15:00+00:00",
      actor_user_id: "u1",
      actor_email: "antxon@casatomas.es",
      actor_label: "Antxon",
      actor_origin: "usuario",
      accion: "actualizar",
      tabla: "Platos",
      registro_id: "p1",
      detalles: {
        antes: { nombre: "Ostra", precio_eur: 4 },
        despues: { nombre: "Ostra", precio_eur: 5 },
      },
      user_agent: null,
      ...extra,
    });
    invoke.mockImplementation(
      async (_f: string, o?: { body: Record<string, unknown> }) => {
        const body = o?.body ?? {};
        if (body.accion === "listar") return { data: ARBOL, error: null };
        if (body.accion === "dia")
          return {
            data: {
              ok: true,
              dia: body.dia,
              total: 2,
              truncado: false,
              entradas: [
                entrada("e1", {}),
                entrada("e2", {
                  actor_user_id: null,
                  actor_email: null,
                  actor_label: "Servidor",
                  actor_origin: "servicio",
                  tabla: "reservas",
                }),
              ],
            },
            error: null,
          };
        return { data: null, error: null };
      },
    );
    pintar();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Ver la auditoría del miércoles, 9 de diciembre de 2026",
      }),
    );
    expect(
      await screen.findByText(
        "Auditoría del miércoles, 9 de diciembre de 2026",
      ),
    ).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("logs-drive", {
      body: { accion: "dia", id: "fich_audit_x1", dia: "2026-12-09" },
    });
    expect(
      await screen.findByText(/de 1 persona · 1 de procesos automáticos/),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Antxon/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Revertir este cambio/)).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("Ver también los procesos automáticos"),
    ).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Día siguiente" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("logs-drive", {
        body: { accion: "dia", id: "fich_audit_x1", dia: "2026-12-10" },
      }),
    );
  });

  it("en el móvil va plegado: pendientes, explicación y las semanas que no son la última", async () => {
    const ancho = window.innerWidth;
    window.innerWidth = 390;
    try {
      const otra = {
        ...ARBOL.anios[0].meses[0].semanas[0],
        nombre: "Semana 2026-11-30",
        id: "sem_1130_xxx",
      };
      invoke.mockImplementation(async () => ({
        data: {
          ...ARBOL,
          anios: [
            {
              ...ARBOL.anios[0],
              meses: [
                {
                  ...ARBOL.anios[0].meses[0],
                  semanas: [ARBOL.anios[0].meses[0].semanas[0], otra],
                },
              ],
            },
          ],
        },
        error: null,
      }));
      pintar();
      // La última semana, abierta; la otra, solo su cabecera.
      expect(
        await screen.findAllByRole("button", { name: /^Abrir / }),
      ).toHaveLength(2);
      const cabecera = screen.getByRole("button", {
        name: "Semana del 30 de nov al 6 de dic",
      });
      expect(cabecera).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(cabecera);
      expect(screen.getAllByRole("button", { name: /^Abrir / })).toHaveLength(
        4,
      );

      const explicacion = screen.getByRole("button", {
        name: "Qué se guarda cada semana y para qué sirve",
      });
      expect(screen.getByText(/Saber quién cambió algo/)).not.toBeVisible();
      fireEvent.click(explicacion);
      expect(screen.getByText(/Saber quién cambió algo/)).toBeVisible();

      const pendientes = screen.getByRole("button", {
        name: /semanas recientes sin guardar del todo/,
      });
      expect(pendientes).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(pendientes);
      expect(
        screen.getAllByRole("button", { name: /^Guardar en Drive la / }).length,
      ).toBeGreaterThan(0);
    } finally {
      window.innerWidth = ancho;
    }
  });

  it("guardar una semana pendiente sube los cuatro ficheros uno tras otro", async () => {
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
      await screen.findByText(/Todavía no hay ninguna semana en Drive/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Guardar en Drive la semana del 14 al 20 de dic",
      }),
    );
    await waitFor(() =>
      expect(
        invoke.mock.calls.filter(([, o]) => o.body.accion === "exportar"),
      ).toHaveLength(4),
    );
    const exportadas = invoke.mock.calls
      .filter(([, o]) => o.body.accion === "exportar")
      .map(([, o]) => [o.body.semana, o.body.fuente]);
    expect(exportadas).toEqual([
      ["2026-12-14", "tareas"],
      ["2026-12-14", "auditoria"],
      ["2026-12-14", "web"],
      ["2026-12-14", "admin"],
    ]);
  });
});
