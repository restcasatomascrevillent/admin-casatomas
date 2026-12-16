import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MODULOS_MENU, MODULOS_PANEL, valorInterruptor } from "@/lib/modulosPanel";
import { MODULOS_SUPER_ADMIN } from "@/lib/modulosSuperAdmin";

const h = vi.hoisted(() => ({
  toggles: [] as Array<{ section_key: string; label: string; enabled: boolean; updated_at?: string | null }>,
  loading: false,
  setEnabled: vi.fn(),
  setVisibleSuperAdmin: vi.fn(),
  setDadoAlEquipo: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock("@/components/SuperAdminLayout", () => ({
  SuperAdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/hooks/useAlturaDisponible", () => ({ useAlturaDisponible: () => undefined }));
vi.mock("@/hooks/useAdminFeatureToggles", () => ({
  useAdminFeatureToggles: () => ({
    toggles: h.toggles,
    loading: h.loading,
    // Igual que el hook de verdad: sin fila, activado (o lo que valga el módulo del que hereda).
    isEnabled: (k: string) => valorInterruptor(k, h.toggles),
    setEnabled: h.setEnabled,
    setVisibleSuperAdmin: h.setVisibleSuperAdmin,
    setDadoAlEquipo: h.setDadoAlEquipo,
    refetch: h.refetch,
  }),
}));

import SuperAdminPanel from "@/pages/SuperAdminPanel";

beforeEach(() => {
  h.loading = false;
  h.setEnabled.mockReset().mockResolvedValue(true);
  h.setVisibleSuperAdmin.mockReset().mockResolvedValue(true);
  h.setDadoAlEquipo.mockReset().mockResolvedValue(true);
  h.refetch.mockReset().mockResolvedValue(undefined);
  // Las 7 filas de producción (14/11/2026), ordenadas por etiqueta como las devuelve la BD; Facturas apagado.
  h.toggles = [
    { section_key: "cheques", label: "Cheques regalo", enabled: true, updated_at: "2026-10-06T18:28:48Z" },
    { section_key: "facturas", label: "Facturas", enabled: false, updated_at: "2026-11-02T10:00:00Z" },
    { section_key: "gestion_web", label: "Gestor Web", enabled: true },
    { section_key: "marketing", label: "Newsletter", enabled: true },
    { section_key: "reservas", label: "Reservas", enabled: true },
    { section_key: "tienda", label: "Tienda", enabled: true },
    { section_key: "usuarios", label: "Usuarios", enabled: true },
    // Una fila que ya no es de ningún módulo no sale (no controla nada).
    { section_key: "espacios", label: "Espacios", enabled: true },
  ];
});

const tarjetas = () => screen.getAllByTestId(/^funcionalidad-/).map((li) => li.getAttribute("data-testid")!.replace("funcionalidad-", ""));
const equipo = (nombre: string) => screen.getByRole("switch", { name: `${nombre} para el equipo` });
const tuMenu = (nombre: string) => screen.getByRole("switch", { name: `${nombre} en tu menú` });

describe("Control del Panel", () => {
  it("enseña TODOS los módulos del Admin Panel y, debajo, los del Super Admin, agrupados y en el orden del menú", () => {
    render(<SuperAdminPanel />);
    expect(screen.getByRole("heading", { level: 1, name: "Control del Panel" })).toBeInTheDocument();
    expect(tarjetas()).toEqual([...MODULOS_PANEL.map((m) => m.clave), ...MODULOS_SUPER_ADMIN.map((m) => m.clave)]);
    expect(tarjetas().slice(0, MODULOS_PANEL.length)).toEqual([
      "dashboard", "reservas",
      "gestion_web", "marketing", "rrss", "cheques", "tienda",
      "facturas", "albaranes", "usuarios",
      "peticiones", "ayuda", "avisos", "mi_cuenta",
    ]);
    expect(tarjetas().slice(MODULOS_PANEL.length)).toEqual([
      "control_panel", "sa_usuarios", "auditoria", "informes", "tickets",
      "gestor_gasto", "servicios",
      "trafico_web", "logs", "resenas",
      "ecommerce", "asistente_telefonico", "espacios", "bot_web",
    ]);
    // La fila vieja «espacios» del Admin Panel no pinta nada en el Admin Panel (la tarjeta «espacios» es la del Super Admin).
    expect(screen.getAllByTestId("funcionalidad-espacios")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: "Módulos del Super Admin" })).toBeInTheDocument();
    // Grupos con su título; cada lista se llama como su grupo.
    const grupos = { "Día a día": ["dashboard", "reservas"], "Compras y equipo": ["facturas", "albaranes", "usuarios"], "Ayuda y cuenta": ["peticiones", "ayuda", "avisos", "mi_cuenta"], Administración: ["control_panel", "sa_usuarios", "auditoria", "informes", "tickets"], "Más módulos": ["ecommerce", "asistente_telefonico", "espacios", "bot_web"] };
    for (const [titulo, claves] of Object.entries(grupos)) {
      const lista = screen.getByRole("list", { name: titulo });
      expect(within(lista).getAllByRole("listitem").map((li) => li.getAttribute("data-testid"))).toEqual(claves.map((c) => `funcionalidad-${c}`));
    }
    // «Web y clientes» está en los dos paneles.
    expect(screen.getAllByRole("list", { name: "Web y clientes" })).toHaveLength(2);
  });

  it("resumen: activados de los que se pueden apagar, desactivados, fuera de tu menú y último cambio", () => {
    h.toggles.push({ section_key: "superadmin:ecommerce", label: "Ecommerce · menú del super admin", enabled: false });
    render(<SuperAdminPanel />);
    const resumen = screen.getByTestId("resumen-control");
    // 10 se pueden apagar; Facturas apagado (Subir albaranes hereda de Facturas mientras no tenga fila).
    expect(within(resumen).getByText("Activados").nextSibling).toHaveTextContent("8de 10");
    expect(within(resumen).getByText("Desactivados").nextSibling).toHaveTextContent("2");
    expect(within(resumen).getByText("Fuera de tu menú").nextSibling).toHaveTextContent("1");
    expect(within(resumen).getByText("Último cambio")).toBeInTheDocument();
  });

  it("sin fila, el módulo sale activado para el equipo y en tu menú; cada tarjeta lleva su descripción y su estado", () => {
    render(<SuperAdminPanel />);
    const peticiones = screen.getByTestId("funcionalidad-peticiones");
    expect(peticiones).toHaveAttribute("data-activa", "true");
    expect(within(peticiones).getByText("Lo ve el equipo")).toBeInTheDocument();
    expect(within(peticiones).getByText("Lo ves en tu menú")).toBeInTheDocument();
    expect(within(peticiones).getByText(/Reportar errores, pedir mejoras/)).toBeInTheDocument();
    expect(equipo("Nueva petición")).toBeChecked();
    expect(tuMenu("Nueva petición")).toBeChecked();
    expect(equipo("RRSS")).toBeChecked();

    const facturas = screen.getByTestId("funcionalidad-facturas");
    expect(facturas).toHaveAttribute("data-activa", "false");
    expect(equipo("Facturas")).not.toBeChecked();
    expect(equipo("Facturas")).toHaveAccessibleDescription("Oculto para el equipo");
    expect(within(facturas).getByText(/^Último cambio /)).toBeInTheDocument();
    // Sin fila no hay «Último cambio».
    expect(within(peticiones).queryByText(/^Último cambio /)).toBeNull();
    expect(within(screen.getByTestId("funcionalidad-reservas")).getByText(/Libro de reservas/)).toBeInTheDocument();
  });

  it("Subir albaranes empieza como Facturas (si estaba apagado, sigue apagado) y tiene su propio interruptor", () => {
    render(<SuperAdminPanel />);
    expect(equipo("Subir albaranes")).not.toBeChecked();
    fireEvent.click(equipo("Subir albaranes"));
    return waitFor(() => expect(h.setEnabled).toHaveBeenCalledWith("albaranes", "Subir albaranes", true));
  });

  it("Dashboard, Ayuda, Avisos y Mi cuenta: «Siempre activo» para el equipo, con el porqué; en tu menú, los que son del menú", () => {
    render(<SuperAdminPanel />);
    for (const clave of ["dashboard", "ayuda", "avisos", "mi_cuenta"]) {
      const tarjeta = screen.getByTestId(`funcionalidad-${clave}`);
      expect(within(tarjeta).queryByRole("switch", { name: /para el equipo$/ })).toBeNull();
      expect(within(tarjeta).getByText("Siempre activo para el equipo")).toBeInTheDocument();
    }
    expect(within(screen.getByTestId("funcionalidad-dashboard")).getByText(/portada del panel/)).toBeInTheDocument();
    // Dashboard y Ayuda están en el menú (se pueden quitar del tuyo); Avisos y Mi cuenta, no.
    expect(tuMenu("Dashboard")).toBeChecked();
    expect(tuMenu("Ayuda")).toBeChecked();
    expect(within(screen.getByTestId("funcionalidad-avisos")).queryByRole("switch")).toBeNull();
    expect(within(screen.getByTestId("funcionalidad-mi_cuenta")).queryByRole("switch")).toBeNull();
    expect(screen.getAllByRole("switch", { name: /para el equipo$/ })).toHaveLength(10);
    expect(screen.getAllByRole("switch", { name: /en tu menú$/ })).toHaveLength(MODULOS_MENU.length + MODULOS_SUPER_ADMIN.length - 1);
  });

  it("el interruptor y su texto cambian el módulo para el equipo (la fila se crea al primer cambio)", async () => {
    render(<SuperAdminPanel />);
    fireEvent.click(equipo("Facturas"));
    await waitFor(() => expect(h.setEnabled).toHaveBeenCalledWith("facturas", "Facturas", true));
    fireEvent.click(within(screen.getByTestId("funcionalidad-reservas")).getByText("Equipo", { selector: "label" }));
    await waitFor(() => expect(h.setEnabled).toHaveBeenCalledWith("reservas", "Reservas", false));
    // RRSS y Nueva petición no tienen fila: se guardan con su clave nueva.
    fireEvent.click(equipo("RRSS"));
    await waitFor(() => expect(h.setEnabled).toHaveBeenCalledWith("rrss", "RRSS", false));
    fireEvent.click(equipo("Nueva petición"));
    await waitFor(() => expect(h.setEnabled).toHaveBeenCalledWith("peticiones", "Nueva petición", false));
  });

  it("«En tu menú» quita del menú del super admin un módulo del Admin Panel o del Super Admin", async () => {
    h.toggles.push({ section_key: "superadmin:bot_web", label: "Bot Web · menú del super admin", enabled: false });
    render(<SuperAdminPanel />);
    fireEvent.click(tuMenu("Reservas"));
    await waitFor(() => expect(h.setVisibleSuperAdmin).toHaveBeenCalledWith("reservas", "Reservas", false));
    expect(h.setEnabled).not.toHaveBeenCalled();
    expect(tuMenu("Bot Web (Super Admin)")).not.toBeChecked();
    expect(screen.getByTestId("funcionalidad-bot_web")).toHaveAttribute("data-activa", "false");
    fireEvent.click(tuMenu("Bot Web (Super Admin)"));
    await waitFor(() => expect(h.setVisibleSuperAdmin).toHaveBeenCalledWith("bot_web", "Bot Web", true));
    // Control del Panel no se puede quitar de tu menú (es donde se vuelven a poner).
    const control = screen.getByTestId("funcionalidad-control_panel");
    expect(within(control).queryByRole("switch")).toBeNull();
    expect(within(control).getByText("Siempre en tu menú")).toBeInTheDocument();
  });

  it("«Dar al equipo» sale en tus módulos, bloqueado mientras no estén preparados", () => {
    render(<SuperAdminPanel />);
    const dar = screen.getAllByRole("switch", { name: /^Dar .+ al equipo$/ });
    expect(dar).toHaveLength(MODULOS_SUPER_ADMIN.length - 1);
    for (const s of dar) {
      expect(s).toBeDisabled();
      expect(s).not.toBeChecked();
      expect(s).toHaveAccessibleDescription("Sin preparar: sus datos aún son solo tuyos");
    }
  });

  it("mientras guarda, el interruptor no se puede volver a pulsar (los demás, sí)", async () => {
    let terminar: (v: boolean) => void = () => {};
    h.setEnabled.mockImplementation(() => new Promise<boolean>((r) => { terminar = r; }));
    render(<SuperAdminPanel />);
    fireEvent.click(equipo("Usuarios"));
    await waitFor(() => expect(equipo("Usuarios")).toBeDisabled());
    expect(tuMenu("Usuarios")).toBeEnabled();
    expect(screen.getByLabelText("Guardando")).toBeInTheDocument();
    terminar(true);
    await waitFor(() => expect(equipo("Usuarios")).toBeEnabled());
  });

  it("al abrirse vuelve a leer los interruptores; mientras carga, lo dice", () => {
    h.loading = true;
    const { rerender } = render(<SuperAdminPanel />);
    expect(h.refetch).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Cargando los módulos…");
    expect(screen.queryByTestId("resumen-control")).toBeNull();
    h.loading = false;
    h.toggles = [];
    rerender(<SuperAdminPanel />);
    // Sin ninguna fila (BD vacía): todos activados y en tu menú; nada dado al equipo.
    expect(within(screen.getByTestId("resumen-control")).getByText("Activados").nextSibling).toHaveTextContent("10de 10");
    expect(within(screen.getByTestId("resumen-control")).getByText("Fuera de tu menú").nextSibling).toHaveTextContent("0");
    expect(
      screen.getAllByRole("switch").filter((s) => !s.hasAttribute("disabled")).every((s) => s.getAttribute("aria-checked") === "true"),
    ).toBe(true);
  });
});
