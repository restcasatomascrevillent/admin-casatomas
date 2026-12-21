import { useEffect, useRef, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { hoyMadrid } from "@/lib/cheques/caducidad";
import { REFRESCO_PERIODICO, nombreCanalUnico, vigilarCanal } from "@/lib/realtimeCanal";
import { CLAVE_MENSAJES } from "@/hooks/useMensajesReserva";
import { useReservasPorGestionar, CLAVE_RESERVAS_POR_GESTIONAR } from "@/hooks/useReservasPorGestionar";
import { esCambioPropio } from "@/lib/reservas/cambiosPropios";
import { detectarNuevas, type AlertaNueva, type CancelacionFila, type MensajeFila } from "@/lib/avisosEnVivo/detectar";
import { avisosEnVivo } from "@/lib/avisosEnVivo/preferencias";

/** Estado compartido de los avisos en vivo (sonido y cuántos han saltado sin mirarse). */
export function useEstadoAvisosEnVivo() {
  return useSyncExternalStore(avisosEnVivo.suscribir, avisosEnVivo.leer, avisosEnVivo.leer);
}

/** Inicio de esta sesión del panel: solo cuentan las cancelaciones posteriores. */
const INICIO_SESION = new Date().toISOString();

/**
 * Detecta lo nuevo que gestionar (reservas web/teléfono pendientes o verificadas, solicitudes del
 * asistente, cancelaciones de clientes) a partir de «Por gestionar» y de una consulta pequeña de
 * cancelaciones posteriores a abrir el panel. Ambas comparten la primera posición de clave
 * `reservas-por-gestionar`: las refresca el realtime de `useReservasEnVivo` y el sondeo periódico.
 * `alAvisar` recibe solo lo nuevo, una vez por sesión.
 */
export function useAvisosEnVivo(habilitado: boolean, alAvisar: (nuevas: AlertaNueva[]) => void) {
  const { items, listo: porGestionarListo } = useReservasPorGestionar(habilitado);
  const canceladas = useQuery({
    queryKey: [CLAVE_RESERVAS_POR_GESTIONAR, "canceladas", INICIO_SESION],
    enabled: habilitado,
    ...REFRESCO_PERIODICO,
    queryFn: async (): Promise<CancelacionFila[]> => {
      const { data, error } = await supabase
        .from("reservas")
        .select("id, nombre, fecha, hora, numero_comensales, canal")
        .eq("estado", "cancelada")
        .gte("updated_at", INICIO_SESION)
        .gte("fecha", hoyMadrid())
        .limit(50);
      if (error) throw error;
      return (data ?? []) as CancelacionFila[];
    },
  });

  // Respuestas de clientes (21/12/2026, pedido del dueño: que salga el aviso y la conversación se
  // cargue sola). Clave bajo «mensajes-reserva»: la refresca el canal de abajo junto con la ficha,
  // la bandeja y el contador. Si la tabla no se puede leer, no bloquea el resto de avisos.
  const mensajes = useQuery({
    queryKey: [CLAVE_MENSAJES, "avisos", INICIO_SESION],
    enabled: habilitado,
    ...REFRESCO_PERIODICO,
    queryFn: async (): Promise<MensajeFila[]> => {
      // mensajes_reserva aún no está en los tipos generados.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from("mensajes_reserva")
        .select("id, reserva_id, de, texto, asunto, reserva:reservas(nombre)")
        .eq("direccion", "entrante")
        .eq("leido", false)
        .gte("created_at", INICIO_SESION)
        .limit(50);
      if (error) throw error;
      return (data ?? []) as MensajeFila[];
    },
  });
  useMensajesEnVivo(habilitado);

  const avisados = useRef<Set<string>>(new Set());
  const listo = useRef(false);
  const alAvisarRef = useRef(alAvisar);
  useEffect(() => {
    alAvisarRef.current = alAvisar;
  }, [alAvisar]);
  const datosListos = habilitado && porGestionarListo && canceladas.isSuccess && (mensajes.isSuccess || mensajes.isError);

  useEffect(() => {
    if (!datosListos) return;
    const { nuevas, avisados: siguiente } = detectarNuevas({
      porGestionar: items,
      canceladas: canceladas.data ?? [],
      mensajes: mensajes.data ?? [],
      avisados: avisados.current,
      primeraVez: !listo.current,
      esPropio: (id) => esCambioPropio(id),
    });
    avisados.current = siguiente;
    listo.current = true;
    if (nuevas.length > 0) alAvisarRef.current(nuevas);
  }, [datosListos, items, canceladas.data, mensajes.data]);

  return { cuantasPorGestionar: habilitado ? items.length : 0 };
}

/**
 * Al llegar una respuesta de un cliente, resend-webhook crea su aviso (`notificaciones_dashboard`,
 * tipo `reserva_mensaje`, ya en realtime): en cuanto entra se vuelven a pedir todas las consultas
 * de mensajes (ficha abierta, bandeja, contador y avisos). Sin realtime queda el sondeo de cada minuto.
 */
function useMensajesEnVivo(activo: boolean): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!activo) return;
    const nombre = nombreCanalUnico("mensajes-reserva-en-vivo");
    const vigilancia = vigilarCanal(nombre, {
      tabla: "notificaciones_dashboard",
      alSuscribirse: (vez) => {
        if (vez > 1) void queryClient.invalidateQueries({ queryKey: [CLAVE_MENSAJES] });
      },
    });
    const canal = supabase
      .channel(nombre)
      .on("system", {}, vigilancia.alMensajeSistema)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notificaciones_dashboard", filter: "tipo=eq.reserva_mensaje" },
        () => void queryClient.invalidateQueries({ queryKey: [CLAVE_MENSAJES] }),
      )
      .subscribe(vigilancia.alCambiarEstado);
    return () => {
      vigilancia.cerrar();
      supabase.removeChannel(canal);
    };
  }, [queryClient, activo]);
}
