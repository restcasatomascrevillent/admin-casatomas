/**
 * Comisiones de Stripe que quedaron sin guardar en `cheques_regalo.stripe_fee_eur`.
 *
 * El webhook de la web las guarda al cobrar, pero Stripe a veces todavía no
 * tiene lista la liquidación del cobro (`balance_transaction`) en ese momento
 * y el cheque se queda sin su comisión real: el panel la estimaba entonces con
 * la tarifa de tarjetas europeas, que se queda corta con tarjetas de fuera
 * (Reino Unido 2,5 %, resto del mundo más). Al abrir Cheques › Stripe se
 * rellenan las que falten con el dato real de Stripe.
 *
 * Sin dependencias de Deno ni de las librerías: recibe lo justo de cada
 * cliente, para poder probarlo con vitest.
 */

export interface ChequeSinComision { id: string; stripe_payment_intent_id: string }

export interface DepsComisiones {
  /** Cheques pagados por Stripe que aún no tienen comisión guardada. */
  listarPendientes: (limite: number) => Promise<ChequeSinComision[]>;
  /** Comisión del cobro en céntimos, o null si Stripe aún no la tiene. */
  leerComisionCentimos: (paymentIntentId: string) => Promise<number | null>;
  guardar: (chequeId: string, comisionEur: number) => Promise<void>;
}

/** Tope por visita: cada cheque es una llamada a Stripe. */
export const LIMITE_COMISIONES_POR_VISITA = 25;

/**
 * Rellena las comisiones que falten y devuelve cuántas se han guardado.
 * A mejor esfuerzo: un cheque que falla no impide los demás ni rompe la pestaña.
 */
export async function recuperarComisionesPendientes(deps: DepsComisiones): Promise<number> {
  let pendientes: ChequeSinComision[];
  try {
    pendientes = await deps.listarPendientes(LIMITE_COMISIONES_POR_VISITA);
  } catch (error) {
    console.error("[stripe-estado-cuenta] no se pudieron leer los cheques sin comisión:", error);
    return 0;
  }
  let guardadas = 0;
  for (const cheque of pendientes) {
    try {
      const centimos = await deps.leerComisionCentimos(cheque.stripe_payment_intent_id);
      if (centimos == null || !Number.isFinite(centimos) || centimos < 0) continue;
      await deps.guardar(cheque.id, centimos / 100);
      guardadas++;
    } catch (error) {
      console.error(`[stripe-estado-cuenta] no se pudo recuperar la comisión del cheque ${cheque.id}:`, error);
    }
  }
  return guardadas;
}
