import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  Save,
  Search,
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
import {
  semanasRecientes,
  useArbolLogsDrive,
  useGuardarSemanaLogs,
  usePaginaLog,
  type FicheroLog,
  type SemanaLogs,
} from "@/hooks/useLogsDrive";

/**
 * Super Admin › Auditoría › «Logs en Drive» (petición del dueño, 14/12/2026):
 * la carpeta LOGS de Google Drive (año › mes › semana) consultable desde el
 * panel. Cada lunes a las 00:05 se guarda sola la semana anterior; aquí se
 * puede volver a guardar una de las últimas semanas (la base de datos guarda
 * unos 35 días) y abrir cualquier log para leerlo o buscar en él.
 */

const formatoTamano = (b: number | null) =>
  b === null
    ? ""
    : b < 1024 * 1024
      ? `${Math.max(1, Math.round(b / 1024)).toLocaleString("es-ES")} KB`
      : `${(b / 1024 / 1024).toLocaleString("es-ES", { maximumFractionDigits: 1 })} MB`;

/** «Semana 2026-12-07» → «Semana del 7 al 13 de dic.» */
export function etiquetaSemana(nombre: string): string {
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(nombre);
  if (!m) return nombre;
  const ini = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const fin = new Date(ini);
  fin.setUTCDate(fin.getUTCDate() + 6);
  const mes = (d: Date) =>
    d.toLocaleDateString("es-ES", { month: "short", timeZone: "UTC" });
  return ini.getUTCMonth() === fin.getUTCMonth()
    ? `Semana del ${ini.getUTCDate()} al ${fin.getUTCDate()} de ${mes(fin)}`
    : `Semana del ${ini.getUTCDate()} de ${mes(ini)} al ${fin.getUTCDate()} de ${mes(fin)}`;
}

/** «12 Diciembre» → «Diciembre». */
const etiquetaMes = (nombre: string) => nombre.replace(/^\d{2}\s+/, "");

function VisorLog({
  fichero,
  semana,
  onCerrar,
}: {
  fichero: FicheroLog;
  semana: string;
  onCerrar: () => void;
}) {
  const [pagina, setPagina] = useState(0);
  const [borrador, setBorrador] = useState("");
  const [buscar, setBuscar] = useState("");
  const { data, isFetching, error } = usePaginaLog(fichero.id, pagina, buscar);
  useEffect(() => setPagina(0), [buscar]);

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && onCerrar()}>
      <DialogContent className="flex max-h-[90vh] max-w-5xl flex-col gap-3">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 shrink-0" aria-hidden="true" />
            {fichero.nombre}
          </DialogTitle>
          <DialogDescription>
            {etiquetaSemana(semana)} · una línea por registro, en orden de fecha
            (horas en UTC).
          </DialogDescription>
        </DialogHeader>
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
            placeholder="Buscar en el log (p. ej. error, un correo, un id…)"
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
          <Button asChild size="sm" variant="ghost" className="h-9 gap-1.5">
            <a href={fichero.url} target="_blank" rel="noreferrer">
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Abrir en Drive
            </a>
          </Button>
        </form>
        <div className="min-h-48 flex-1 overflow-auto rounded-md border bg-muted/30">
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
              {buscar
                ? `Ninguna línea contiene «${buscar}».`
                : "Este log está vacío: esa semana no hubo registros."}
            </p>
          ) : (
            <ol className="font-mono text-xs leading-relaxed">
              {data.lineas.map((l) => (
                <li
                  key={l.n}
                  className="flex gap-3 border-b border-border/50 px-2 py-0.5 last:border-0"
                >
                  <span className="w-14 shrink-0 select-none text-right tabular-nums text-muted-foreground">
                    {l.n}
                  </span>
                  <span className="min-w-0 whitespace-pre-wrap break-all">
                    {l.texto}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
        {data && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground sm:text-sm">
            <p className="tabular-nums">
              {buscar
                ? `${data.coincidencias.toLocaleString("es-ES")} de ${data.total_lineas.toLocaleString("es-ES")} líneas contienen «${buscar}»`
                : `${data.total_lineas.toLocaleString("es-ES")} líneas`}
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

function TarjetaSemana({
  semana,
  onAbrir,
}: {
  semana: SemanaLogs;
  onAbrir: (f: FicheroLog) => void;
}) {
  return (
    <div className="rounded-md border bg-card p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-foreground">
          {etiquetaSemana(semana.nombre)}
        </p>
        <a
          href={semana.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          title="Abrir la carpeta en Drive"
        >
          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
          Drive
        </a>
      </div>
      {semana.ficheros.length === 0 ? (
        <p className="text-xs text-muted-foreground">Carpeta vacía.</p>
      ) : (
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {semana.ficheros.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                onClick={() => onAbrir(f)}
                className="flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-sm hover:bg-muted pointer-coarse:min-h-11"
              >
                <FileText
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate">{f.nombre}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatoTamano(f.bytes)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function LogsDrive() {
  const { data, isLoading, error } = useArbolLogsDrive();
  const { guardar, progreso } = useGuardarSemanaLogs();
  const semanas = semanasRecientes();
  const [semanaGuardar, setSemanaGuardar] = useState(semanas[0]);
  const [abierto, setAbierto] = useState<{
    fichero: FicheroLog;
    semana: string;
  } | null>(null);

  const guardarSemana = async () => {
    try {
      await guardar(semanaGuardar);
      toast.success(`${etiquetaSemana(semanaGuardar)}: guardada en Drive`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-3 text-sm">
        <p className="min-w-0 flex-1 text-muted-foreground">
          Copia de los logs de cada semana en Google Drive, carpeta{" "}
          <strong className="text-foreground">LOGS</strong> (año › mes ›
          semana). Se guarda sola cada lunes a las 00:05.
        </p>
        {data?.carpeta_url && (
          <Button asChild size="sm" variant="outline" className="h-9 gap-1.5">
            <a href={data.carpeta_url} target="_blank" rel="noreferrer">
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              Abrir LOGS en Drive
            </a>
          </Button>
        )}
        <div className="flex items-center gap-1.5">
          <select
            value={semanaGuardar}
            onChange={(e) => setSemanaGuardar(e.target.value)}
            aria-label="Semana a guardar"
            className="h-9 rounded-md border bg-background px-2 text-sm"
            disabled={!!progreso}
          >
            {semanas.map((s) => (
              <option key={s} value={s}>
                {etiquetaSemana(s)}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            className="h-9 gap-1.5"
            onClick={guardarSemana}
            disabled={!!progreso}
          >
            {progreso ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            {progreso
              ? `Guardando ${progreso.actual} (${progreso.hechos + 1}/4)`
              : "Guardar en Drive"}
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2
            className="h-8 w-8 animate-spin text-muted-foreground"
            aria-label="Cargando"
          />
        </div>
      ) : error ? (
        <p className="rounded-md bg-destructive/10 px-3 py-3 text-sm text-destructive">
          {(error as Error).message}
        </p>
      ) : !data || data.anios.length === 0 ? (
        <p className="px-4 py-12 text-center text-sm text-muted-foreground">
          Todavía no hay logs en Drive. Elige una semana y pulsa «Guardar en
          Drive», o espera al lunes.
        </p>
      ) : (
        data.anios.map((anio) => (
          <section key={anio.id} className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold text-foreground">
              {anio.nombre}
            </h2>
            {anio.meses.map((mes) => (
              <div key={mes.id} className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                  {etiquetaMes(mes.nombre)}
                </h3>
                {mes.semanas.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Sin semanas.</p>
                ) : (
                  <div className="grid gap-2 lg:grid-cols-2">
                    {mes.semanas.map((s) => (
                      <TarjetaSemana
                        key={s.id}
                        semana={s}
                        onAbrir={(f) =>
                          setAbierto({ fichero: f, semana: s.nombre })
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </section>
        ))
      )}

      {abierto && (
        <VisorLog
          fichero={abierto.fichero}
          semana={abierto.semana}
          onCerrar={() => setAbierto(null)}
        />
      )}
    </div>
  );
}
