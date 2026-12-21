import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AuditLogEntry } from "@/hooks/useAuditLog";
import {
  eventosDesdeAuditoria,
  eventosDesdeAvisos,
  eventosDesdeFacturas,
  limitesMes,
  type AvisoFactura,
  type EventoControl,
  type TrabajoFactura,
} from "@/lib/control/calendario";

/** Tablas de audit_log que entran en el control (además de las preguntas a la IA). */
export const TABLAS_CONTROL = ["control_panel", "novedades", "menus_diarios", "tapas", "Platos", "Vinos"] as const;
/** Tope por consulta y mes: si se llega, se avisa de que puede faltar algo. */
export const LIMITE_CONTROL = 3000;

const COLUMNAS_AUDITORIA =
  "id, created_at, actor_user_id, actor_email, actor_label, accion, tabla, registro_id, detalles, tipo_evento, resultado, user_agent";

export interface ControlMes {
  eventos: EventoControl[];
  /** Alguna fuente ha llegado al tope: puede faltar algo del mes. */
  truncado: boolean;
  /** Fuentes que no se han podido leer (el resto sí sale). */
  fallos: string[];
}

/** Nombres de las personas del panel (los ve el super admin con list-users). */
async function nombresUsuarios(): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  try {
    const r = await supabase.functions.invoke<{ users?: Array<{ id: string; email: string | null; display_name: string | null }> }>("list-users");
    for (const u of r.data?.users ?? []) mapa.set(u.id, u.display_name || u.email || "");
  } catch {
    /* sin nombres: se usa el correo que guarda la auditoría */
  }
  return mapa;
}

/**
 * Todo lo del control de un mes: cambios y registros de control de audit_log,
 * preguntas a la IA de facturas, archivos de facturas subidos y avisos de
 * facturas. Cada fuente va por separado: si una falla, salen las demás.
 */
export function useControlAuditoria(mes: Date) {
  const { desde, hasta } = limitesMes(mes);
  const rango = [desde.toISOString(), hasta.toISOString()] as const;
  return useQuery({
    queryKey: ["auditoria-control", rango[0]],
    staleTime: 60_000,
    refetchInterval: 120_000,
    queryFn: async (): Promise<ControlMes> => {
      const [nombres, cambios, ia, lector, facturas, avisos] = await Promise.all([
        nombresUsuarios(),
        supabase
          .from("audit_log_visible")
          .select(COLUMNAS_AUDITORIA)
          .in("tabla", [...TABLAS_CONTROL])
          .in("accion", ["crear", "actualizar", "eliminar", "ejecutar"])
          .gte("created_at", rango[0])
          .lt("created_at", rango[1])
          .order("created_at", { ascending: false })
          .limit(LIMITE_CONTROL),
        supabase
          .from("audit_log_visible")
          .select(COLUMNAS_AUDITORIA)
          .in("tipo_evento", ["consulta_ia", "regeneracion_ia"])
          .gte("created_at", rango[0])
          .lt("created_at", rango[1])
          .order("created_at", { ascending: false })
          .limit(LIMITE_CONTROL),
        supabase
          .from("audit_log_visible")
          .select(COLUMNAS_AUDITORIA)
          .eq("tabla", "acciones_servidor")
          .eq("registro_id", "extraer-vino-foto")
          .gte("created_at", rango[0])
          .lt("created_at", rango[1])
          .order("created_at", { ascending: false })
          .limit(LIMITE_CONTROL),
        supabase
          .from("ocr_trabajos")
          .select("id, created_at, nombre_original, estado, error, factura_id, creado_por, num_paginas")
          .gte("created_at", rango[0])
          .lt("created_at", rango[1])
          .order("created_at", { ascending: false })
          .limit(LIMITE_CONTROL),
        supabase
          .from("notificaciones_dashboard")
          .select("id, created_at, tipo, titulo, mensaje")
          .like("tipo", "factura%")
          .gte("created_at", rango[0])
          .lt("created_at", rango[1])
          .order("created_at", { ascending: false })
          .limit(LIMITE_CONTROL),
      ]);
      const fallos: string[] = [];
      if (cambios.error) fallos.push("cambios y fotos");
      if (ia.error) fallos.push("conversaciones con la IA");
      if (lector.error) fallos.push("lector de etiquetas");
      if (facturas.error) fallos.push("subidas de facturas");
      if (avisos.error) fallos.push("avisos de facturas");
      const filasAuditoria = [
        ...((cambios.error ? [] : cambios.data) ?? []),
        ...((ia.error ? [] : ia.data) ?? []),
        ...((lector.error ? [] : lector.data) ?? []),
      ] as unknown as AuditLogEntry[];
      const trabajos = ((facturas.error ? [] : facturas.data) ?? []) as TrabajoFactura[];
      const listaAvisos = ((avisos.error ? [] : avisos.data) ?? []) as AvisoFactura[];
      if (fallos.length === 5) throw new Error(cambios.error?.message ?? "No se pudo cargar el control");
      return {
        eventos: [
          ...eventosDesdeAuditoria(filasAuditoria, nombres),
          ...eventosDesdeFacturas(trabajos, nombres),
          ...eventosDesdeAvisos(listaAvisos),
        ],
        truncado: [cambios.data, ia.data, lector.data, facturas.data, avisos.data].some((d) => (d?.length ?? 0) >= LIMITE_CONTROL),
        fallos,
      };
    },
  });
}
