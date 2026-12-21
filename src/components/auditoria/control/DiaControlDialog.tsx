import { useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, XCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { CATEGORIAS_CONTROL, ETIQUETA_CATEGORIA, type CategoriaControl, type DiaControl, type EventoControl } from "@/lib/control/calendario";
import { ESTILO_CATEGORIA } from "./estiloControl";
import { DetalleEventoControl } from "./DetalleEventoControl";

const FECHA = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const HORA = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" });

/** Lo que se abre solo: las fotos se entienden de un vistazo y un fallo hay que verlo. */
const abiertoPorDefecto = (e: EventoControl) => e.datos.tipo === "lector" || e.datos.tipo === "foto" || e.estado === "error";

function FilaEvento({ evento }: { evento: EventoControl }) {
  const [abierto, setAbierto] = useState(abiertoPorDefecto(evento));
  return (
    <li className="rounded-lg border bg-card">
      <button
        type="button"
        onClick={() => setAbierto((a) => !a)}
        aria-expanded={abierto}
        className="flex w-full items-start gap-2 p-2.5 text-left hover:bg-muted/40 pointer-coarse:min-h-11 sm:items-center sm:gap-3"
      >
        <span className="w-11 shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground sm:pt-0">{HORA.format(new Date(evento.fecha))}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium [overflow-wrap:anywhere]">{evento.titulo}</span>
          <span className="block text-xs text-muted-foreground">{evento.usuario}</span>
        </span>
        {evento.estado === "error" && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Fallo
          </span>
        )}
        {evento.estado === "aviso" && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> Aviso
          </span>
        )}
        <ChevronDown className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform sm:mt-0", abierto && "rotate-180")} aria-hidden="true" />
      </button>
      {abierto && (
        <div className="border-t p-3">
          <DetalleEventoControl evento={evento} />
        </div>
      )}
    </li>
  );
}

/**
 * Ventana grande de un día del control: arriba, cuántas cosas hubo de cada tipo
 * (se pueden pulsar para ver solo esas); debajo, cada acción con su hora, quién
 * la hizo y el detalle.
 */
export function DiaControlDialog({ dia, onOpenChange }: { dia: DiaControl | null; onOpenChange: (abierto: boolean) => void }) {
  const [filtro, setFiltro] = useState<CategoriaControl | null>(null);
  const grupos = useMemo(() => {
    if (!dia) return [];
    // Las tareas programadas son muchas cada día: primero las que fallaron, luego las que tuvieron algún fallo.
    const peso = { error: 0, aviso: 1, ok: 2 } as const;
    return CATEGORIAS_CONTROL.map((c) => {
      const eventos = dia.eventos.filter((e) => e.categoria === c);
      return { categoria: c, eventos: c === "tareas" ? [...eventos].sort((a, b) => peso[a.estado] - peso[b.estado]) : eventos };
    }).filter(
      (g) => g.eventos.length > 0 && (!filtro || g.categoria === filtro),
    );
  }, [dia, filtro]);

  return (
    <Dialog
      open={!!dia}
      onOpenChange={(abierto) => {
        if (!abierto) setFiltro(null);
        onOpenChange(abierto);
      }}
    >
      <DialogContent className="max-w-5xl gap-3 p-4 sm:p-6 lg:h-[88dvh]">
        {dia && (
          <>
            <DialogHeader className="space-y-1 pr-8 text-left">
              <DialogTitle className="first-letter:uppercase">{FECHA.format(dia.fecha)}</DialogTitle>
              <DialogDescription>
                {dia.eventos.length === 0
                  ? "Este día no hubo nada de lo que se controla."
                  : `${dia.eventos.length} ${dia.eventos.length === 1 ? "acción" : "acciones"}. Pulsa una para ver el detalle.`}
              </DialogDescription>
            </DialogHeader>
            {dia.eventos.length > 0 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ver solo un tipo">
                <button
                  type="button"
                  onClick={() => setFiltro(null)}
                  aria-pressed={filtro === null}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs font-medium pointer-coarse:min-h-9",
                    filtro === null ? "border-foreground bg-foreground text-background" : "hover:bg-muted",
                  )}
                >
                  Todo
                </button>
                {CATEGORIAS_CONTROL.filter((c) => dia.porCategoria[c]).map((c) => {
                  const { icono: Icono, chip } = ESTILO_CATEGORIA[c];
                  const n = dia.porCategoria[c];
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setFiltro((f) => (f === c ? null : c))}
                      aria-pressed={filtro === c}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ring-offset-background pointer-coarse:min-h-9",
                        chip,
                        filtro === c && "ring-2 ring-foreground ring-offset-1",
                      )}
                    >
                      <Icono className="h-3.5 w-3.5" aria-hidden="true" />
                      {ETIQUETA_CATEGORIA[c]} · {n?.total}
                      {n?.errores ? <span className="font-bold text-destructive"> · {n.errores} con fallo</span> : null}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="-mx-1 min-h-0 flex-1 space-y-5 overflow-y-auto px-1">
              {grupos.map(({ categoria, eventos }) => {
                const { icono: Icono } = ESTILO_CATEGORIA[categoria];
                return (
                  <section key={categoria} aria-label={ETIQUETA_CATEGORIA[categoria]}>
                    <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                      <Icono className="h-4 w-4" aria-hidden="true" />
                      {ETIQUETA_CATEGORIA[categoria]}
                      <span className="font-normal text-muted-foreground">· {eventos.length}</span>
                    </h3>
                    <ul className="space-y-2">
                      {eventos.map((e) => (
                        <FilaEvento key={e.id} evento={e} />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
