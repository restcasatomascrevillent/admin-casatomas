// Base de conocimiento de Facturas (17/12/2026): lista, subida, edición y borrado.
// Lectura directa de las tablas (RLS: «Ver» en Facturas); escritura por RPC («Editar») y
// por la Edge Function chat-facturas (lectura de tarifas y documentos con IA).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { archivoABase64 } from "@/lib/facturas/presupuestoAdjunto";
import type { FuenteConocimiento, LineaTarifa, ResumenComparacion, TipoConocimiento } from "@/lib/facturas/conocimiento";

const CLAVE = "conocimiento-facturas";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const mensajeError = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : "Error desconocido");

export interface ResultadoFuentes {
  fuentes: FuenteConocimiento[];
  /** La base de datos aún no tiene la migración: la pestaña lo avisa en vez de fallar. */
  faltaMigracion: boolean;
}

export const useFuentesConocimiento = () =>
  useQuery({
    queryKey: [CLAVE, "lista"],
    queryFn: async (): Promise<ResultadoFuentes> => {
      const { data, error } = await db
        .from("conocimiento_fuentes")
        .select("id, tipo, titulo, proveedor, proveedor_id, fecha_documento, vigente_hasta, descuento_pct, notas, nombre_archivo, lineas_leidas, lineas_casadas, resumen:comparacion->resumen, comparado_en, activa, creado_en")
        .order("creado_en", { ascending: false })
        .limit(500);
      if (error) {
        if (["42P01", "PGRST205", "PGRST200"].includes(error.code ?? "")) return { fuentes: [], faltaMigracion: true };
        throw error;
      }
      return {
        fuentes: (data ?? []).map((f: FuenteConocimiento & { descuento_pct: unknown; resumen: unknown }) => ({
          ...f,
          descuento_pct: Number(f.descuento_pct ?? 0),
          resumen: (f.resumen && typeof f.resumen === "object" ? f.resumen : null) as ResumenComparacion | null,
        })),
        faltaMigracion: false,
      };
    },
    staleTime: 30_000,
    retry: false,
  });

/** Líneas de una tarifa (las 300 primeras que encajan con `filtro`). */
export const useLineasTarifa = (fuenteId: string | null, filtro: string) =>
  useQuery({
    queryKey: [CLAVE, "lineas", fuenteId, filtro],
    enabled: !!fuenteId,
    queryFn: async (): Promise<LineaTarifa[]> => {
      let q = db
        .from("conocimiento_tarifa_lineas")
        .select("id, producto, formato, unidad, contenido_cantidad, contenido_unidad, precio, producto_catalogo, confianza")
        .eq("fuente_id", fuenteId)
        .order("orden")
        .limit(300);
      const f = filtro.trim();
      if (f) q = q.ilike("producto", `%${f.replace(/[%_]/g, " ")}%`);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []).map((l: LineaTarifa) => ({ ...l, precio: Number(l.precio) }));
    },
    staleTime: 60_000,
  });

/** Texto de un documento o nota. */
export const useTextoDocumento = (fuenteId: string | null) =>
  useQuery({
    queryKey: [CLAVE, "texto", fuenteId],
    enabled: !!fuenteId,
    queryFn: async (): Promise<string> => {
      const { data, error } = await db.from("conocimiento_fragmentos").select("texto").eq("fuente_id", fuenteId).order("orden").limit(400);
      if (error) throw error;
      return (data ?? []).map((f: { texto: string }) => f.texto).join("\n\n");
    },
    staleTime: 60_000,
  });

export interface DatosSubida {
  accion: TipoConocimiento;
  archivo?: File | null;
  texto?: string;
  titulo?: string;
  proveedor?: string;
  fecha?: string;
  vigente_hasta?: string;
  descuento_pct?: number | null;
  notas?: string;
}

/** Sube una tarifa, un documento o una nota (la lee chat-facturas con IA). Devuelve el mensaje para el usuario. */
export const useSubirConocimiento = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (d: DatosSubida): Promise<string> => {
      const archivo = d.archivo ? { nombre: d.archivo.name, mime: d.archivo.type, base64: await archivoABase64(d.archivo) } : null;
      const { data, error } = await supabase.functions.invoke("chat-facturas", {
        body: {
          conocimiento: {
            accion: d.accion,
            archivo,
            texto: d.texto || null,
            titulo: d.titulo?.trim() || null,
            proveedor: d.proveedor?.trim() || null,
            fecha: d.fecha || null,
            vigente_hasta: d.vigente_hasta || null,
            descuento_pct: d.descuento_pct ?? 0,
            notas: d.notas?.trim() || null,
          },
        },
      });
      if (error) throw new Error(error.message);
      if (!data?.success) throw new Error(data?.respuesta || "No se ha podido guardar.");
      return String(data.respuesta ?? "Guardado.");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [CLAVE] }),
  });
};

function useMutacion<A>(fn: (a: A) => Promise<unknown>, ok: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [CLAVE] });
      if (ok) toast.success(ok);
    },
    onError: (e) => toast.error("No se ha guardado", { description: mensajeError(e) }),
  });
}

export const useActualizarConocimiento = () =>
  useMutacion(async ({ id, cambios }: { id: string; cambios: Record<string, unknown> }) => {
    const { error } = await db.rpc("conocimiento_actualizar", { p_id: id, p_cambios: cambios });
    if (error) throw error;
  }, "Guardado");

export const useBorrarConocimiento = () =>
  useMutacion(async (id: string) => {
    const { error } = await db.rpc("conocimiento_borrar", { p_id: id });
    if (error) throw error;
  }, "Borrado");

export const useRecompararTarifa = () =>
  useMutacion(async (id: string) => {
    const { error } = await db.rpc("conocimiento_recomparar", { p_id: id });
    if (error) throw error;
  }, "Comparación actualizada con lo último comprado");
