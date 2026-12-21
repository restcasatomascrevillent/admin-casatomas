import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  FolderOpen,
  Globe,
  HardDrive,
  Loader2,
  Save,
  ScrollText,
  ServerCrash,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  semanasRecientes,
  useArbolLogsDrive,
  useGuardarSemanaLogs,
  type FicheroLog,
  type SemanaLogs,
} from "@/hooks/useLogsDrive";
import {
  INFO_LOGS,
  cuentaDeLog,
  diasDeSemana,
  estadoSemana,
  etiquetaMes,
  etiquetaSemana,
  fechaHoraMadrid,
  formatoTamano,
  infoDeLog,
  lunesDeSemana,
  proximaCopia,
  semanasDelArbol,
  semanasPendientes,
} from "@/lib/logsDrive";
import { cn } from "@/lib/utils";
import { AuditoriaDiaDrive } from "./logsDrive/AuditoriaDiaDrive";
import { VisorLog } from "./logsDrive/VisorLog";

/**
 * Super Admin › Auditoría › «Logs en Drive» (petición del dueño, 14/12/2026):
 * la carpeta LOGS de Google Drive (año › mes › semana) consultable desde el
 * panel. Cada lunes a las 00:05 se guarda sola la semana anterior.
 *
 * 21/12/2026, el dueño: «no es intuitivo, no te dice información, no se sabe
 * lo que se ha hecho ni lo que se puede revisar». Ahora la pantalla dice:
 *   1. Qué se ha hecho: última copia (cuándo y si está completa), la próxima
 *      y cuánto hay guardado; y si falta alguna semana, con su botón.
 *   2. Qué se puede revisar: qué es cada uno de los cuatro ficheros.
 *   3. Cada semana, con cada fichero por su nombre de verdad y cuántos
 *      registros tiene. La auditoría se abre por días, con el mismo formato
 *      que «Por día»; los demás, con hora, resumen, filtro por día y fallos.
 */

const ICONOS: Record<string, typeof FileText> = {
  "auditoria.log": ScrollText,
  "web.log": Globe,
  "admin.log": ServerCrash,
  "tareas-programadas.log": Clock,
};

function Dato({
  icono: Icono,
  titulo,
  children,
  tono = "normal",
}: {
  icono: typeof FileText;
  titulo: string;
  children: React.ReactNode;
  tono?: "normal" | "bien" | "aviso";
}) {
  return (
    <div className="flex min-w-0 flex-1 basis-56 items-start gap-2.5 rounded-md border bg-card p-3">
      <Icono
        className={cn(
          "mt-0.5 h-5 w-5 shrink-0",
          tono === "bien"
            ? "text-emerald-600 dark:text-emerald-400"
            : tono === "aviso"
              ? "text-amber-600 dark:text-amber-400"
              : "text-muted-foreground",
        )}
        aria-hidden="true"
      />
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {titulo}
        </p>
        <div className="text-sm text-foreground">{children}</div>
      </div>
    </div>
  );
}

function FilaFichero({
  fichero,
  semana,
  onAbrir,
  onAbrirDia,
}: {
  fichero: FicheroLog;
  semana: SemanaLogs;
  onAbrir: (f: FicheroLog) => void;
  onAbrirDia: (f: FicheroLog, dia: string) => void;
}) {
  const info = infoDeLog(fichero.nombre);
  const Icono = ICONOS[fichero.nombre] ?? FileText;
  const lunes = lunesDeSemana(semana.nombre);
  const esAuditoria = fichero.nombre === "auditoria.log" && !!lunes;
  const cuenta = [
    cuentaDeLog(info, fichero.lineas),
    formatoTamano(fichero.bytes),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <li
      className={cn(
        "flex flex-col gap-2 px-3 py-2.5",
        // La auditoría lleva sus siete días debajo; los demás, el botón a la derecha.
        !esAuditoria && "sm:flex-row sm:items-center",
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Icono
          className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{info.titulo}</p>
          <p className="text-xs tabular-nums text-muted-foreground">
            {cuenta}
            {cuenta && " · "}
            <span className="font-mono">{fichero.nombre}</span>
          </p>
        </div>
      </div>
      {esAuditoria ? (
        <div
          className="flex flex-wrap items-center gap-1 pl-6"
          role="group"
          aria-label="Ver la auditoría de un día"
        >
          {diasDeSemana(lunes).map((d) => (
            <button
              key={d.dia}
              type="button"
              onClick={() => onAbrirDia(fichero, d.dia)}
              title={`Ver la auditoría del ${d.larga}`}
              aria-label={`Ver la auditoría del ${d.larga}`}
              className="h-8 rounded-md border px-2 text-xs capitalize text-foreground hover:bg-muted pointer-coarse:h-11 pointer-coarse:px-3"
            >
              {d.corta}
            </button>
          ))}
        </div>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="h-8 shrink-0 gap-1 self-start pointer-coarse:h-11 sm:self-auto"
          onClick={() => onAbrir(fichero)}
          aria-label={`Abrir ${info.titulo}`}
        >
          Abrir
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </li>
  );
}

function TarjetaSemana({
  semana,
  onAbrir,
  onAbrirDia,
}: {
  semana: SemanaLogs;
  onAbrir: (f: FicheroLog) => void;
  onAbrirDia: (f: FicheroLog, dia: string) => void;
}) {
  const estado = estadoSemana(semana);
  // Los cuatro de siempre en su orden (auditoría primero); después, cualquier otro que haya en la carpeta.
  const ordenados = [
    ...INFO_LOGS.flatMap((i) =>
      semana.ficheros.filter((f) => f.nombre === i.nombre),
    ),
    ...semana.ficheros.filter(
      (f) => !INFO_LOGS.some((i) => i.nombre === f.nombre),
    ),
  ];
  return (
    <div className="overflow-hidden rounded-md border bg-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/20 px-3 py-2">
        <p className="text-sm font-semibold text-foreground">
          {etiquetaSemana(semana.nombre)}
        </p>
        {estado.completa ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Completa
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            {semana.ficheros.length === 0
              ? "Carpeta vacía"
              : `Falta: ${estado.faltan.join(", ")}`}
          </span>
        )}
        {estado.guardado && (
          <span className="text-xs text-muted-foreground">
            Guardada el {fechaHoraMadrid(estado.guardado)}
          </span>
        )}
        <a
          href={semana.url}
          target="_blank"
          rel="noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          title="Abrir la carpeta de la semana en Drive"
        >
          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
          Carpeta en Drive
        </a>
      </div>
      {ordenados.length > 0 && (
        <ul className="divide-y divide-border/60">
          {ordenados.map((f) => (
            <FilaFichero
              key={f.id}
              fichero={f}
              semana={semana}
              onAbrir={onAbrir}
              onAbrirDia={onAbrirDia}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

export function LogsDrive() {
  const { data, isLoading, error } = useArbolLogsDrive();
  const { guardar, progreso } = useGuardarSemanaLogs();
  const recientes = useMemo(() => semanasRecientes(), []);
  const [abierto, setAbierto] = useState<{
    fichero: FicheroLog;
    semana: string;
  } | null>(null);
  const [diaAbierto, setDiaAbierto] = useState<{
    fichero: FicheroLog;
    lunes: string;
    dia: string;
  } | null>(null);

  const semanas = useMemo(() => semanasDelArbol(data), [data]);
  const pendientes = useMemo(
    () => semanasPendientes(data, recientes),
    [data, recientes],
  );
  const ultima = semanas[0];
  const estadoUltima = ultima ? estadoSemana(ultima) : null;
  const proxima = proximaCopia(recientes[0]);
  const pesoTotal = semanas.reduce((t, s) => t + estadoSemana(s).bytes, 0);
  const masAntigua = semanas.at(-1);

  const guardarSemana = async (lunes: string) => {
    try {
      await guardar(lunes);
      toast.success(`${etiquetaSemana(lunes)}: guardada en Drive`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  if (isLoading)
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2
          className="h-8 w-8 animate-spin text-muted-foreground"
          aria-label="Cargando"
        />
      </div>
    );
  if (error)
    return (
      <p className="rounded-md bg-destructive/10 px-3 py-3 text-sm text-destructive">
        {(error as Error).message}
      </p>
    );

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Cada lunes a las 00:05 se guarda sola en Google Drive una copia de todo
        lo registrado la semana anterior. El panel solo conserva los últimos 35
        días (8 en las tareas automáticas); lo más antiguo se consulta aquí.
      </p>

      {/* 1. Qué se ha hecho */}
      <section
        aria-label="Estado de las copias"
        className="flex flex-wrap gap-2"
      >
        <Dato
          icono={
            !ultima
              ? AlertTriangle
              : estadoUltima?.completa
                ? CheckCircle2
                : AlertTriangle
          }
          tono={ultima && estadoUltima?.completa ? "bien" : "aviso"}
          titulo="Última copia"
        >
          {ultima && estadoUltima ? (
            <>
              <p className="font-medium">{etiquetaSemana(ultima.nombre)}</p>
              <p className="text-xs text-muted-foreground">
                {estadoUltima.completa
                  ? "Completa (4 de 4 ficheros)"
                  : `Incompleta: falta ${estadoUltima.faltan.join(", ")}`}
                {estadoUltima.guardado &&
                  ` · guardada el ${fechaHoraMadrid(estadoUltima.guardado)}`}
              </p>
            </>
          ) : (
            <p className="font-medium">Todavía no hay ninguna</p>
          )}
        </Dato>
        <Dato icono={CalendarClock} titulo="Próxima copia automática">
          <p className="font-medium">
            {proxima.cuando[0].toUpperCase() + proxima.cuando.slice(1)}
          </p>
          <p className="text-xs text-muted-foreground">
            Guardará la {etiquetaSemana(proxima.semana).toLowerCase()}, la que
            está en curso. Hasta entonces esos días se ven en «Lista» y «Por
            día».
          </p>
        </Dato>
        <Dato icono={HardDrive} titulo="Guardado en Drive">
          <p className="font-medium">
            {semanas.length === 0
              ? "Nada todavía"
              : `${semanas.length.toLocaleString("es-ES")} ${semanas.length === 1 ? "semana" : "semanas"} · ${formatoTamano(pesoTotal)}`}
          </p>
          <p className="text-xs text-muted-foreground">
            {masAntigua &&
              semanas.length > 1 &&
              `Desde la ${etiquetaSemana(masAntigua.nombre).toLowerCase()}. `}
            {data?.carpeta_url ? (
              <a
                href={data.carpeta_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Abrir la carpeta LOGS en Drive
              </a>
            ) : (
              "La carpeta LOGS se crea con la primera copia."
            )}
          </p>
        </Dato>
      </section>

      {pendientes.length > 0 && (
        <section
          aria-label="Semanas sin guardar"
          className="rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40"
        >
          <p className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {pendientes.length === 1
              ? "Hay una semana reciente sin guardar del todo"
              : `Hay ${pendientes.length} semanas recientes sin guardar del todo`}
          </p>
          <p className="mt-1 text-xs text-amber-900/80 dark:text-amber-200/80">
            Todavía están en el panel y se pueden guardar ahora. De las tareas
            automáticas solo se conservan 8 días: en las semanas más antiguas
            ese fichero saldrá vacío o a medias.
          </p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {pendientes.map((p) => {
              const guardando = progreso?.semana === p.lunes;
              return (
                <li
                  key={p.lunes}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-background/70 px-2.5 py-1.5 text-sm"
                >
                  <span className="min-w-0">
                    <span className="font-medium text-foreground">
                      {etiquetaSemana(p.lunes)}
                    </span>
                    <span className="text-muted-foreground">
                      {p.nada
                        ? " · no está en Drive"
                        : ` · falta ${p.faltan.join(", ")}`}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    className="h-8 gap-1.5 pointer-coarse:h-11"
                    onClick={() => guardarSemana(p.lunes)}
                    disabled={!!progreso}
                    aria-label={`Guardar en Drive la ${etiquetaSemana(p.lunes).toLowerCase()}`}
                  >
                    {guardando ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Save className="h-4 w-4" aria-hidden="true" />
                    )}
                    {guardando && progreso
                      ? `Guardando ${infoDeLog(progreso.actual).titulo.toLowerCase()} (${progreso.hechos + 1} de 4)`
                      : "Guardar en Drive"}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* 2. Qué se puede revisar */}
      <section aria-labelledby="logs-que-hay" className="flex flex-col gap-2">
        <h2
          id="logs-que-hay"
          className="text-sm font-semibold uppercase tracking-wide text-muted-foreground"
        >
          Qué se guarda cada semana y para qué sirve
        </h2>
        <ul className="grid gap-2 md:grid-cols-2">
          {INFO_LOGS.map((i) => {
            const Icono = ICONOS[i.nombre] ?? FileText;
            return (
              <li
                key={i.nombre}
                className="flex items-start gap-2.5 rounded-md border bg-muted/20 p-3"
              >
                <Icono
                  className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-foreground">{i.titulo}</p>
                  <p className="text-muted-foreground">{i.queEs}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">
                      Para qué:
                    </span>{" "}
                    {i.paraQue}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {/* 3. Las semanas guardadas */}
      <section aria-labelledby="logs-semanas" className="flex flex-col gap-3">
        <h2
          id="logs-semanas"
          className="text-sm font-semibold uppercase tracking-wide text-muted-foreground"
        >
          Semanas guardadas
        </h2>
        {!data || data.anios.length === 0 ? (
          <p className="rounded-md border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            Todavía no hay ninguna semana en Drive.{" "}
            {pendientes.length > 0
              ? "Guarda una de las de arriba o espera al lunes."
              : "La primera se guardará sola el lunes."}
          </p>
        ) : (
          <>
            <p className="-mt-1 text-xs text-muted-foreground">
              En la auditoría, pulsa un día para ver quién hizo qué. En los
              demás, «Abrir» enseña cada cosa con su hora y deja filtrar por
              día, buscar y ver solo los fallos.
            </p>
            {data.anios.map((anio) =>
              anio.meses.map((mes) => (
                <div key={mes.id} className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    {etiquetaMes(mes.nombre)} {anio.nombre}
                  </h3>
                  {mes.semanas.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Sin semanas.
                    </p>
                  ) : (
                    <div className="grid gap-2 xl:grid-cols-2">
                      {mes.semanas.map((s) => (
                        <TarjetaSemana
                          key={s.id}
                          semana={s}
                          onAbrir={(f) =>
                            setAbierto({ fichero: f, semana: s.nombre })
                          }
                          onAbrirDia={(f, dia) => {
                            const lunes = lunesDeSemana(s.nombre);
                            if (lunes)
                              setDiaAbierto({ fichero: f, lunes, dia });
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )),
            )}
          </>
        )}
      </section>

      {abierto && (
        <VisorLog
          fichero={abierto.fichero}
          semana={abierto.semana}
          onCerrar={() => setAbierto(null)}
        />
      )}
      {diaAbierto && (
        <AuditoriaDiaDrive
          fichero={diaAbierto.fichero}
          lunes={diaAbierto.lunes}
          diaInicial={diaAbierto.dia}
          onCerrar={() => setDiaAbierto(null)}
        />
      )}
    </div>
  );
}
