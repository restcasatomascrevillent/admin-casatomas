/**
 * Facturas › Proveedores › Rappels (migración 20261230100000).
 *
 * Cubre: la ficha del proveedor enseña cada rappel con cómo va; añadir uno
 * (números a la española, tramos ordenados) llama a proveedores_rappel_guardar;
 * el formulario dice qué falta sin llamar a nada; editar manda el id; borrar
 * pide confirmar; sin la migración, un aviso en vez de un fallo; y guardar el
 * rappel no envía el formulario del proveedor.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/integrations/supabase/client", async () => {
  const m = await import("./dobleSupabaseProductos");
  return { supabase: m.doble.supabase };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

import { doble, CATEGORIAS } from "./dobleSupabaseProductos";
import { EditorProveedor } from "../productos/ProveedoresDialog";
import type { Proveedor } from "@/lib/facturas/proveedores";

const PROVEEDOR = {
  id: 9, nombre: "Distribuciones Catral", nombre_comercial: null, cif: "B03000000", activo: true, origen: "carga_inicial", documentos: 3,
  facturas: 3, albaranes: 0, total_facturas: 18500, total_albaranes: 0, ultima_fecha: "2026-11-30", variantes: [], alias: [], cifs_extra: [],
} as unknown as Proveedor;

const RAPPEL = {
  id: 7, proveedor_id: 9, proveedor: "Distribuciones Catral", nombre: "Rappel 2026", desde: "2026-01-01", hasta: "2026-12-31",
  medida: "importe", premio: "porcentaje", tramos: [{ desde: 20000, valor: 3 }, { desde: 30000, valor: 5 }], activo: true,
  estado: "en_curso", acumulado: 18500, importe: 18500, siguiente: { desde: 20000, valor: 3, falta: 1500, pct: 3, premio_eur: 600 },
  proyeccion: 24734.43, proyeccion_llega: true,
};

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <EditorProveedor p={PROVEEDOR} onCerrar={() => undefined} />
    </QueryClientProvider>,
  );
}
const llamadas = (fn: string) => doble.rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);

beforeEach(() => {
  doble.reiniciar();
  doble.fijarTabla("categorias_producto", { data: CATEGORIAS, error: null });
  doble.fijarRpc("proveedores_rappels_listado", () => ({ data: [RAPPEL], error: null }));
  doble.fijarRpc("proveedores_rappel_guardar", () => ({ data: RAPPEL, error: null }));
  doble.fijarRpc("proveedores_rappel_borrar", () => ({ data: true, error: null }));
  doble.fijarRpc("proveedores_editar", () => ({ data: { nombre: "x" }, error: null }));
});

describe("Rappels en la ficha del proveedor", () => {
  it("enseña cada rappel con su periodo, sus tramos y cómo va", async () => {
    montar();
    const seccion = await screen.findByRole("region", { name: "Rappels de Distribuciones Catral" });
    expect(await within(seccion).findByText("Rappel 2026")).toBeInTheDocument();
    expect(llamadas("proveedores_rappels_listado")).toEqual([{ p_proveedor_id: 9 }]);
    expect(within(seccion).getByText("Del 01/01/2026 al 31/12/2026 · todas sus compras")).toBeInTheDocument();
    expect(within(seccion).getByText("3 % desde 20.000 € · 5 % desde 30.000 €")).toBeInTheDocument();
    expect(within(seccion).getByText(/Llevas 18\.500 € · faltan 1\.500 € para el tramo de 3 %\. Al ritmo actual acabarías en 24\.734 €: llegas\./)).toBeInTheDocument();
    expect(within(seccion).getByRole("progressbar", { name: "Avance de Rappel 2026" })).toHaveAttribute("aria-valuenow", "93");
  });

  it("añadir: guarda con los números bien leídos y los tramos en orden, sin enviar el formulario del proveedor", async () => {
    doble.fijarRpc("proveedores_rappels_listado", () => ({ data: [], error: null }));
    montar();
    expect(await screen.findByText("Este proveedor no tiene ningún rappel configurado.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Añadir rappel/ }));
    const form = screen.getByRole("group", { name: "Nuevo rappel" });
    fireEvent.change(within(form).getByLabelText("Nombre"), { target: { value: "Cerveza 2026" } });
    fireEvent.change(within(form).getByLabelText("Desde"), { target: { value: "2026-01-01" } });
    fireEvent.change(within(form).getByLabelText("Hasta"), { target: { value: "2026-12-31" } });
    fireEvent.change(within(form).getByLabelText("Se mide por"), { target: { value: "litros" } });
    await within(form).findByRole("option", { name: "Solo Bebidas › Vinos" });
    fireEvent.change(within(form).getByLabelText("Cuenta"), { target: { value: "1" } });
    fireEvent.change(within(form).getByLabelText("Al llegar a (l)"), { target: { value: "8.000" } });
    fireEvent.change(within(form).getByLabelText("Premio (%)"), { target: { value: "4,5" } });
    fireEvent.click(within(form).getByRole("button", { name: /Añadir otro objetivo/ }));
    fireEvent.change(within(form).getAllByLabelText("Al llegar a (l)")[1], { target: { value: "5.000" } });
    fireEvent.change(within(form).getAllByLabelText("Premio (%)")[1], { target: { value: "3" } });
    fireEvent.click(within(form).getByRole("button", { name: "Guardar rappel" }));
    await waitFor(() => expect(llamadas("proveedores_rappel_guardar")).toHaveLength(1));
    expect(llamadas("proveedores_rappel_guardar")[0]).toEqual({
      p_rappel: {
        proveedor_id: 9, nombre: "Cerveza 2026", desde: "2026-01-01", hasta: "2026-12-31", medida: "litros", categoria_id: 1,
        premio: "porcentaje", tramos: [{ desde: 5000, valor: 3 }, { desde: 8000, valor: 4.5 }], notas: null, activo: true,
      },
    });
    await waitFor(() => expect(screen.queryByRole("group", { name: "Nuevo rappel" })).not.toBeInTheDocument());
    expect(llamadas("proveedores_editar")).toEqual([]);
  });

  it("dice qué falta y no guarda; Intro en un campo guarda el rappel, no el proveedor", async () => {
    doble.fijarRpc("proveedores_rappels_listado", () => ({ data: [], error: null }));
    montar();
    fireEvent.click(await screen.findByRole("button", { name: /Añadir rappel/ }));
    const form = screen.getByRole("group", { name: "Nuevo rappel" });
    fireEvent.click(within(form).getByRole("button", { name: "Guardar rappel" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Pon al menos un objetivo con su premio.");
    expect(llamadas("proveedores_rappel_guardar")).toEqual([]);
    fireEvent.change(within(form).getByLabelText("Al llegar a (€)"), { target: { value: "20.000" } });
    expect(within(form).queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText("Premio (%)"), { target: { value: "3" } });
    fireEvent.keyDown(within(form).getByLabelText("Premio (%)"), { key: "Enter" });
    await waitFor(() => expect(llamadas("proveedores_rappel_guardar")).toHaveLength(1));
    expect(llamadas("proveedores_editar")).toEqual([]);
  });

  it("editar manda el id; pausar lo desactiva", async () => {
    montar();
    fireEvent.click(await screen.findByRole("button", { name: "Editar Rappel 2026" }));
    const form = screen.getByRole("group", { name: "Editar rappel" });
    expect(within(form).getAllByLabelText("Al llegar a (€)").map((i) => (i as HTMLInputElement).value)).toEqual(["20000", "30000"]);
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Guardar rappel" }));
    await waitFor(() => expect(llamadas("proveedores_rappel_guardar")).toHaveLength(1));
    const enviado = (llamadas("proveedores_rappel_guardar")[0] as { p_rappel: Record<string, unknown> }).p_rappel;
    expect(enviado).toMatchObject({ id: 7, activo: false, tramos: RAPPEL.tramos });
    expect(enviado).not.toHaveProperty("proveedor_id");
  });

  it("borrar pide confirmar con un segundo clic", async () => {
    montar();
    fireEvent.click(await screen.findByRole("button", { name: "Borrar Rappel 2026" }));
    expect(llamadas("proveedores_rappel_borrar")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Borrar" }));
    await waitFor(() => expect(llamadas("proveedores_rappel_borrar")).toEqual([{ p_id: 7 }]));
  });

  it("sin la migración: lo avisa y no deja añadir", async () => {
    doble.reiniciar();
    montar();
    expect(await screen.findByText("Los rappels todavía no están activados en esta base de datos.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Añadir rappel/ })).not.toBeInTheDocument();
  });
});
