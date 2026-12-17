// ============================================================================
//  Facturas › Conocimiento (17/12/2026, petición del dueño)
// ----------------------------------------------------------------------------
//  Tarifas de proveedores, documentos y notas que el chat de Análisis usa para
//  comparar: «¿dónde está más barato el aceite?», «¿qué me conviene cambiar?»,
//  «¿qué pedido mínimo tiene X?». Idea tomada de la base de conocimiento del
//  panel de Cristalería BV.
//
//  Cada tarifa se lee y se casa con lo que se compra como un presupuesto del
//  chat, pero queda guardada: arriba sale el ahorro posible de todas las
//  tarifas vigentes (se vuelve a comparar cada noche con lo último comprado).
//  Ver con «Ver» en Facturas; subir, editar y borrar con «Editar».
// ============================================================================
import { useMemo, useState } from "react";
import {
  Archive, ArchiveRestore, BookOpen, FileSpreadsheet, FileText, Loader2, MessageSquare, MoreVertical, Pencil, RefreshCw, StickyNote, Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useActualizarConocimiento, useBorrarConocimiento, useFuentesConocimiento, useRecompararTarifa } from "@/hooks/useConocimiento";
import {
  ahorroTotal, estadoVigencia, formatoEuros, formatoFecha, hoyMadrid, PREGUNTAS_EJEMPLO, textoAhorro,
  type EstadoVigencia, type FuenteConocimiento, type TipoConocimiento,
} from "@/lib/facturas/conocimiento";
import { SubirConocimientoDialog } from "./SubirConocimientoDialog";
import { FichaConocimientoDialog } from "./FichaConocimientoDialog";
import { cn } from "@/lib/utils";

const ICONO: Record<TipoConocimiento, typeof FileText> = { tarifa: FileSpreadsheet, documento: FileText, nota: StickyNote };
const ETIQUETA_TIPO: Record<TipoConocimiento, string> = { tarifa: "Tarifa", documento: "Documento", nota: "Nota" };
const ETIQUETA_ESTADO: Record<EstadoVigencia, { texto: string; clase: string } | null> = {
  vigente: null,
  caduca_pronto: { texto: "Caduca pronto", clase: "border-amber-300 bg-amber-50 text-amber-800" },
  caducada: { texto: "Caducada", clase: "border-red-200 bg-red-50 text-red-700" },
  archivada: { texto: "Archivada", clase: "border-muted bg-muted text-muted-foreground" },
};

type Filtro = "todo" | TipoConocimiento;

export function TabConocimiento({ puedeEditar, onPreguntar }: { puedeEditar: boolean; onPreguntar?: (pregunta: string) => void }) {
  const { data, isLoading, error } = useFuentesConocimiento();
  const [subir, setSubir] = useState<TipoConocimiento | null>(null);
  const [ficha, setFicha] = useState<FuenteConocimiento | null>(null);
  const [borrar, setBorrar] = useState<FuenteConocimiento | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todo");
  const [busqueda, setBusqueda] = useState("");
  const actualizar = useActualizarConocimiento();
  const borrarM = useBorrarConocimiento();
  const recomparar = useRecompararTarifa();
  const hoy = hoyMadrid();

  const fuentes = useMemo(() => data?.fuentes ?? [], [data]);
  const ahorro = useMemo(() => ahorroTotal(fuentes, hoy), [fuentes, hoy]);
  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return fuentes.filter((f) => (filtro === "todo" || f.tipo === filtro)
      && (!q || `${f.titulo} ${f.proveedor ?? ""} ${f.notas ?? ""}`.toLowerCase().includes(q)));
  }, [fuentes, filtro, busqueda]);
  const cuenta = (t: TipoConocimiento) => fuentes.filter((f) => f.tipo === t).length;

  if (data?.faltaMigracion) {
    return (
      <div className="mx-auto max-w-xl p-6 text-center text-sm text-muted-foreground">
        La base de conocimiento aún no está instalada en este entorno (falta la migración 20270103100000).
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col gap-3 overflow-hidden" data-testid="tab-conocimiento">
      {/* Cabecera: qué es, ahorro posible y botones */}
      <div className="flex shrink-0 flex-col gap-3 rounded-lg border bg-card p-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <BookOpen className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <div className="min-w-0">
            {ahorro.tarifas > 0 && ahorro.productos > 0 ? (
              <p className="font-medium">
                {ahorro.productos} {ahorro.productos === 1 ? "producto sale" : "productos salen"} más {ahorro.productos === 1 ? "barato" : "baratos"} en tus tarifas
                {ahorro.euros > 0 && <> · <span className="text-emerald-700">{formatoEuros(ahorro.euros)} al año</span></>}
              </p>
            ) : (
              <p className="font-medium">Tarifas, documentos y notas para el chat</p>
            )}
            <p className="text-sm text-muted-foreground">
              Sube tarifas de proveedores y el chat de Análisis compara dónde está mejor cada producto.
            </p>
          </div>
        </div>
        {puedeEditar && (
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button size="sm" onClick={() => setSubir("tarifa")}><FileSpreadsheet className="mr-1.5 h-4 w-4" />Tarifa</Button>
            <Button size="sm" variant="outline" onClick={() => setSubir("documento")}><FileText className="mr-1.5 h-4 w-4" />Documento</Button>
            <Button size="sm" variant="outline" onClick={() => setSubir("nota")}><StickyNote className="mr-1.5 h-4 w-4" />Nota</Button>
          </div>
        )}
      </div>

      {/* Preguntas de ejemplo: abren el chat de Análisis con la pregunta */}
      {onPreguntar && fuentes.length > 0 && (
        <div className="flex shrink-0 flex-wrap gap-2">
          {PREGUNTAS_EJEMPLO.map((p) => (
            <Button key={p} size="sm" variant="secondary" className="h-auto whitespace-normal py-1 text-left text-xs" onClick={() => onPreguntar(p)}>
              <MessageSquare className="mr-1.5 h-3.5 w-3.5 shrink-0" />{p}
            </Button>
          ))}
        </div>
      )}

      {/* Filtros */}
      {fuentes.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {(["todo", "tarifa", "documento", "nota"] as const).map((f) => (
            <Button key={f} size="sm" variant={filtro === f ? "default" : "ghost"} className="h-8" onClick={() => setFiltro(f)}>
              {f === "todo" ? `Todo (${fuentes.length})` : `${ETIQUETA_TIPO[f]}s (${cuenta(f)})`}
            </Button>
          ))}
          <Input className="h-8 w-full sm:ml-auto sm:w-56" placeholder="Buscar…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </div>
      )}

      {/* Lista */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading && <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Cargando…</p>}
        {error && <p className="p-4 text-sm text-destructive">No se ha podido cargar la base de conocimiento.</p>}
        {!isLoading && !error && fuentes.length === 0 && (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            <p className="font-medium text-foreground">Aún no hay nada guardado.</p>
            <p className="mt-1">Sube la tarifa de un proveedor (PDF, Excel o foto) y pregunta en Análisis «¿dónde está más barato…?».</p>
          </div>
        )}
        <ul className="divide-y rounded-lg border bg-card empty:hidden">
          {visibles.map((f) => {
            const Icono = ICONO[f.tipo];
            const estado = estadoVigencia(f, hoy);
            const etq = ETIQUETA_ESTADO[estado];
            const ahorroF = f.tipo === "tarifa" ? textoAhorro(f.resumen) : null;
            return (
              <li key={f.id} className={cn("flex items-start gap-3 p-3", !f.activa && "opacity-60")}>
                <Icono className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setFicha(f)}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate font-medium hover:underline">{f.titulo}</span>
                    {etq && <Badge variant="outline" className={cn("text-[11px]", etq.clase)}>{etq.texto}</Badge>}
                    {f.descuento_pct > 0 && <Badge variant="outline" className="text-[11px]">−{f.descuento_pct.toLocaleString("es-ES")} %</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[ETIQUETA_TIPO[f.tipo], f.proveedor, formatoFecha(f.fecha_documento),
                      f.vigente_hasta ? `hasta ${formatoFecha(f.vigente_hasta)}` : null,
                      f.tipo === "tarifa" ? `${f.lineas_leidas} artículos, ${f.lineas_casadas} que compras` : null]
                      .filter(Boolean).join(" · ")}
                  </p>
                  {ahorroF && (
                    <p className={cn("mt-0.5 text-xs", (f.resumen?.ahorro_anual_interesa ?? 0) > 0 ? "text-emerald-700" : "text-muted-foreground")}>
                      {ahorroF}
                    </p>
                  )}
                  {f.tipo === "tarifa" && !f.resumen && f.lineas_casadas > 0 && (
                    <p className="mt-0.5 text-xs text-muted-foreground">Se compara esta noche con lo que pagas</p>
                  )}
                </button>
                {puedeEditar && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Opciones de ${f.titulo}`}>
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setFicha(f)}><Pencil className="mr-2 h-4 w-4" />Ver y editar</DropdownMenuItem>
                      {f.tipo === "tarifa" && (
                        <DropdownMenuItem disabled={recomparar.isPending} onClick={() => recomparar.mutate(f.id)}>
                          <RefreshCw className="mr-2 h-4 w-4" />Actualizar comparación
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onClick={() => actualizar.mutate({ id: f.id, cambios: { activa: !f.activa } })}>
                        {f.activa ? <><Archive className="mr-2 h-4 w-4" />Archivar</> : <><ArchiveRestore className="mr-2 h-4 w-4" />Volver a usar</>}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-destructive" onClick={() => setBorrar(f)}>
                        <Trash2 className="mr-2 h-4 w-4" />Borrar
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <SubirConocimientoDialog tipo={subir} onClose={() => setSubir(null)} />
      <FichaConocimientoDialog fuente={ficha} puedeEditar={puedeEditar} onClose={() => setFicha(null)} />
      <AlertDialog open={!!borrar} onOpenChange={(o) => !o && setBorrar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Borrar «{borrar?.titulo}»?</AlertDialogTitle>
            <AlertDialogDescription>
              El chat dejará de tenerla en cuenta y no se puede deshacer. Si solo ya no vale, mejor «Archivar».
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (borrar) borrarM.mutate(borrar.id); setBorrar(null); }}
            >
              Borrar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
