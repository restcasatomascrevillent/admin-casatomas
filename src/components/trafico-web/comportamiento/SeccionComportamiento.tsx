import { useState } from "react";
import { Link } from "react-router-dom";
import { Tabs } from "@/components/ui/tabs";
import { ChipsSubnivel } from "@/components/panel/ChipsSubnivel";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useConfigLogs } from "@/hooks/useLogsWeb";
import { ComportamientoWeb } from "./ComportamientoWeb";
import { APARTADOS_COMPORTAMIENTO, type ApartadoComportamiento } from "./definiciones";
import { ResumenIa } from "./ResumenIa";

type Apartado = ApartadoComportamiento | "ia";

const CHIPS: { valor: Apartado; etiqueta: string }[] = [...APARTADOS_COMPORTAMIENTO, { valor: "ia", etiqueta: "Resumen con IA" }];

/**
 * Tráfico web › Comportamiento: lo que hacen los visitantes (eventos propios
 * con consentimiento), en el mismo periodo que el resto de la página. Las
 * cifras salen de la misma RPC que Super Admin › Logs › Estadísticas: no hay
 * dos sistemas con cifras distintas.
 *
 * Sin scroll (petición del dueño, 10/12/2026): en vez de todos los bloques
 * seguidos, un apartado cada vez (chips), cada uno del alto de la pantalla.
 */
export function SeccionComportamiento({ desde, hasta }: { desde: string; hasta: string }) {
  const config = useConfigLogs();
  const [apartado, setApartado] = useState<Apartado>("resumen");
  // El entorno de ESTA base de datos (la demo enseña lo que se ha registrado en la demo).
  const entorno = config.data?.entorno_bd ?? null;
  return (
    <section className="flex h-full min-h-0 flex-col gap-3" data-testid="seccion-comportamiento">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        {/* En el móvil, un desplegable (una fila) en vez de varias filas de chips. */}
        <Select value={apartado} onValueChange={(v) => setApartado(v as Apartado)}>
          <SelectTrigger aria-label="Apartado del comportamiento" className="h-11 w-full sm:hidden">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHIPS.map((c) => (
              <SelectItem key={c.valor} value={c.valor}>
                {c.etiqueta}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Tabs value={apartado} onValueChange={(v) => setApartado(v as Apartado)} className="hidden sm:block">
          <ChipsSubnivel aria-label="Apartado del comportamiento" chips={CHIPS} />
        </Tabs>
        <Link to="/super-admin/logs?tab=estadisticas" className="hidden text-sm text-primary underline underline-offset-2 sm:inline">
          Ver recorridos y errores en Logs
        </Link>
      </div>
      <div className="min-h-0 flex-1">
        {config.isError ? (
          <p className="text-sm text-muted-foreground">El comportamiento estará disponible cuando se aplique la migración de Logs.</p>
        ) : entorno ? (
          apartado === "ia" ? (
            <ResumenIa desde={desde} hasta={hasta} entorno={entorno} />
          ) : (
            <ComportamientoWeb desde={desde} hasta={hasta} entorno={entorno} contexto="trafico" apartado={apartado} />
          )
        ) : null}
      </div>
    </section>
  );
}
