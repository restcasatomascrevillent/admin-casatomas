import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { leerErrorFuncion } from "@/lib/facturas/documentoLargo";
import type { DecisionRevision, DiaRevisado, RevisionChatIa } from "@/lib/facturas/revisionIa";

/**
 * Revisión diaria del chat IA (Facturas › Análisis › botón «IA … bien»).
 * Lee chat_ia_revisiones y chat_ia_revision_dias de los últimos DIAS_REVISION
 * días; deja confirmar o descartar un fallo y lanzar la revisión de un día a
 * mano (función revisar-chat-ia). Tablas sin tipos generados (20270102100000).
 */

export const DIAS_REVISION = 14;
export const CLAVE_REVISION_IA = ["revision-chat-ia"] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const desdeDia = (dias: number) => {
  const d = new Date();
  d.setDate(d.getDate() - dias);
  return d.toISOString().slice(0, 10);
};

export interface DatosRevision {
  revisiones: RevisionChatIa[];
  dias: DiaRevisado[];
  /** false = la migración aún no está aplicada (tabla que no existe). */
  disponible: boolean;
}

const COLUMNAS =
  "id, mensaje_id, conversacion_id, dia, preguntado_en, pregunta, respuesta, veredicto, tipo_fallo, motivo, respuesta_correcta, confianza, senales, decision";

export function useRevisionChatIa(activo = true) {
  return useQuery({
    queryKey: CLAVE_REVISION_IA,
    enabled: activo,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<DatosRevision> => {
      const desde = desdeDia(DIAS_REVISION);
      const [r, d] = await Promise.all([
        db.from("chat_ia_revisiones").select(COLUMNAS).gte("dia", desde).order("dia", { ascending: false }).limit(1000),
        db.from("chat_ia_revision_dias").select("dia, total, revisadas, ultimo_intento, terminado_en, error").gte("dia", desde),
      ]);
      const falta = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message ?? ""));
      if (falta(r.error) || falta(d.error)) return { revisiones: [], dias: [], disponible: false };
      if (r.error) throw new Error(r.error.message);
      if (d.error) throw new Error(d.error.message);
      return { revisiones: (r.data ?? []) as RevisionChatIa[], dias: (d.data ?? []) as DiaRevisado[], disponible: true };
    },
  });
}

export function useDecidirRevision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, decision }: { id: number; decision: DecisionRevision }) => {
      const { error } = await db.from("chat_ia_revisiones").update({ decision }).eq("id", id);
      if (error) throw new Error(error.message);
    },
    onMutate: async ({ id, decision }) => {
      await qc.cancelQueries({ queryKey: CLAVE_REVISION_IA });
      const previo = qc.getQueryData<DatosRevision>(CLAVE_REVISION_IA);
      if (previo) {
        qc.setQueryData<DatosRevision>(CLAVE_REVISION_IA, {
          ...previo,
          revisiones: previo.revisiones.map((r) => (r.id === id ? { ...r, decision } : r)),
        });
      }
      return { previo };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previo) qc.setQueryData(CLAVE_REVISION_IA, ctx.previo);
    },
  });
}

export interface ResultadoRevisar {
  ok: boolean;
  dia: string;
  total: number;
  revisadas: number;
  pendientes: number;
  terminado: boolean;
  error?: string;
}

/** «Revisar ahora»: revisa lo que haya sin revisar de ese día (por defecto, hoy hasta ahora). */
export function useRevisarAhora() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (dia: string): Promise<ResultadoRevisar> => {
      const { data, error } = await supabase.functions.invoke<ResultadoRevisar>("revisar-chat-ia", { body: { accion: "revisar", dia } });
      if (error) throw new Error(await leerErrorFuncion(error, "No se pudo lanzar la revisión"));
      if (!data) throw new Error("No se pudo lanzar la revisión");
      return data;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: CLAVE_REVISION_IA }),
  });
}
