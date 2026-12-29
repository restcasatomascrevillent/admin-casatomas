import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Link } from "react-router-dom";
import { useState } from "react";
import { AlertTriangle, ArrowRight, CalendarClock, CheckCircle2, ChevronDown, CircleDashed, PauseCircle, Play, RefreshCw, Undo2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EstadoErrorCarga } from "@/components/EstadoErrorCarga";
import {
  ETIQUETA_CASO,
  TAREAS,
  deshacerRevision,
  esSinMigracionTareas,
  leerEstadoTareas,
  leerFacturasAhora,
  leerResultadosRevision,
  motivosCaso,
  resumirTarea,
  revisarAvisosAhora,
  type CasoRevision,
  type EstadoCasoRevision,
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

const ESTILO_CASO: Record<EstadoCasoRevision, string> = {
  pendiente: "border-slate-200 bg-slate-50 text-slate-700",
  correcto: "border-emerald-300 bg-emerald-50 text-emerald-900",
  corregido: "border-sky-300 bg-sky-50 text-sky-900",
  borrado: "border-red-300 bg-red-50 text-red-900",
  para_dueno: "border-amber-300 bg-amber-50 text-amber-950",
  fallo: "border-red-300 bg-red-50 text-red-900",
};

const tituloCaso = (c: CasoRevision) =>
  [c.documento.tipo === "albaran" ? "Albarán" : "Factura", c.documento.proveedor || "sin proveedor", c.documento.numero ? `nº ${c.documento.numero}` : null]
    .filter(Boolean)
    .join(" · ");

/**
 * Lo que hizo la última revisión de avisos, documento a documento (29/12/2026): qué estaba mal, qué se ha cambiado o
 * borrado y lo que se queda para el dueño. Cada cambio guarda copia: «Deshacer» deja el documento como estaba.
 */
function ResultadosRevisionAvisos() {
  const queryClient = useQueryClient();
  const resultados = useQuery({ queryKey: ["avisos-revision-resultados"], queryFn: leerResultadosRevision });
  const deshacer = useMutation({
    mutationFn: deshacerRevision,
    onSuccess: () => {
      toast.success("Deshecho", { description: "El documento vuelve a estar como antes de la revisión." });
      void queryClient.invalidateQueries({ queryKey: ["avisos-revision-resultados"] });
    },
    onError: (e) => toast.error("No se ha podido deshacer", { description: e instanceof Error ? e.message : undefined }),
  });
  if (resultados.isLoading) return <p className="text-sm text-muted-foreground">Cargando…</p>;
  if (resultados.error) return <p role="alert" className="text-sm text-red-700">No se ha podido leer lo que hizo la revisión.</p>;
  const casos = resultados.data?.casos ?? [];
  if (casos.length === 0) return <p className="text-sm text-muted-foreground">La última revisión no tocó ningún documento.</p>;
  return (
    <ul className="flex flex-col gap-2" data-testid="revision-avisos-casos">
      {casos.map((c) => (
        <li key={c.id} className="flex flex-col gap-1 rounded-md border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {c.estado === "borrado" && !c.deshecho_en ? (
              <span className="font-medium">{tituloCaso(c)}</span>
            ) : (
              <Link to={`/facturas?tab=compras&modo=documentos&doc=${c.factura_id}`} className="font-medium text-primary hover:underline">
                {tituloCaso(c)}
              </Link>
            )}
            <span className={cn("inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium", ESTILO_CASO[c.estado])}>
              {c.deshecho_en ? "Deshecho" : ETIQUETA_CASO[c.estado]}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">Se revisó por: {motivosCaso(c.motivos)}.</p>
          {c.explicacion && <p>{c.explicacion}</p>}
          {c.se_puede_deshacer && (
            <Button
              variant="outline"
              size="sm"
              className="h-10 gap-2 self-start"
              onClick={() => deshacer.mutate(c.id)}
              disabled={deshacer.isPending}
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" /> {c.estado === "borrado" ? "Recuperar el documento" : "Deshacer"}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Super Admin › Tickets › Tareas programadas (19/12/2026, petición del dueño): las tareas automáticas del panel
 * (revisión retrospectiva de la IA, subida de logs y auditoría a Drive, revisión diaria de logs y el control de
 * fotos de la carta y vinos, que todavía no hace nada) con su estado real y su último resultado. Solo lectura.
 */
export function TareasProgramadas() {
  const estado = useQuery({ queryKey: ["tareas-programadas"], queryFn: leerEstadoTareas, refetchInterval: 60_000 });
  const sinMigracion = !!estado.error && esSinMigracionTareas(estado.error);
  const queryClient = useQueryClient();
  // Lectura de facturas: lanzar ya lo que espera a las 3:00 (p. ej. una factura que corre prisa).
  const esperando = estado.data?.lectura_facturas?.esperando ?? 0;
  const leerAhora = useMutation({
    mutationFn: leerFacturasAhora,
    onSuccess: (n) => {
      toast.success(n === 1 ? "Leyendo 1 documento" : `Leyendo ${n} documentos`, { description: "Van de uno en uno; puedes seguir trabajando." });
      void queryClient.invalidateQueries({ queryKey: ["tareas-programadas"] });
    },
    onError: (e) => toast.error("No se ha podido lanzar la lectura", { description: e instanceof Error ? e.message : undefined }),
  });

  // Revisión de avisos: lanzarla ya y ver, documento a documento, lo que hizo la última.
  const [verRevision, setVerRevision] = useState(false);
  const tandaAvisos = estado.data?.revision_avisos?.tanda ?? null;
  const revisarAhora = useMutation({
    mutationFn: revisarAvisosAhora,
    onSuccess: (n) => {
      if (n === 0) toast.success("No hay nada que revisar ahora mismo");
      else toast.success(n === 1 ? "Revisando 1 documento" : `Revisando ${n} documentos`, { description: "Tarda uno o dos minutos por documento; puedes seguir trabajando." });
      void queryClient.invalidateQueries({ queryKey: ["tareas-programadas"] });
      void queryClient.invalidateQueries({ queryKey: ["avisos-revision-resultados"] });
    },
    onError: (e) => toast.error("No se ha podido lanzar la revisión", { description: e instanceof Error ? e.message : undefined }),
  });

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
              {t.clave === "lectura-facturas" && esperando > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-10 gap-2 self-start"
                  onClick={() => leerAhora.mutate()}
                  disabled={leerAhora.isPending}
                >
                  <Play className="h-4 w-4" aria-hidden="true" /> Leer ahora sin esperar a las 3:00
                </Button>
              )}
              {t.clave === "revision-avisos" && estado.data?.revision_avisos && (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" className="h-10 gap-2" onClick={() => revisarAhora.mutate()} disabled={revisarAhora.isPending}>
                      <Play className="h-4 w-4" aria-hidden="true" /> Revisar ahora
                    </Button>
                    {tandaAvisos && tandaAvisos.total > 0 && (
                      <Button variant="ghost" size="sm" className="h-10 gap-2" onClick={() => setVerRevision((v) => !v)} aria-expanded={verRevision}>
                        <ChevronDown className={cn("h-4 w-4 transition-transform", verRevision && "rotate-180")} aria-hidden="true" />
                        {verRevision ? "Ocultar lo que hizo" : "Ver lo que hizo"}
                      </Button>
                    )}
                  </div>
                  {verRevision && <ResultadosRevisionAvisos />}
                </>
              )}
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
