import { useMemo } from "react";
import { CalendarSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBuscarReservas, type ReservaEncontrada } from "@/hooks/useBusquedaReservas";
import { etiquetaDiaReservasCorta } from "@/lib/reservas/vistaHoy";
import { ESTADO_CANCELADA } from "@/lib/reservas/estadosReserva";
import { cn } from "@/lib/utils";

// ============================================================================
// LA LUPA DE RESERVAS TAMBIÉN MIRA OTROS DÍAS (17/12/2026, petición del dueño: «que desde la lupa de búsqueda
// de reservas, sección Hoy, si buscas una reserva de otro día te redirija a ese día que encuentra la reserva»).
// ----------------------------------------------------------------------------
// El buscador de Reservas filtra la lista y el plano del día que se ve. Con 2 letras o más se busca además en
// todas las fechas (`useBuscarReservas`, la misma consulta que la pestaña «Lista») y, debajo del buscador, salen
// las reservas encontradas en OTROS días: tocar una lleva a ese día y a su turno, con la búsqueda puesta, así
// que la lista enseña justo esa reserva. Si en el día que se ve no hay ninguna, «Intro» en el buscador salta a
// la primera.
//
// Orden: primero las que vienen (de la más cercana a la más lejana) y después las pasadas (de la más reciente
// a la más antigua). Las anuladas, al final de su grupo y marcadas.
// ============================================================================

/** Cuántas se enseñan como mucho; el resto está en la pestaña «Lista». */
export const MAX_OTROS_DIAS = 6;

/**
 * Las encontradas que NO son del día que se ve, en el orden en que se ofrecen: primero las que vienen
 * (desde hoy, de la más cercana a la más lejana), después las pasadas (de la más reciente a la más antigua).
 * Dentro de cada grupo, las anuladas al final.
 */
export function ordenarOtrosDias(
  encontradas: readonly ReservaEncontrada[],
  { fechaVista, hoy }: { fechaVista: string; hoy: string },
): ReservaEncontrada[] {
  const otras = encontradas.filter((r) => r.fecha !== fechaVista);
  const clave = (r: ReservaEncontrada) => `${r.fecha} ${r.hora}`;
  const anulada = (r: ReservaEncontrada) => (r.estado === ESTADO_CANCELADA ? 1 : 0);
  const vienen = otras
    .filter((r) => r.fecha >= hoy)
    .sort((a, b) => anulada(a) - anulada(b) || clave(a).localeCompare(clave(b)));
  const pasadas = otras
    .filter((r) => r.fecha < hoy)
    .sort((a, b) => anulada(a) - anulada(b) || clave(b).localeCompare(clave(a)));
  return [...vienen, ...pasadas];
}

/** Las reservas que casan con la búsqueda en otros días, ya ordenadas (vacío con menos de 2 letras o si falla). */
export function useOtrosDiasBusqueda(busqueda: string, { fechaVista, hoy }: { fechaVista: string; hoy: string }) {
  const { data, isError, escribiendo, termino } = useBuscarReservas(busqueda);
  const otras = useMemo(
    () => (termino && !isError && data ? ordenarOtrosDias(data, { fechaVista, hoy }) : []),
    [data, isError, termino, fechaVista, hoy],
  );
  return { otras, escribiendo };
}

export function BuscarEnOtrosDias({
  otras,
  hoy,
  hayEnElDia,
  onIr,
  className,
}: {
  /** Las de otros días, ya ordenadas (`useOtrosDiasBusqueda`). */
  otras: ReservaEncontrada[];
  /** El día de verdad (para «Mañana», «Ayer»…). */
  hoy: string;
  /** ¿Sale alguna en el día que se ve? Cambia el título: «No hay ninguna este día…» o «También en…». */
  hayEnElDia: boolean;
  /** Lleva al día (y al turno) de la reserva. */
  onIr: (reserva: ReservaEncontrada) => void;
  className?: string;
}) {
  if (otras.length === 0) return null;
  const vistas = otras.slice(0, MAX_OTROS_DIAS);
  const resto = otras.length - vistas.length;
  return (
    <div
      className={cn("flex shrink-0 flex-col gap-1.5 rounded-md border border-dashed bg-muted/40 px-2 py-1.5", className)}
      data-testid="buscar-otros-dias"
      role="region"
      aria-label="Reservas encontradas en otros días"
    >
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <CalendarSearch className="h-4 w-4 shrink-0" aria-hidden="true" />
        {hayEnElDia ? "También en otros días:" : "Este día no hay ninguna. Está en:"}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {vistas.map((r) => {
          const anulada = r.estado === ESTADO_CANCELADA;
          return (
            <Button
              key={r.id}
              type="button"
              variant="outline"
              className={cn("h-11 max-w-full justify-start gap-1.5 px-3 text-sm", anulada && "text-muted-foreground line-through")}
              onClick={() => onIr(r)}
              aria-label={`Ir al ${etiquetaDiaReservasCorta(r.fecha, hoy)}: ${r.nombre ?? "Sin nombre"}, ${r.hora.slice(0, 5)}, ${r.numero_comensales} personas${anulada ? ", anulada" : ""}`}
            >
              <span className="font-semibold">{etiquetaDiaReservasCorta(r.fecha, hoy)}</span>
              <span>· {r.hora.slice(0, 5)}</span>
              <span className="min-w-0 truncate">· {r.nombre ?? "Sin nombre"}</span>
              <span className="text-muted-foreground">({r.numero_comensales})</span>
            </Button>
          );
        })}
      </div>
      {resto > 0 && (
        <p className="text-xs text-muted-foreground">
          Y {resto} más: afina la búsqueda o mírala en la pestaña «Lista».
        </p>
      )}
    </div>
  );
}
