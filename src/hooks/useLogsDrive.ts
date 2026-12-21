import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { leerErrorFuncion } from "@/lib/facturas/documentoLargo";
import type { AuditLogEntry } from "@/hooks/useAuditLog";

/**
 * Logs semanales guardados en Google Drive › LOGS › año › mes › semana
 * (función logs-drive). Los usa Super Admin › Auditoría › «Logs en Drive».
 */

export interface FicheroLog {
  id: string;
  nombre: string;
  bytes: number | null;
  url: string;
  /** Registros que tiene el fichero (lo dice su descripción en Drive). */
  lineas?: number | null;
  /** Cuándo se guardó por última vez (ISO). */
  guardado?: string | null;
}
export interface SemanaLogs {
  nombre: string;
  id: string;
  url: string;
  ficheros: FicheroLog[];
}
export interface MesLogs {
  nombre: string;
  id: string;
  semanas: SemanaLogs[];
}
export interface AnioLogs {
  nombre: string;
  id: string;
  meses: MesLogs[];
}
export interface ArbolLogs {
  carpeta_url: string | null;
  anios: AnioLogs[];
}
export interface PaginaLog {
  nombre: string;
  url: string;
  total_lineas: number;
  coincidencias: number;
  pagina: number;
  paginas: number;
  lineas: { n: number; texto: string }[];
}

export interface AuditoriaDiaDrive {
  dia: string;
  total: number;
  truncado: boolean;
  entradas: AuditLogEntry[];
}

/** Los cuatro ficheros de cada semana, en el orden en que se guardan. */
export const FUENTES_LOGS = [
  { fuente: "tareas", nombre: "tareas-programadas.log" },
  { fuente: "auditoria", nombre: "auditoria.log" },
  { fuente: "web", nombre: "web.log" },
  { fuente: "admin", nombre: "admin.log" },
] as const;

async function llamar<T>(
  body: Record<string, unknown>,
  porDefecto: string,
): Promise<T> {
  const { data, error } = await supabase.functions.invoke<
    T & { ok?: boolean; error?: string }
  >("logs-drive", { body });
  if (error) throw new Error(await leerErrorFuncion(error, porDefecto));
  if (!data || data.ok === false) throw new Error(data?.error ?? porDefecto);
  return data;
}

export const CLAVE_ARBOL_LOGS = ["logs-drive", "arbol"] as const;

export function useArbolLogsDrive(activo = true) {
  return useQuery({
    queryKey: CLAVE_ARBOL_LOGS,
    queryFn: () =>
      llamar<ArbolLogs>(
        { accion: "listar" },
        "No se pudo leer la carpeta LOGS de Drive",
      ),
    enabled: activo,
    staleTime: 60_000,
  });
}

export function usePaginaLog(
  id: string | null,
  pagina: number,
  buscar: string,
  /** «AAAA-MM-DD»: solo las líneas de ese día (hora de Madrid). */
  dia: string | null = null,
) {
  return useQuery({
    queryKey: ["logs-drive", "leer", id, pagina, buscar, dia],
    queryFn: () =>
      llamar<PaginaLog>(
        {
          accion: "leer",
          id,
          pagina,
          buscar: buscar || undefined,
          dia: dia || undefined,
        },
        "No se pudo abrir el log",
      ),
    enabled: !!id,
    placeholderData: (previo) => previo,
    staleTime: 5 * 60_000,
  });
}

/** La auditoría de un día leída de auditoria.log (la copia de Drive). */
export function useAuditoriaDiaDrive(id: string | null, dia: string | null) {
  return useQuery({
    queryKey: ["logs-drive", "dia", id, dia],
    queryFn: () =>
      llamar<AuditoriaDiaDrive>(
        { accion: "dia", id, dia },
        "No se pudo leer la auditoría de ese día",
      ),
    enabled: !!id && !!dia,
    staleTime: 5 * 60_000,
  });
}

/**
 * Los lunes de las últimas `n` semanas ya terminadas (la más reciente primero),
 * en hora de Madrid, como «AAAA-MM-DD». La base de datos guarda unos 35 días.
 */
export function semanasRecientes(n = 4, ahora = new Date()): string[] {
  const hoy = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(ahora);
  const d = new Date(`${hoy}T12:00:00Z`);
  const desdeLunes = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - desdeLunes - 7);
  const salida: string[] = [];
  for (let i = 0; i < n; i++) {
    salida.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 7);
  }
  return salida;
}

/** Guarda en Drive los cuatro logs de una semana (uno tras otro: cada uno es una llamada). */
export function useGuardarSemanaLogs() {
  const qc = useQueryClient();
  const [progreso, setProgreso] = useState<{
    semana: string;
    hechos: number;
    actual: string;
  } | null>(null);
  const guardar = useCallback(
    async (semana: string) => {
      try {
        let hechos = 0;
        for (const f of FUENTES_LOGS) {
          setProgreso({ semana, hechos, actual: f.nombre });
          await llamar(
            { accion: "exportar", semana, fuente: f.fuente },
            `No se pudo guardar ${f.nombre}`,
          );
          hechos++;
        }
      } finally {
        setProgreso(null);
        await qc.invalidateQueries({ queryKey: ["logs-drive"] });
      }
    },
    [qc],
  );
  return { guardar, progreso };
}
