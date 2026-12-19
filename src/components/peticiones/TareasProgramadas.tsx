import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, CalendarClock, CheckCircle2, CircleDashed, PauseCircle, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EstadoErrorCarga } from "@/components/EstadoErrorCarga";
import {
  TAREAS,
  esSinMigracionTareas,
  leerEstadoTareas,
  resumirTarea,
  type Semaforo,
} from "@/lib/tareasProgramadas";
import { cn } from "@/lib/utils";

const ESTILO: Record<Semaforo, { clase: string; icono: typeof CheckCircle2 }> = {
  ok: { clase: "border-emerald-300 bg-emerald-50 text-emerald-900", icono: CheckCircle2 },
  aviso: { clase: "border-amber-300 bg-amber-50 text-amber-950", icono: AlertTriangle },
  error: { clase: "border-red-300 bg-red-50 text-red-900", icono: XCircle },
  pausa: { clase: "border-slate-300 bg-slate-100 text-slate-800", icono: PauseCircle },
  inactiva: { clase: "border-slate-200 bg-slate-50 text-slate-600", icono: CircleDashed },
};

/**
 * Super Admin › Tickets › Tareas programadas (19/12/2026, petición del dueño): las tareas automáticas del panel
 * (revisión retrospectiva de la IA, subida de logs y auditoría a Drive, revisión diaria de logs y el control de
 * fotos de la carta y vinos, que todavía no hace nada) con su estado real y su último resultado. Solo lectura.
 */
export function TareasProgramadas() {
  const estado = useQuery({ queryKey: ["tareas-programadas"], queryFn: leerEstadoTareas, refetchInterval: 60_000 });
  const sinMigracion = !!estado.error && esSinMigracionTareas(estado.error);

  return (
    <section className="flex flex-col gap-3" data-testid="tareas-programadas">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Tareas que el panel hace solo, a su hora. Se actualiza cada minuto.</p>
        <Button variant="outline" size="sm" className="h-10 gap-2" onClick={() => void estado.refetch()} disabled={estado.isFetching}>
          <RefreshCw className={estado.isFetching ? "h-4 w-4 animate-spin" : "h-4 w-4"} aria-hidden="true" /> Actualizar
        </Button>
      </div>

      {sinMigracion ? (
        <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          Falta aplicar en Supabase la migración de las tareas programadas (20270105100000). Mientras tanto no se puede leer su estado.
        </p>
      ) : estado.error ? (
        <EstadoErrorCarga titulo="las tareas programadas" error={estado.error} onReintentar={() => void estado.refetch()} />
      ) : null}

      <ul className="grid gap-3 md:grid-cols-2">
        {TAREAS.map((t) => {
          const r = estado.isLoading
            ? { semaforo: "inactiva" as const, etiqueta: "Cargando…", detalle: "" }
            : resumirTarea(t, estado.data);
          const { clase, icono: Icono } = ESTILO[r.semaforo];
          return (
            <li key={t.clave} className="flex flex-col gap-2 rounded-lg border bg-card p-4" data-testid={`tarea-${t.clave}`}>
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-semibold leading-tight">{t.nombre}</h3>
                <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium", clase)}>
                  <Icono className="h-3.5 w-3.5" aria-hidden="true" /> {r.etiqueta}
                </span>
              </div>
              <p className="text-sm text-muted-foreground">{t.queHace}</p>
              <p className="flex items-center gap-1.5 text-sm">
                <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> {t.cuando}
              </p>
              {r.detalle && <p className="text-sm">{r.detalle}</p>}
              {t.enlace && (
                <Link to={t.enlace.ruta} className="mt-auto inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-primary hover:underline sm:min-h-0">
                  {t.enlace.texto} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
