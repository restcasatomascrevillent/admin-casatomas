import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, HardDrive, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { agruparEntradas, identificarActor } from "@/hooks/useAuditLog";
import { useAuditoriaDiaDrive, type FicheroLog } from "@/hooks/useLogsDrive";
import { diasDeSemana } from "@/lib/logsDrive";
import { cn } from "@/lib/utils";
import { TablaEntradasAuditoria } from "../TablaEntradasAuditoria";

/**
 * La auditoría de un día leída de la copia de Drive (21/12/2026, el dueño:
 * «¿se puede leer la auditoría de Drive cargando ese día?»). Se ve como «Por
 * día»: quién, qué y a qué hora, con el antes y el después al desplegar. No
 * deja revertir: estos registros ya pueden no estar en la base de datos.
 */
export function AuditoriaDiaDrive({
  fichero,
  lunes,
  diaInicial,
  onCerrar,
}: {
  /** El auditoria.log de la semana. */
  fichero: FicheroLog;
  lunes: string;
  diaInicial: string;
  onCerrar: () => void;
}) {
  const dias = useMemo(() => diasDeSemana(lunes), [lunes]);
  const [dia, setDia] = useState(diaInicial);
  const [conProcesos, setConProcesos] = useState(false);
  const [expandidas, setExpandidas] = useState<Set<string>>(new Set());
  const { data, isLoading, error } = useAuditoriaDiaDrive(fichero.id, dia);

  const indice = dias.findIndex((d) => d.dia === dia);
  const actual = dias[indice] ?? dias[0];
  // Como la pestaña «Lista»: por defecto solo lo que hacen las personas.
  const dePersonas = useMemo(
    () =>
      (data?.entradas ?? []).filter(
        (e) =>
          e.actor_origin !== "servicio" &&
          e.actor_origin !== "base_de_datos" &&
          e.accion !== "acceso" &&
          e.accion !== "intento_login",
      ),
    [data],
  );
  const grupos = useMemo(
    () => agruparEntradas(conProcesos ? (data?.entradas ?? []) : dePersonas),
    [conProcesos, data, dePersonas],
  );
  const personas = useMemo(
    () => new Set(dePersonas.map(identificarActor)).size,
    [dePersonas],
  );
  const automaticos = (data?.entradas.length ?? 0) - dePersonas.length;

  const alternar = (key: string) =>
    setExpandidas((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && onCerrar()}>
      <DialogContent className="flex max-h-[90vh] max-w-5xl flex-col gap-3">
        <DialogHeader>
          <DialogTitle className="first-letter:uppercase">
            Auditoría del {actual.larga}
          </DialogTitle>
          <DialogDescription className="flex items-center gap-1.5">
            <HardDrive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Leída de la copia guardada en Drive. Solo se consulta: desde aquí no
            se revierten cambios.
          </DialogDescription>
        </DialogHeader>

        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Día de la semana"
        >
          <Button
            variant="outline"
            size="sm"
            className="h-9 px-2 pointer-coarse:h-11 pointer-coarse:min-w-11"
            disabled={indice <= 0}
            onClick={() => setDia(dias[indice - 1].dia)}
            aria-label="Día anterior"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          {dias.map((d) => (
            <button
              key={d.dia}
              type="button"
              onClick={() => setDia(d.dia)}
              aria-pressed={d.dia === dia}
              className={cn(
                "h-9 rounded-full border px-3 text-sm capitalize text-muted-foreground hover:text-foreground pointer-coarse:h-11",
                d.dia === dia &&
                  "border-primary/40 bg-primary/15 font-semibold text-foreground",
              )}
            >
              {d.corta}
            </button>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="h-9 px-2 pointer-coarse:h-11 pointer-coarse:min-w-11"
            disabled={indice >= dias.length - 1}
            onClick={() => setDia(dias[indice + 1].dia)}
            aria-label="Día siguiente"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {data && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p className="text-muted-foreground">
              <strong className="font-semibold text-foreground">
                {dePersonas.length.toLocaleString("es-ES")}
              </strong>{" "}
              {dePersonas.length === 1 ? "acción" : "acciones"} de{" "}
              {personas.toLocaleString("es-ES")}{" "}
              {personas === 1 ? "persona" : "personas"}
              {automaticos > 0 &&
                ` · ${automaticos.toLocaleString("es-ES")} de procesos automáticos`}
            </p>
            {automaticos > 0 && (
              <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={conProcesos}
                  onChange={(e) => setConProcesos(e.target.checked)}
                />
                Ver también los procesos automáticos
              </label>
            )}
          </div>
        )}

        <div className="min-h-48 flex-1 overflow-auto rounded-md border">
          {error ? (
            <p className="m-3 rounded-md bg-destructive/10 px-3 py-3 text-sm text-destructive">
              {(error as Error).message}
            </p>
          ) : isLoading || !data ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
              Leyendo el día de la copia de Drive…
            </div>
          ) : grupos.length === 0 ? (
            <p className="px-3 py-10 text-center text-sm text-muted-foreground">
              {data.entradas.length === 0
                ? "Ese día no hay nada en la auditoría guardada."
                : "Ese día nadie hizo cambios en el panel: solo hay procesos automáticos."}
            </p>
          ) : (
            <TablaEntradasAuditoria
              grupos={grupos}
              expandidas={expandidas}
              onToggle={alternar}
              sinRevertir
            />
          )}
        </div>
        {data?.truncado && (
          <p className="text-xs text-muted-foreground">
            Ese día tiene {data.total.toLocaleString("es-ES")} registros; se
            enseñan los {data.entradas.length.toLocaleString("es-ES")} más
            recientes. El resto está en el fichero de Drive.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
