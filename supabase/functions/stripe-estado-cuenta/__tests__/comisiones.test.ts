import { describe, expect, it, vi } from "vitest";
import { LIMITE_COMISIONES_POR_VISITA, recuperarComisionesPendientes } from "../comisiones";

describe("stripe-estado-cuenta · comisiones sin guardar", () => {
  it("guarda en euros la comisión real de cada cheque pendiente", async () => {
    const guardar = vi.fn(async () => {});
    const n = await recuperarComisionesPendientes({
      listarPendientes: async (limite) => {
        expect(limite).toBe(LIMITE_COMISIONES_POR_VISITA);
        return [{ id: "a", stripe_payment_intent_id: "pi_a" }, { id: "b", stripe_payment_intent_id: "pi_b" }];
      },
      // Tarjeta británica en un cobro de 101,78 €: 2,5 % + 0,25 € = 2,79 €.
      leerComisionCentimos: async (pi) => (pi === "pi_a" ? 279 : 178),
      guardar,
    });
    expect(n).toBe(2);
    expect(guardar).toHaveBeenCalledWith("a", 2.79);
    expect(guardar).toHaveBeenCalledWith("b", 1.78);
  });

  it("deja sin tocar el cheque cuya comisión Stripe aún no tiene", async () => {
    const guardar = vi.fn(async () => {});
    const n = await recuperarComisionesPendientes({
      listarPendientes: async () => [{ id: "a", stripe_payment_intent_id: "pi_a" }],
      leerComisionCentimos: async () => null,
      guardar,
    });
    expect(n).toBe(0);
    expect(guardar).not.toHaveBeenCalled();
  });

  it("un cheque que falla no impide recuperar los demás", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const guardar = vi.fn(async () => {});
    const n = await recuperarComisionesPendientes({
      listarPendientes: async () => [{ id: "a", stripe_payment_intent_id: "pi_a" }, { id: "b", stripe_payment_intent_id: "pi_b" }],
      leerComisionCentimos: async (pi) => { if (pi === "pi_a") throw new Error("Stripe caído"); return 41; },
      guardar,
    });
    expect(n).toBe(1);
    expect(guardar).toHaveBeenCalledWith("b", 0.41);
    error.mockRestore();
  });

  it("si no se pueden leer los pendientes devuelve 0 sin lanzar", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const n = await recuperarComisionesPendientes({
      listarPendientes: async () => { throw new Error("sin base de datos"); },
      leerComisionCentimos: async () => 1,
      guardar: async () => {},
    });
    expect(n).toBe(0);
    error.mockRestore();
  });
});
