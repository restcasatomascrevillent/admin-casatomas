import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useControlAuditoria } from "@/hooks/useControlAuditoria";
import { CATEGORIAS_CONTROL, ETIQUETA_CATEGORIA, diasDelMes, type DiaControl } from "@/lib/control/calendario";
import { ESTILO_CATEGORIA } from "./estiloControl";
import { DiaControlDialog } from "./DiaControlDialog";

const MES = new Intl.DateTimeFormat("es-ES", { month: "long", year: "numeric" });
const SEMANA = ["L", "M", "X", "J", "V", "S", "D"];
const SEMANA_LARGA = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const FECHA_DIA = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long" });

function CeldaDia({ dia, onAbrir }: { dia: DiaControl; onAbrir: () => void }) {
  const categorias = CATEGORIAS_CONTROL.filter((c) => dia.porCategoria[c]);
  const errores = categorias.reduce((n, c) => n + (dia.porCategoria[c]?.errores ?? 0), 0);
  const total = dia.eventos.length;
  const etiqueta = `${FECHA_DIA.format(dia.fecha)}: ${
    total === 0
      ? "sin acciones"
      : categorias.map((c) => `${ETIQUETA_CATEGORIA[c]} ${dia.porCategoria[c]?.total}`).join(", ") + (errores ? `, ${errores} con fallo` : "")
  }`;
  return (
    <button
      type="button"
      onClick={onAbrir}
      disabled={!dia.delMes}
      aria-label={etiqueta}
      className={cn(
        "relative flex min-h-16 min-w-0 flex-col items-stretch gap-1 rounded-md border p-1 text-left transition-colors sm:min-h-24 sm:p-1.5",
        dia.delMes ? "bg-card hover:border-foreground/40 hover:bg-muted/40" : "border-transparent bg-transparent opacity-40",
        dia.esHoy && "border-primary ring-1 ring-primary",
        errores > 0 && dia.delMes && "border-destructive/60",
      )}
    >
      <span className="flex items-center justify-between">
        <span className={cn("text-xs font-semibold tabular-nums sm:text-sm", dia.esHoy && "text-primary")}>{dia.fecha.getDate()}</span>
        {errores > 0 && <span className="h-2 w-2 rounded-full bg-destructive" aria-hidden="true" />}
      </span>
      {dia.delMes && total > 0 && (
        <>
          {/* Móvil: puntos de color; escritorio: icono y número por tipo. */}
          <span className="flex flex-wrap gap-0.5 sm:hidden" aria-hidden="true">
            {categorias.map((c) => (
              <span key={c} className={cn("h-1.5 w-1.5 rounded-full", ESTILO_CATEGORIA[c].punto)} />
            ))}
          </span>
          <span className="hidden flex-wrap gap-0.5 sm:flex" aria-hidden="true">
            {categorias.map((c) => {
              const { icono: Icono, chip } = ESTILO_CATEGORIA[c];
              const n = dia.porCategoria[c];
              return (
                <span
                  key={c}
                  className={cn(
                    "inline-flex items-center gap-0.5 rounded px-1 py-px text-[10px] font-medium leading-4 tabular-nums",
                    chip,
                    n?.errores && "ring-1 ring-destructive",
                  )}
                >
                  <Icono className="h-3 w-3" />
                  {n?.total}
                </span>
              );
            })}
          </span>
        </>
      )}
    </button>
  );
}

/**
 * Auditoría → Control (Pablo, 19/12/2026): calendario del mes con, en cada día
 * y en pequeño, lo que se ha hecho de cada tipo (facturas, lector de vinos,
 * fotos de platos, novedades, menú del día, tapas, IA y cambios de carta). Al
 * pulsar un día se abre una ventana grande con todo lo de ese día.
 */
export function CalendarioControl() {
  const [mes, setMes] = useState(() => {
    const h = new Date();
    return new Date(h.getFullYear(), h.getMonth(), 1);
  });
  const [abierto, setAbierto] = useState<string | null>(null);
  const q = useControlAuditoria(mes);
  const dias = useMemo(() => diasDelMes(mes, q.data?.eventos ?? []), [mes, q.data]);
  const diaAbierto = dias.find((d) => d.clave === abierto) ?? null;
  const hoy = new Date();
  const esMesActual = mes.getFullYear() === hoy.getFullYear() && mes.getMonth() === hoy.getMonth();
  const mover = (n: number) => setMes((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" className="h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11" onClick={() => mover(-1)} aria-label="Mes anterior">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <h2 className="min-w-36 text-center text-base font-semibold first-letter:uppercase">{MES.format(mes)}</h2>
        <Button
          variant="outline"
          size="icon"
          className="h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11"
          onClick={() => mover(1)}
          disabled={esMesActual}
          aria-label="Mes siguiente"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
        {!esMesActual && (
          <Button variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={() => setMes(new Date(hoy.getFullYear(), hoy.getMonth(), 1))}>
            Hoy
          </Button>
        )}
        {q.isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Cargando" />}
      </div>

      <ul className="flex flex-wrap gap-1.5" aria-label="Leyenda">
        {CATEGORIAS_CONTROL.map((c) => {
          const { icono: Icono, chip } = ESTILO_CATEGORIA[c];
          return (
            <li key={c} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", chip)}>
              <Icono className="h-3.5 w-3.5" aria-hidden="true" />
              {ETIQUETA_CATEGORIA[c]}
            </li>
          );
        })}
        <li className="inline-flex items-center gap-1 px-1 text-xs text-muted-foreground">
          <span className="h-2 w-2 rounded-full bg-destructive" aria-hidden="true" /> con algún fallo
        </li>
      </ul>

      {q.error ? (
        <p className="rounded-md bg-destructive/10 px-3 py-3 text-sm text-destructive">
          No se pudo cargar el control: {q.error instanceof Error ? q.error.message : String(q.error)}
        </p>
      ) : (
        <>
          {q.data?.fallos.length ? (
            <p role="status" className="rounded-md border border-amber-400 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
              No se han podido cargar: {q.data.fallos.join(", ")}. El resto sí sale.
            </p>
          ) : null}
          {q.data?.truncado && (
            <p role="status" className="rounded-md border border-amber-400 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
              Este mes tiene muchísimos registros y puede faltar alguno de los más antiguos.
            </p>
          )}
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {SEMANA.map((s, i) => (
              <div key={s} className="pb-0.5 text-center text-xs font-medium text-muted-foreground">
                <abbr title={SEMANA_LARGA[i]} className="no-underline">
                  {s}
                </abbr>
              </div>
            ))}
            {q.isLoading
              ? Array.from({ length: 35 }, (_, i) => <div key={i} className="min-h-16 animate-pulse rounded-md bg-muted/60 sm:min-h-24" />)
              : dias.map((d) => <CeldaDia key={d.clave} dia={d} onAbrir={() => setAbierto(d.clave)} />)}
          </div>
        </>
      )}

      <DiaControlDialog dia={diaAbierto} onOpenChange={(a) => !a && setAbierto(null)} />
    </div>
  );
}
