import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { estadoFotoWebPlato, estadoFotoWebVino, fotoOcultaEnWeb } from "../fotoEnWeb";
import { EtiquetaFotoWeb } from "../EtiquetaFotoWeb";

const fotosEncendidas = { current: true };
vi.mock("@/hooks/useConfiguracionWeb", () => ({
  useConfiguracionWeb: () => ({ mostrarFotosPlatos: { casa_tomas: fotosEncendidas.current, touza: true } }),
}));
const mutacion = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
vi.mock("@/hooks/usePlatos", () => ({
  usePlatos: () => ({
    toggleExpanded: mutacion(), toggleActivado: mutacion(), eliminarPlato: mutacion(),
    actualizarPlato: mutacion(), refrescarPlatos: vi.fn(), categorias: [], unidades: [],
  }),
}));
vi.mock("@/components/carta/video/useColaVideos", () => ({ useColaVideos: () => ({ trabajos: [] }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const URL_FOTO = "https://x.supabase.co/storage/v1/object/public/platos/abc-carta-webp.webp?t=1";
const AJO = "https://x.supabase.co/storage/v1/object/public/platos/5af47fc0-d403-4c7e-9483-755fce9df0f4-carta-webp.webp";

describe("¿Se ve la foto en la web de Casa Tomás?", () => {
  it("plato activo, en carta y con las fotos encendidas: activa", () => {
    expect(estadoFotoWebPlato({ activado: true, restaurante: true, imagen_url: URL_FOTO }, true)).toEqual({ activa: true, motivo: null });
  });

  it("plato: cada motivo por el que no se ve", () => {
    const base = { activado: true, restaurante: true, imagen_url: URL_FOTO };
    expect(estadoFotoWebPlato({ ...base, activado: false }, true)).toEqual({ activa: false, motivo: "plato_desactivado" });
    expect(estadoFotoWebPlato({ ...base, restaurante: null }, true)).toEqual({ activa: false, motivo: "fuera_de_carta" });
    expect(estadoFotoWebPlato(base, false)).toEqual({ activa: false, motivo: "fotos_platos_apagadas" });
    expect(estadoFotoWebPlato({ ...base, imagen_url: AJO }, true)).toEqual({ activa: false, motivo: "oculta_en_web" });
  });

  it("«Ajo y tomate» vuelve a verse si se sube otra foto (el ?t= crece)", () => {
    expect(fotoOcultaEnWeb(`${AJO}?t=1794253638434`)).toBe(true);
    expect(fotoOcultaEnWeb(`${AJO}?t=1794253638435`)).toBe(false);
    expect(fotoOcultaEnWeb(URL_FOTO)).toBe(false);
  });

  it("vinos: no les afecta el interruptor de fotos de platos", () => {
    expect(estadoFotoWebVino({ activado: true, restaurante: true })).toEqual({ activa: true, motivo: null });
    expect(estadoFotoWebVino({ activado: true, restaurante: false })).toEqual({ activa: false, motivo: "fuera_de_carta" });
    expect(estadoFotoWebVino({ activado: false, restaurante: true })).toEqual({ activa: false, motivo: "vino_desactivado" });
  });

  it("la etiqueta dice el estado y, si no se ve, por qué", () => {
    const { rerender } = render(<div className="relative"><EtiquetaFotoWeb estado={{ activa: true, motivo: null }} /></div>);
    expect(screen.getByTestId("etiqueta-foto-web")).toHaveTextContent("Activa en web");
    rerender(<div className="relative"><EtiquetaFotoWeb estado={{ activa: false, motivo: "fotos_platos_apagadas" }} /></div>);
    const etiqueta = screen.getByTestId("etiqueta-foto-web");
    expect(etiqueta).toHaveTextContent("No activa en web");
    expect(etiqueta).toHaveAttribute("title", expect.stringContaining("Fotos de platos en Casa Tomás"));
  });
});

describe("Lista de platos: etiqueta sobre la foto", () => {
  it("sale al enseñar la foto y sigue el interruptor global", async () => {
    const { ListaPlatos } = await import("../ListaPlatos");
    const plato = { id: "p1", nombre: "Croquetas", categoria: "Entrantes", precio_eur: 9, activado: true, restaurante: true, expanded: false, imagen_url: URL_FOTO, imagen_posicion_y: 50 };
    fotosEncendidas.current = true;
    const { unmount } = render(<ListaPlatos platos={[plato as never]} />);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar foto" }));
    expect(within(screen.getByRole("img", { name: "Croquetas" }).parentElement!).getByTestId("etiqueta-foto-web")).toHaveAttribute("data-activa", "si");
    unmount();

    fotosEncendidas.current = false;
    render(<ListaPlatos platos={[plato as never]} />);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar foto" }));
    expect(screen.getByTestId("etiqueta-foto-web")).toHaveAttribute("data-activa", "no");
  });
});
