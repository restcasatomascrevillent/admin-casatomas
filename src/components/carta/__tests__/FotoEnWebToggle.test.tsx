import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { FotoEnWebToggle } from "../FotoEnWebToggle";

const toggleFotoWeb = { mutate: vi.fn(), isPending: false };
vi.mock("@/hooks/useVinos", () => ({
  useVinos: () => ({
    eliminarVino: { mutate: vi.fn(), isPending: false }, toggleExpanded: { mutate: vi.fn(), isPending: false }, toggleFotoWeb,
    toggleRestaurante: { mutate: vi.fn(), isPending: false }, toggleTouza: { mutate: vi.fn(), isPending: false },
    actualizarVino: { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }, categorias: [],
  }),
}));
vi.mock("@/components/carta/usePreciosCompraVinos", () => ({ usePreciosCompraVinos: () => new Map() }));
vi.mock("@/components/carta/parker/usePuntuacionesParker", () => ({
  usePuntuacionesParker: () => ({ filas: [], isLoading: false, porVino: () => [], guardar: {}, confirmar: {}, borrar: {} }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const FOTO = "https://x.supabase.co/storage/v1/object/public/vinos/a-carta-webp.webp";

describe("Interruptor «Foto en la web»", () => {
  it("encendido por defecto; apagarlo pide ocultar la foto", () => {
    const onChange = vi.fn();
    render(<FotoEnWebToggle imagenUrl={FOTO} nombre="Albariño" mostrar={true} isPending={false} onChange={onChange} />);
    const sw = screen.getByRole("switch", { name: "Foto en la web: Albariño" });
    expect(sw).toBeChecked();
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("apagado: avisa de que la foto sigue guardada", () => {
    render(<FotoEnWebToggle imagenUrl={FOTO} nombre="Albariño" mostrar={false} isPending={false} onChange={vi.fn()} />);
    expect(screen.getByRole("switch")).not.toBeChecked();
    expect(screen.getByText("La foto está guardada pero el cliente no la ve.")).toBeInTheDocument();
  });

  it("sin foto o sin la migración aplicada, no se puede tocar", () => {
    const { rerender } = render(<FotoEnWebToggle imagenUrl={null} nombre="X" mostrar={true} isPending={false} onChange={vi.fn()} />);
    expect(screen.getByRole("switch")).toBeDisabled();
    rerender(<FotoEnWebToggle imagenUrl={FOTO} nombre="X" mostrar={undefined} isPending={false} onChange={vi.fn()} />);
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.getByRole("switch")).toBeChecked();
  });

  it("en la tarjeta del vino guarda el cambio de ese vino", async () => {
    const { ListaVinos } = await import("../ListaVinos");
    const vino = { id: "v1", nombre: "Albariño", categoria: "Blancos", precio_eur: 24, activado: true, expanded: false, restaurante: true, touza: false, imagen_url: FOTO, imagen_posicion_y: 50, alergenos_oficiales: [], ubicacion_pais: "España", ubicacion_region: "Cambados, Pontevedra", mostrar_foto_web: true };
    render(<ListaVinos vinos={[vino as never]} />);
    fireEvent.click(screen.getByRole("switch", { name: "Foto en la web: Albariño" }));
    expect(toggleFotoWeb.mutate).toHaveBeenCalledWith({ id: "v1", mostrar: false, nombre: "Albariño" });
  });
});
