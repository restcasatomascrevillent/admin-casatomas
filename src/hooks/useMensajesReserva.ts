// ============================================================================
// useMensajesReserva — datos de «Mensajes» (ficha de la reserva y bandeja)
// ----------------------------------------------------------------------------
// Tabla `mensajes_reserva` (20270101100000): los tipos generados aún no la
// conocen, de ahí el `as any` en un único sitio (`tabla()`).
// Las respuestas llegan por resend-webhook; la campana avisa. Aquí se refresca
// cada minuto para el contador sin depender de Realtime.
// ============================================================================
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  COLUMNAS_MENSAJE,
  textoError,
  type EnvioAutomatico,
  type MensajeReserva,
} from "@/lib/reservas/mensajesReserva";

export const CLAVE_MENSAJES = "mensajes-reserva";
const REFRESCO_MS = 60_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sinTipos = () => supabase as any;
const tabla = () => sinTipos().from("mensajes_reserva");

export interface Conversacion {
  mensajes: MensajeReserva[];
  envios: EnvioAutomatico[];
}

async function cargarConversacion(reservaId: string): Promise<Conversacion> {
  const [m, e] = await Promise.all([
    tabla().select(COLUMNAS_MENSAJE).eq("reserva_id", reservaId).order("created_at", { ascending: true }),
    sinTipos()
      .from("envios_email_reserva")
      .select("id, tipo_email, destinatario, resultado, estado_entrega, creado_at, enviado_at")
      .eq("reserva_id", reservaId)
      .order("creado_at", { ascending: true }),
  ]);
  if (m.error) throw new Error(m.error.message);
  // Sin los correos automáticos (p. ej. sin permiso) la conversación sigue valiendo.
  return { mensajes: (m.data ?? []) as MensajeReserva[], envios: e.error ? [] : ((e.data ?? []) as unknown as EnvioAutomatico[]) };
}

export function useConversacionReserva(reservaId: string) {
  return useQuery({
    queryKey: [CLAVE_MENSAJES, "reserva", reservaId],
    queryFn: () => cargarConversacion(reservaId),
    refetchInterval: REFRESCO_MS,
    staleTime: 15_000,
  });
}

export type FiltroBandeja = "sin_leer" | "sin_asignar" | "todos";

export interface MensajeBandeja extends MensajeReserva {
  reserva: { id: string; nombre: string | null; fecha: string | null; hora: string | null } | null;
}

async function cargarBandeja(filtro: FiltroBandeja): Promise<MensajeBandeja[]> {
  let q = tabla()
    .select(`${COLUMNAS_MENSAJE}, reserva:reservas(id, nombre, fecha, hora)`)
    .eq("direccion", "entrante")
    .order("created_at", { ascending: false })
    .limit(200);
  if (filtro === "sin_leer") q = q.eq("leido", false);
  if (filtro === "sin_asignar") q = q.is("reserva_id", null);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as MensajeBandeja[];
}

export function useBandejaMensajes(filtro: FiltroBandeja) {
  return useQuery({ queryKey: [CLAVE_MENSAJES, "bandeja", filtro], queryFn: () => cargarBandeja(filtro), refetchInterval: REFRESCO_MS });
}

/** Respuestas sin leer (para el contador de la pestaña). null si no se puede leer. */
export function useMensajesSinLeer() {
  return useQuery({
    queryKey: [CLAVE_MENSAJES, "sin-leer"],
    queryFn: async (): Promise<number | null> => {
      const { count, error } = await tabla().select("id", { count: "exact", head: true }).eq("direccion", "entrante").eq("leido", false);
      return error ? null : count ?? 0;
    },
    refetchInterval: REFRESCO_MS,
  });
}

export function useMarcarLeidos() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      if (ids.length === 0) return;
      const { error } = await tabla().update({ leido: true }).in("id", ids);
      if (error) throw new Error(error.message);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [CLAVE_MENSAJES] }),
  });
}

export function useAsignarMensaje() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ mensajeId, reservaId }: { mensajeId: string; reservaId: string }) => {
      const { data, error } = await sinTipos().rpc("mensajes_reserva_asignar", { p_mensaje: mensajeId, p_reserva: reservaId });
      if (error) throw new Error(error.message);
      if (data !== true) throw new Error("Ese mensaje ya estaba asignado a otra reserva.");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [CLAVE_MENSAJES] }),
  });
}

async function codigoError(error: unknown): Promise<string | null> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const cuerpo = (await ctx.clone().json()) as { error?: string };
      if (cuerpo?.error) return cuerpo.error;
    } catch {
      /* cuerpo no JSON */
    }
  }
  return null;
}

export interface EnvioMensaje {
  reservaId: string;
  texto: string;
  /** Id del mensaje del cliente al que se contesta (mismo hilo). */
  responderA?: string | null;
  /** Solo para un correo nuevo (sin responderA). */
  asunto?: string;
}

export function useEnviarMensaje() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (e: EnvioMensaje) => {
      const { data, error } = await supabase.functions.invoke("mensajes-reserva", {
        body: { reserva_id: e.reservaId, texto: e.texto, ...(e.responderA ? { responder_a: e.responderA } : { asunto: e.asunto }) },
      });
      if (error) throw new Error(textoError(await codigoError(error)));
      const r = data as { ok?: boolean; error?: string } | null;
      if (!r?.ok) throw new Error(textoError(r?.error));
      return r;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [CLAVE_MENSAJES] }),
  });
}

/** Reservas para asignar un mensaje: por nombre, email o teléfono (las más cercanas a hoy primero). */
export async function buscarReservas(texto: string): Promise<Array<{ id: string; nombre: string | null; email: string | null; telefono: string | null; fecha: string; hora: string }>> {
  const t = texto.trim().replace(/[%_,()]/g, " ").trim();
  if (t.length < 2) return [];
  const { data, error } = await sinTipos()
    .from("reservas")
    .select("id, nombre, email, telefono, fecha, hora")
    .or(`nombre.ilike.%${t}%,email.ilike.%${t}%,telefono.ilike.%${t}%`)
    .order("fecha", { ascending: false })
    .limit(10);
  if (error) throw new Error(error.message);
  return (data ?? []) as Array<{ id: string; nombre: string | null; email: string | null; telefono: string | null; fecha: string; hora: string }>;
}
