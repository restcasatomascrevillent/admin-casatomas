/**
 * Gestor Web › Carta: el buscador va arriba, encima de las secciones, y busca en TODA la carta (19/12/2026,
 * captura del dueño: «que busque en platos, vinos, bebidas… que el buscador busque sobre todo»).
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mutacion = () => ({ mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false });
const visible = { restaurante: true, touza: true, activado: true };
const PLATOS = [
  { id: "p1", nombre: "Ostra con caviar oscietra", categoria: "ENTRANTES", orden: 1, ...visible },
  { id: "p2", nombre: "Paella de marisco", categoria: "ARROCES", orden: 1, ...visible },
];
const BEBIDAS = [{ id: "b1", nombre: "Agua con gas", categoria: "AGUAS", orden: 1, ...visible }];
const VINOS = [
  { id: "v1", nombre: "Pesquera", categoria: "VINOS TINTOS — RIBERA DEL DUERO", denominacion_origen: "Ribera del Duero", orden: 1, ubicacion_pais: "España", ubicacion_region: "Castilla y León", ...visible },
  { id: "v2", nombre: "Champagne con caviar", categoria: "VINOS ESPUMOSOS — CHAMPAGNE", orden: 1, ubicacion_pais: "Francia", ubicacion_region: "Champagne", ...visible },
];
const COCTELES = [{ id: "c1", nombre: "Cóctel Caviar Martini", categoria: "CLÁSICOS", orden: 1, ...visible }];

const lista = (etiqueta: string) => ({ items }: { items: { nombre: string }[] }) => (
  <ul aria-label={etiqueta}>{items.map((i) => <li key={i.nombre}>{i.nombre}</li>)}</ul>
);

vi.mock("@/hooks/usePlatos", () => ({
  usePlatos: () => ({ platos: PLATOS, isLoading: false, categorias: ["ENTRANTES", "ARROCES"], guardarOrden: mutacion() }),
}));
vi.mock("@/hooks/useBebidas", () => ({
  useBebidas: () => ({ bebidas: BEBIDAS, isLoading: false, categorias: ["AGUAS"], guardarOrden: mutacion() }),
}));
vi.mock("@/hooks/useVinos", async () => {
  const { categoriasOrdenadas } = await import("@/lib/orden-carta");
  return { useVinos: () => ({ vinos: VINOS, isLoading: false, categorias: categoriasOrdenadas(VINOS), guardarOrden: mutacion() }) };
});
vi.mock("@/hooks/useCocteles", () => ({
  useCocteles: () => ({ cocteles: COCTELES, isLoading: false, categorias: ["CLÁSICOS"], guardarOrden: mutacion() }),
}));
vi.mock("@/components/carta/ListaPlatos", () => ({ ListaPlatos: ({ platos }: { platos: { nombre: string }[] }) => lista("platos")({ items: platos }) }));
vi.mock("@/components/carta/ListaBebidas", () => ({ ListaBebidas: ({ bebidas }: { bebidas: { nombre: string }[] }) => lista("bebidas")({ items: bebidas }) }));
vi.mock("@/components/carta/ListaVinos", () => ({ ListaVinos: ({ vinos }: { vinos: { nombre: string }[] }) => lista("vinos")({ items: vinos }) }));
vi.mock("@/components/carta/ListaCocteles", () => ({ ListaCocteles: ({ cocteles }: { cocteles: { nombre: string }[] }) => lista("cócteles")({ items: cocteles }) }));
vi.mock("@/components/carta/PlatoForm", () => ({ PlatoForm: () => null }));
vi.mock("@/components/carta/BebidaForm", () => ({ BebidaForm: () => null }));
vi.mock("@/components/carta/VinoForm", () => ({ VinoForm: () => null }));
vi.mock("@/components/carta/CoctelForm", () => ({ CoctelForm: () => null }));
vi.mock("@/components/carta/AjustePreciosModal", () => ({ AjustePreciosModal: () => null }));
vi.mock("@/components/carta/BotonVinoDesdeFoto", () => ({ BotonVinoDesdeFoto: () => null }));
vi.mock("@/components/carta/EncuestaVinoFavorito", () => ({ EncuestaVinoFavorito: () => null }));
vi.mock("@/components/carta/InterruptorCartaBebidas", () => ({ InterruptorCartaBebidas: () => null }));
vi.mock("@/components/carta/InterruptoresFotosPlatos", () => ({ InterruptoresFotosPlatos: () => <p>interruptores fotos</p> }));
vi.mock("@/components/carta/imprimir/BotonCartaImprimir", () => ({ BotonCartaImprimir: () => null }));
vi.mock("@/hooks/useUserRole", () => ({ useCanAccessSection: () => ({ canAccess: true, loading: false }) }));

import TabCarta from "../tabs/TabCarta";

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const buscador = () => screen.getByRole("searchbox", { name: "Buscar en toda la carta" });
const buscar = (texto: string) => fireEvent.change(buscador(), { target: { value: texto } });
const nombres = (etiqueta: string) =>
  within(screen.getByRole("list", { name: etiqueta })).getAllByRole("listitem").map((li) => li.textContent);

describe("Buscador de toda la carta", () => {
  it("está encima de las secciones (Platos, Bebidas, Vinos, Cócteles)", () => {
    render(<MemoryRouter><TabCarta /></MemoryRouter>);
    const pestanas = screen.getByRole("tab", { name: /Platos/ });
    expect(buscador().compareDocumentPosition(pestanas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("busca a la vez en platos, vinos y cócteles, sin tildes ni mayúsculas, y cada pestaña dice cuántos coinciden", () => {
    render(<MemoryRouter><TabCarta /></MemoryRouter>);
    buscar("CAVIAR");
    expect(nombres("platos")).toEqual(["Ostra con caviar oscietra"]);
    expect(nombres("vinos")).toEqual(["Champagne con caviar"]);
    expect(nombres("cócteles")).toEqual(["Cóctel Caviar Martini"]);
    // Bebidas no tiene ninguno: su bloque no sale.
    expect(screen.queryByRole("region", { name: "Resultados en Bebidas" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Platos/ })).toHaveTextContent("1");
    // Buscando, la categoría y los interruptores de la sección no se ven.
    expect(screen.queryByRole("combobox", { name: "Categoría" })).not.toBeInTheDocument();
    expect(screen.queryByText("interruptores fotos")).not.toBeInTheDocument();

    buscar("coctel");
    expect(nombres("cócteles")).toEqual(["Cóctel Caviar Martini"]);
  });

  it("encuentra los vinos por denominación o región aunque esté en Platos", () => {
    render(<MemoryRouter><TabCarta /></MemoryRouter>);
    buscar("ribera");
    expect(nombres("vinos")).toEqual(["Pesquera"]);
    expect(screen.queryByRole("list", { name: "platos" })).not.toBeInTheDocument();
  });

  it("sin coincidencias lo dice, y al borrar vuelve la sección elegida con su categoría", () => {
    render(<MemoryRouter><TabCarta /></MemoryRouter>);
    buscar("zzz");
    expect(screen.getByText("Nada coincide en la carta.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Limpiar búsqueda" }));
    expect(nombres("platos")).toEqual(["Ostra con caviar oscietra"]);
    expect(screen.getByRole("combobox", { name: "Categoría" })).toBeInTheDocument();
  });
});
