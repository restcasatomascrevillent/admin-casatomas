// ============================================================================
// Correos en la DEMO (19/12/2026, pedido del dueño)
// ----------------------------------------------------------------------------
// La demo (sfonaclosuafvlhutkon) trabaja con una COPIA de los datos reales: con
// la clave de Resend puesta podría escribir a clientes de verdad. Regla:
//   · En la demo solo sale un correo si TODOS sus destinatarios están en el
//     secreto CORREOS_DEMO_PERMITIDOS (lista separada por comas). Si falta el
//     secreto, en la demo no sale ninguno (cerrado por defecto).
//   · Fuera de la demo (producción) no cambia nada.
// Se reconoce la demo por SUPABASE_URL, que pone Supabase solo: no depende de
// que alguien se acuerde de configurar nada.
// Copia idéntica en web-casatomas/supabase/functions/_shared/correos-demo.ts.
// ============================================================================

export const REF_DEMO = "sfonaclosuafvlhutkon";

type LeerEnv = (nombre: string) => string | undefined;
const envDeno: LeerEnv = (n) => {
  try {
    return Deno.env.get(n);
  } catch {
    return undefined;
  }
};

export function esDemo(env: LeerEnv = envDeno): boolean {
  return (env("SUPABASE_URL") ?? "").includes(REF_DEMO);
}

const soloEmail = (d: string): string => {
  const m = /<([^<>]+)>\s*$/.exec(d);
  return (m ? m[1] : d).trim().toLowerCase();
};

export function correosPermitidosDemo(env: LeerEnv = envDeno): Set<string> {
  return new Set(
    (env("CORREOS_DEMO_PERMITIDOS") ?? "")
      .split(/[,;\s]+/)
      .map(soloEmail)
      .filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)),
  );
}

/** ¿Puede salir un correo a estos destinatarios? (fuera de la demo, siempre). */
export function envioPermitido(destinatarios: ReadonlyArray<string | null | undefined>, env: LeerEnv = envDeno): boolean {
  if (!esDemo(env)) return true;
  const lista = destinatarios.filter((d): d is string => !!d && !!d.trim()).map(soloEmail);
  if (lista.length === 0) return false;
  const permitidos = correosPermitidosDemo(env);
  return lista.every((d) => permitidos.has(d));
}

export const MOTIVO_DEMO = "demo_destinatario_no_permitido";
