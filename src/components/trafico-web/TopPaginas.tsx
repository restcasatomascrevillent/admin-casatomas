import { useState } from "react";
import { FileText } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { SelectorSubrayado } from "@/components/panel/SelectorSubrayado";
import { EstadoErrorCarga } from "@/components/EstadoErrorCarga";
import { cn } from "@/lib/utils";
import {
  NOMBRE_PROYECTO,
  useTopPaginas,
  type FiltroProyecto,
  type OrdenTopPaginas,
  type ProyectoTrafico,
} from "@/hooks/useTraficoWeb";
import { usePaginaQueCabe } from "@/hooks/usePaginaQueCabe";
import { esNulo, fmtBytes, fmtNumero, fmtPct } from "./formato";
import { Paginador } from "./Paginador";

interface TopPaginasProps {
  proyecto: FiltroProyecto;
  desde: string;
  hasta: string;
}

const ORDENES: { valor: OrdenTopPaginas; etiqueta: string }[] = [
  { valor: "visitas", etiqueta: "Por visitas" },
  { valor: "bytes", etiqueta: "Por transferencia" },
];

export function TopPaginas({ proyecto, desde, hasta }: TopPaginasProps) {
  const [orden, setOrden] = useState<OrdenTopPaginas>("visitas");
  const { data, isLoading, isError, error, refetch } = useTopPaginas(proyecto, desde, hasta, orden);
  const mostrarProyecto = proyecto === "ambos";
  // La columna por la que se ordena se lee en el color del texto; las demás, en gris.
  const tonoVisitas = orden === "visitas" ? "text-foreground" : "text-muted-foreground";
  const tonoBytes = orden === "bytes" ? "text-foreground" : "text-muted-foreground";
  // Sin scroll (10/12/2026): la tabla enseña las filas que caben y el resto va en páginas.
  const [caja, setCaja] = useState<HTMLDivElement | null>(null);
  const { visibles, pagina, paginas, setPagina } = usePaginaQueCabe(data ?? [], caja);

  if (isError) return <EstadoErrorCarga titulo="las páginas más vistas" error={error} onReintentar={() => refetch()} />;

  return (
    <Card variante="plana" className="flex h-full min-h-0 flex-col">
      <CardHeader className="shrink-0 px-0 pb-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <CardTitle className="flex items-center gap-2 text-sm font-medium sm:text-base">
            <FileText className="h-4 w-4 text-muted-foreground" aria-hidden />
            Páginas
            <Paginador pagina={pagina} paginas={paginas} onCambio={setPagina} etiqueta="las páginas más vistas" />
          </CardTitle>
          <SelectorSubrayado
            aria-label="Ordenar páginas"
            valor={orden}
            onCambio={(v) => setOrden(v as OrdenTopPaginas)}
            opciones={ORDENES}
            className="-mr-3"
          />
        </div>
        <CardDescription className="text-xs">
          Transferencia = ESTIMACIÓN (visitas × peso de la página, o el peso medio de la web si no tiene uno propio).
        </CardDescription>
      </CardHeader>
      <CardContent ref={setCaja} className="min-h-0 flex-1 overflow-hidden px-0">
        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : !data || data.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Sin datos de páginas en este periodo.</p>
        ) : (
          <div>
            <Table className="table-fixed [&_td]:px-2 [&_td]:py-2 [&_th]:h-9 [&_th]:px-2 [&_th]:text-xs">
              <TableHeader data-cabecera>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Ruta</TableHead>
                  <TableHead className={cn("w-[72px] text-right", orden === "visitas" && "text-foreground")}>Visitas</TableHead>
                  <TableHead className="hidden w-[84px] text-right sm:table-cell">% visitas</TableHead>
                  <TableHead className={cn("w-[92px] whitespace-nowrap text-right sm:w-[128px]", orden === "bytes" && "text-foreground")}>
                    <span className="sm:hidden">Transf.</span>
                    <span className="hidden sm:inline">Transf. estimada</span>
                  </TableHead>
                  <TableHead className="hidden w-[84px] text-right sm:table-cell">% transf.</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibles.map((f) => {
                  const pctBarra = orden === "bytes" ? f.pct_bytes : f.pct_visitas;
                  return (
                    <TableRow key={`${f.proyecto}|${f.ruta}`} data-fila>
                      <TableCell>
                        <div className="flex min-w-0 items-baseline gap-2">
                          <span className="truncate font-mono text-xs" title={f.ruta}>
                            {f.ruta}
                          </span>
                          {mostrarProyecto && (
                            <span className="shrink-0 text-[11px] text-muted-foreground pointer-coarse:text-xs">
                              {NOMBRE_PROYECTO[f.proyecto as ProyectoTrafico] ?? f.proyecto}
                            </span>
                          )}
                        </div>
                        {!esNulo(pctBarra) && (
                          <div className="mt-1.5 h-1 w-full rounded-full bg-muted/70" aria-hidden>
                            <div
                              className="h-1 rounded-full"
                              style={{ width: `${Math.min(100, pctBarra)}%`, background: "var(--viz-1)" }}
                            />
                          </div>
                        )}
                      </TableCell>
                      <TableCell className={cn("text-right tabular-nums", tonoVisitas, orden === "visitas" && "font-medium")}>
                        {fmtNumero(f.visitas)}
                      </TableCell>
                      <TableCell className={cn("hidden text-right tabular-nums sm:table-cell", tonoVisitas)}>{fmtPct(f.pct_visitas)}</TableCell>
                      <TableCell className={cn("whitespace-nowrap text-right tabular-nums", tonoBytes, orden === "bytes" && "font-medium")}>
                        {fmtBytes(f.bytes_estimados)}
                      </TableCell>
                      <TableCell className={cn("hidden text-right tabular-nums sm:table-cell", tonoBytes)}>{fmtPct(f.pct_bytes)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
