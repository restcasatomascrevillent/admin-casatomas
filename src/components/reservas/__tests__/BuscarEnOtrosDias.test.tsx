/**
 * La lupa de Reservas también mira otros días (17/12/2026, petición del dueño): el orden en que se ofrecen
 * las reservas encontradas fuera del día que se ve.
 */
import { describe, it, expect } from "vitest";
import { ordenarOtrosDias } from "@/components/reservas/BuscarEnOtrosDias";
import type { ReservaEncontrada } from "@/hooks/useBusquedaReservas";

const r = (id: string, fecha: string, hora: string, estado = "confirmada"): ReservaEncontrada => ({
  id, fecha, hora, estado, nombre: id, telefono: null, email: null, numero_comensales: 2, espacio_id: null, notas_cliente: null,
});

describe("ordenarOtrosDias", () => {
  it("quita las del día que se ve; primero las que vienen (la más cercana antes), luego las pasadas (la más reciente antes)", () => {
    const orden = ordenarOtrosDias(
      [r("lejos", "2027-02-01", "14:00"), r("vista", "2026-12-20", "21:00"), r("pasada-vieja", "2026-10-01", "14:00"), r("hoy-cena", "2026-12-17", "21:00"), r("pasada", "2026-12-10", "14:00"), r("cerca", "2026-12-18", "13:30")],
      { fechaVista: "2026-12-20", hoy: "2026-12-17" },
    );
    expect(orden.map((x) => x.id)).toEqual(["hoy-cena", "cerca", "lejos", "pasada", "pasada-vieja"]);
  });

  it("las anuladas, al final de su grupo", () => {
    const orden = ordenarOtrosDias(
      [r("anulada", "2026-12-18", "13:00", "cancelada"), r("viva", "2026-12-25", "14:00")],
      { fechaVista: "2026-12-17", hoy: "2026-12-17" },
    );
    expect(orden.map((x) => x.id)).toEqual(["viva", "anulada"]);
  });
});
