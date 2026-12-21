import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Check, ChevronDown, Loader2, RefreshCw, ShieldCheck, ThumbsDown, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useDecidirRevision, useRevisarAhora, useRevisionChatIa } from "@/hooks/useRevisionChatIa";
import {
  esParaMirar,
  ordenarRevisiones,
  resumenPorDia,
  type ResumenDia,
  type RevisionChatIa,
  textoBoton,
  textoDia,
  textoHora,
  TIPOS_FALLO,
  VEREDICTOS,
} from "@/lib/facturas/revisionIa";
import { cn } from "@/lib/utils";

/**
 * Revisión diaria del chat IA (17/12/2026, petición del dueño): un botón pequeño en la barra de
 * Facturas («IA 92 % bien» o «IA · 2 por mirar») que abre, a la derecha, lo que la revisión de cada
 * mañana ha visto: por día, cuántas respuestas fueron correctas y, de las que no, la pregunta, por
 * qué está mal y lo que debería haber dicho. «Sí, está mal» / «Está bien» guardan la decisión.
 * Solo con «Editar» en Facturas (como el propio chat).
 */
export function RevisionIaPestana({ className = "" }: { className?: string }) {
  const [abierto, setAbierto] = useState(false);
  const { data, isLoading, error } = useRevisionChatIa();
  const resumen = useMemo(() => resumenPorDia(data?.revisiones ?? [], data?.dias ?? []), [data]);
  // El botón habla del último día con respuestas revisadas.
  const ultimo = resumen.find((r) => r.acierto !== null);
  const boton = textoBoton(ultimo);

  if (data && !data.disponible) return null;

  return (
    <Sheet open={abierto} onOpenChange={setAbierto}>
      <SheetTrigger asChild>
        <button
          type="button"
          data-testid="revision-ia-pestana"
          aria-label={`Revisión diaria del chat IA: ${boton.corto}. Ver detalle`}
          className={cn(
            "flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] pointer-coarse:text-xs leading-tight tabular-nums underline-offset-2 transition-colors hover:underline sm:text-xs",
            boton.aviso ? "font-medium text-amber-700 dark:text-amber-400" : "text-muted-foreground hover:text-foreground",
            className,
          )}
        >
          {boton.aviso ? <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span className="whitespace-nowrap">{isLoading ? "IA …" : boton.corto}</span>
        </button>
      </SheetTrigger>
      <SheetContent side="right" className="flex w-full flex-col gap-3 p-4 sm:max-w-xl">
        <SheetHeader className="space-y-1 text-left">
          <SheetTitle>Revisión diaria del chat IA</SheetTitle>
          <SheetDescription>Cada mañana se revisan las preguntas del día anterior repitiendo sus consultas.</SheetDescription>
        </SheetHeader>
        {error ? (
          <p className="text-sm text-destructive">No se pudo cargar la revisión: {(error as Error).message}</p>
        ) : (
          <PanelRevision resumen={resumen} revisiones={data?.revisiones ?? []} cargando={isLoading} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function PanelRevision({ resumen, revisiones, cargando }: { resumen: ResumenDia[]; revisiones: RevisionChatIa[]; cargando: boolean }) {
  const [dia, setDia] = useState<string | null>(null);
  useEffect(() => {
    if (!dia && resumen.length) setDia((resumen.find((r) => r.total > 0) ?? resumen[0]).dia);
  }, [dia, resumen]);
  const actual = resumen.find((r) => r.dia === dia);
  const delDia = useMemo(() => ordenarRevisiones(revisiones.filter((r) => r.dia === dia)), [revisiones, dia]);
  const paraMirar = delDia.filter(esParaMirar);
  const resto = delDia.filter((r) => !esParaMirar(r));
  const revisar = useRevisarAhora();
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());

  const lanzar = (d: string) =>
    revisar.mutate(d, {
      onSuccess: (r) =>
        r.ok
          ? toast.success(r.total === 0 ? "No hay preguntas que revisar ese día." : `Revisadas ${r.revisadas} de ${r.total}${r.pendientes ? `; quedan ${r.pendientes}, sigue en unos minutos` : ""}.`)
          : toast.error(`La revisión se ha parado: ${r.error ?? "error desconocido"}`),
      onError: (e) => toast.error((e as Error).message),
    });

  if (cargando) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {resumen.length === 0 ? (
        <p className="text-sm text-muted-foreground">Todavía no hay ninguna revisión. La primera sale mañana a partir de las 7:00.</p>
      ) : (
        <>
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Días revisados">
            {resumen.map((r) => (
              <button
                key={r.dia}
                type="button"
                role="tab"
                aria-selected={r.dia === dia}
                onClick={() => setDia(r.dia)}
                className={cn(
                  "flex shrink-0 flex-col items-center rounded-md border px-2.5 py-1 text-xs leading-tight transition-colors",
                  r.dia === dia ? "border-primary bg-primary/10" : "border-border hover:bg-muted",
                )}
              >
                <span className="whitespace-nowrap">{textoDia(r.dia)}</span>
                <span className={cn("font-semibold tabular-nums", r.porDecidir > 0 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
                  {r.acierto === null ? "—" : `${r.acierto} %`}
                </span>
              </button>
            ))}
          </div>

          {actual && <ResumenDelDia r={actual} />}

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
            {paraMirar.length === 0 && actual && actual.total > 0 && (
              <p className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm">Todo bien: ninguna respuesta de este día ha salido mal.</p>
            )}
            {paraMirar.map((r) => <TarjetaRevision key={r.id} r={r} />)}
            {resto.length > 0 && (
              <Collapsible>
                <CollapsibleTrigger className="flex w-full items-center gap-1 py-1 text-sm text-muted-foreground hover:text-foreground">
                  <ChevronDown className="h-4 w-4" /> Ver las {resto.length} {resto.length === 1 ? "que está bien" : "que están bien"} (o sin valorar)
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-2 pt-1">
                  {resto.map((r) => <TarjetaRevision key={r.id} r={r} />)}
                </CollapsibleContent>
              </Collapsible>
            )}
          </div>
        </>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
        {actual && actual.dia !== hoy && (actual.pendientes > 0 || actual.error) && (
          <Button variant="outline" size="sm" disabled={revisar.isPending} onClick={() => lanzar(actual.dia)}>
            <RefreshCw className="h-4 w-4" /> Seguir con {textoDia(actual.dia)}
          </Button>
        )}
        <Button variant="outline" size="sm" disabled={revisar.isPending} onClick={() => lanzar(hoy)}>
          {revisar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Revisar hoy ahora
        </Button>
      </div>
    </div>
  );
}

function ResumenDelDia({ r }: { r: ResumenDia }) {
  const cifras = [
    { n: r.correctas, texto: "correctas", clase: "text-emerald-700 dark:text-emerald-400" },
    { n: r.mejorables, texto: "mejorables", clase: "text-amber-700 dark:text-amber-400" },
    { n: r.incorrectas, texto: "incorrectas", clase: "text-destructive" },
    { n: r.fallos, texto: "sin contestar", clase: "text-orange-700 dark:text-orange-400" },
  ];
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-4 gap-1.5 text-center">
        {cifras.map((c) => (
          <div key={c.texto} className="rounded-md border px-1 py-1.5">
            <div className={cn("text-lg font-semibold tabular-nums", c.n > 0 ? c.clase : "text-muted-foreground")}>{c.n}</div>
            <div className="text-[11px] text-muted-foreground">{c.texto}</div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {r.total === 0
          ? "Ese día no se preguntó nada al chat."
          : `${r.total} ${r.total === 1 ? "pregunta" : "preguntas"}`}
        {r.pendientes > 0 && ` · quedan ${r.pendientes} por revisar`}
        {r.error && " · la última revisión se paró por un error, se reintenta sola"}
      </p>
    </div>
  );
}

function TarjetaRevision({ r }: { r: RevisionChatIa }) {
  const decidir = useDecidirRevision();
  const v = VEREDICTOS[r.veredicto];
  const s = r.senales ?? {};
  const cambiar = (decision: RevisionChatIa["decision"]) =>
    decidir.mutate({ id: r.id, decision }, { onError: (e) => toast.error(`No se guardó: ${(e as Error).message}`) });

  return (
    <article className={cn("space-y-2 rounded-md border p-3 text-sm", r.decision === "descartado" && "opacity-60")} data-testid="tarjeta-revision">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className={cn("rounded border px-1.5 py-0.5 font-medium", v.clase)}>{v.texto}</span>
        {r.tipo_fallo && r.tipo_fallo !== "ninguno" && TIPOS_FALLO[r.tipo_fallo] && <span className="text-muted-foreground">{TIPOS_FALLO[r.tipo_fallo]}</span>}
        {s.valoracion === -1 && <span className="inline-flex items-center gap-0.5 text-destructive" title={s.comentario}><ThumbsDown className="h-3 w-3" /> 👎 del usuario</span>}
        {s.repregunta && <span className="text-muted-foreground" title={s.repregunta.texto}>· volvió a preguntar</span>}
        <span className="ml-auto text-muted-foreground tabular-nums">{textoHora(r.preguntado_en)}</span>
      </div>
      <p className="font-medium leading-snug">{r.pregunta}</p>
      {r.motivo && <p className="text-muted-foreground">{r.motivo}</p>}
      {r.respuesta_correcta && (
        <div className="rounded bg-muted/60 p-2">
          <span className="text-xs font-medium">Debería haber dicho: </span>
          {r.respuesta_correcta}
        </div>
      )}
      <Collapsible>
        <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ChevronDown className="h-3.5 w-3.5" /> Ver lo que contestó el chat
        </CollapsibleTrigger>
        <CollapsibleContent>
          <p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap rounded border bg-background p-2 text-xs">{r.respuesta}</p>
        </CollapsibleContent>
      </Collapsible>
      {esParaMirar(r) && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {r.decision === "pendiente" ? (
            <>
              <Button size="sm" variant="outline" className="h-8" disabled={decidir.isPending} onClick={() => cambiar("confirmado")}>
                <X className="h-3.5 w-3.5" /> Sí, está mal
              </Button>
              <Button size="sm" variant="ghost" className="h-8" disabled={decidir.isPending} onClick={() => cambiar("descartado")}>
                <Check className="h-3.5 w-3.5" /> Está bien
              </Button>
            </>
          ) : (
            <>
              <span className="text-xs text-muted-foreground">{r.decision === "confirmado" ? "Confirmado: está mal" : "Descartado: estaba bien"}</span>
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={decidir.isPending} onClick={() => cambiar("pendiente")}>
                <Undo2 className="h-3.5 w-3.5" /> Deshacer
              </Button>
            </>
          )}
        </div>
      )}
    </article>
  );
}
