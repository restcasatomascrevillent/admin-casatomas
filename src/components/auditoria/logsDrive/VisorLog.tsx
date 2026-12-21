import { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePaginaLog, type FicheroLog } from "@/hooks/useLogsDrive";
import {
  diasDeSemana,
  etiquetaSemana,
  infoDeLog,
  lineaLegible,
  lunesDeSemana,
} from "@/lib/logsDrive";
import { cn } from "@/lib/utils";

const CHIP =
  "h-9 rounded-full border px-3 text-sm text-muted-foreground hover:text-foreground pointer-coarse:h-11";
const CHIP_ACTIVO =
  "border-primary/40 bg-primary/15 font-semibold text-foreground";

/** Una línea: hora de Madrid y qué pasó; al pulsar, el registro completo. */
function Linea({ n, texto }: { n: number; texto: string }) {
  const [abierta, setAbierta] = useState(false);
  const legible = useMemo(() => lineaLegible(texto), [texto]);
  const completo = useMemo(() => {
    if (!abierta) return "";
    try {
      return JSON.stringify(JSON.parse(texto), null, 2);
    } catch {
      return texto;
    }
  }, [abierta, texto]);

  if (!legible)
    return (
      <li className="flex gap-3 px-2 py-1 font-mono text-xs">
        <span className="w-12 shrink-0 select-none text-right tabular-nums text-muted-foreground">
          {n}
        </span>
        <span className="min-w-0 whitespace-pre-wrap break-all">{texto}</span>
      </li>
    );
  return (
    <li>
      <button
        type="button"
        onClick={() => setAbierta((a) => !a)}
        aria-expanded={abierta}
        className="flex w-full items-start gap-2 px-2 py-1.5 text-left text-sm hover:bg-muted/50 pointer-coarse:min-h-11"
      >
        <span className="w-28 shrink-0 text-xs tabular-nums leading-5 text-muted-foreground">
          {legible.hora}
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "font-medium",
              legible.fallo ? "text-destructive" : "text-foreground",
            )}
          >
            {legible.titulo}
          </span>
          {legible.detalle && (
            <span className="break-words text-muted-foreground">
              {" · "}
              {legible.detalle}
            </span>
          )}
        </span>
        <ChevronDown
          className={cn(
            "mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
            abierta && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>
      {abierta && (
        <pre className="mx-2 mb-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 p-2 font-mono text-xs">
          {completo}
        </pre>
      )}
    </li>
  );
}

/**
 * Un log de la semana para leerlo: se elige el día, se busca un texto o se
 * dejan solo los fallos. Cada línea dice la hora (de Madrid) y qué pasó; el
 * registro técnico completo sale al pulsarla.
 */
export function VisorLog({
  fichero,
  semana,
  onCerrar,
}: {
  fichero: FicheroLog;
  semana: string;
  onCerrar: () => void;
}) {
  const info = infoDeLog(fichero.nombre);
  const lunes = lunesDeSemana(semana);
  const dias = useMemo(() => (lunes ? diasDeSemana(lunes) : []), [lunes]);
  const [pagina, setPagina] = useState(0);
  const [borrador, setBorrador] = useState("");
  const [buscar, setBuscar] = useState("");
  const [dia, setDia] = useState<string | null>(null);
  const { data, isFetching, error } = usePaginaLog(
    fichero.id,
    pagina,
    buscar,
    dia,
  );
  useEffect(() => setPagina(0), [buscar, dia]);

  // «Solo fallos» busca un texto técnico: no se enseña en el campo de búsqueda.
  const aplicar = (texto: string) => {
    setBorrador(texto === info.soloFallos?.buscar ? "" : texto);
    setBuscar(texto.trim());
  };
  const soloFallos = !!info.soloFallos && buscar === info.soloFallos.buscar;
  const deQue = dia
    ? `del ${dias.find((d) => d.dia === dia)?.larga ?? dia}`
    : "de toda la semana";

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && onCerrar()}>
      <DialogContent className="flex max-h-[90vh] max-w-5xl flex-col gap-3">
        <DialogHeader>
          <DialogTitle>{info.titulo}</DialogTitle>
          <DialogDescription>
            {etiquetaSemana(semana)} · {info.queEs} Horas de Madrid.
          </DialogDescription>
        </DialogHeader>

        {dias.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Día"
          >
            <button
              type="button"
              onClick={() => setDia(null)}
              aria-pressed={dia === null}
              className={cn(CHIP, dia === null && CHIP_ACTIVO)}
            >
              Toda la semana
            </button>
            {dias.map((d) => (
              <button
                key={d.dia}
                type="button"
                onClick={() => setDia(d.dia)}
                aria-pressed={d.dia === dia}
                className={cn(CHIP, "capitalize", d.dia === dia && CHIP_ACTIVO)}
              >
                {d.corta}
              </button>
            ))}
          </div>
        )}

        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setBuscar(borrador.trim());
          }}
        >
          <Input
            value={borrador}
            onChange={(e) => setBorrador(e.target.value)}
            placeholder="Buscar (p. ej. una página, un correo, el nombre de una tarea…)"
            aria-label="Buscar en el log"
            className="h-9 min-w-48 flex-1"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="h-9 gap-1.5"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            Buscar
          </Button>
          {info.soloFallos && (
            <Button
              type="button"
              size="sm"
              variant={soloFallos ? "default" : "outline"}
              className="h-9"
              aria-pressed={soloFallos}
              onClick={() => aplicar(soloFallos ? "" : info.soloFallos!.buscar)}
            >
              {info.soloFallos.etiqueta}
            </Button>
          )}
          {buscar && !soloFallos && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-9 gap-1"
              onClick={() => aplicar("")}
            >
              <X className="h-4 w-4" aria-hidden="true" />
              Quitar búsqueda
            </Button>
          )}
          <Button asChild size="sm" variant="ghost" className="h-9 gap-1.5">
            <a href={fichero.url} target="_blank" rel="noreferrer">
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Abrir en Drive
            </a>
          </Button>
        </form>

        <div className="min-h-48 flex-1 overflow-auto rounded-md border bg-muted/20">
          {error ? (
            <p className="m-3 rounded-md bg-destructive/10 px-3 py-3 text-sm text-destructive">
              {(error as Error).message}
            </p>
          ) : !data ? (
            <div className="flex items-center justify-center py-12">
              <Loader2
                className="h-6 w-6 animate-spin text-muted-foreground"
                aria-label="Cargando"
              />
            </div>
          ) : data.lineas.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              {soloFallos
                ? `Ningún fallo ${deQue}.`
                : buscar
                  ? `Nada ${deQue} contiene «${buscar}».`
                  : dia
                    ? "Ese día no hay nada en este log."
                    : "Este log está vacío: esa semana no hubo nada que guardar."}
            </p>
          ) : (
            <ol className="divide-y divide-border/50">
              {data.lineas.map((l) => (
                <Linea key={l.n} n={l.n} texto={l.texto} />
              ))}
            </ol>
          )}
        </div>
        {data && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground sm:text-sm">
            <p className="tabular-nums">
              {buscar
                ? `${data.coincidencias.toLocaleString("es-ES")} de ${data.total_lineas.toLocaleString("es-ES")} ${info.unidad[1]} ${deQue}`
                : `${data.total_lineas.toLocaleString("es-ES")} ${info.unidad[data.total_lineas === 1 ? 0 : 1]} ${deQue}`}
              {isFetching && (
                <Loader2
                  className="ml-2 inline h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
              )}
            </p>
            {data.paginas > 1 && (
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2"
                  disabled={data.pagina === 0}
                  onClick={() => setPagina(0)}
                >
                  Primera
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2"
                  disabled={data.pagina === 0}
                  onClick={() => setPagina(data.pagina - 1)}
                  aria-label="Anterior"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </Button>
                <span className="min-w-16 text-center tabular-nums">
                  {data.pagina + 1} / {data.paginas}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2"
                  disabled={data.pagina + 1 >= data.paginas}
                  onClick={() => setPagina(data.pagina + 1)}
                  aria-label="Siguiente"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2"
                  disabled={data.pagina + 1 >= data.paginas}
                  onClick={() => setPagina(data.paginas - 1)}
                >
                  Última
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
