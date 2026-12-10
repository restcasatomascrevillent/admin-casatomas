import { lazy, Suspense, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { format, subDays } from "date-fns";
import { BarChart3, FileBarChart2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SuperAdminLayout } from "@/components/SuperAdminLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PestanasPagina } from "@/components/panel/PestanasPagina";
import { EstadoErrorCarga } from "@/components/EstadoErrorCarga";
import {
  useEstadoSyncTrafico,
  useFdtMes,
  useSerieTrafico,
  useTendenciaTrafico,
  type FiltroProyecto,
} from "@/hooks/useTraficoWeb";
import { FiltrosTrafico } from "@/components/trafico-web/FiltrosTrafico";
import { resumirSerie, type RangoDias } from "@/components/trafico-web/calculos";
import { AvisosTrafico } from "@/components/trafico-web/AvisosTrafico";
import { KpisTrafico } from "@/components/trafico-web/KpisTrafico";
import { GraficoSerieVisitas } from "@/components/trafico-web/GraficoSerieVisitas";
import { TablaAnomalias } from "@/components/trafico-web/TablaAnomalias";
import { FdtMes } from "@/components/trafico-web/FdtMes";
import { TopPaginas } from "@/components/trafico-web/TopPaginas";
import { Desgloses } from "@/components/trafico-web/Desgloses";
import { EditorPesoPaginas } from "@/components/trafico-web/EditorPesoPaginas";
import { useAlturaDisponible } from "@/hooks/useAlturaDisponible";
import { SeccionComportamiento } from "@/components/trafico-web/comportamiento/SeccionComportamiento";

// Informe mensual en diapositivas (y su PDF): solo se descarga al abrirlo.
const InformeTraficoDialog = lazy(() => import("@/components/trafico-web/informe/InformeTraficoDialog"));

const ISO = "yyyy-MM-dd";

/** Suelo (px) del alto de la página: por debajo deja de encoger y vuelve el scroll de página. */
const ALTURA_MINIMA_TRAFICO = 360;

/** Pestañas de la página (10/12/2026, «sin scroll ni vertical ni lateral»): un bloque cada vez, del alto de la pantalla. */
const VISTAS = ["visitas", "anomalias", "transferencia", "paginas", "desglose", "comportamiento"] as const;
type Vista = (typeof VISTAS)[number];
const esVista = (v: string | null): v is Vista => VISTAS.includes(v as Vista);

function EstadoVacio() {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
        <div className="rounded-full bg-muted p-3">
          <BarChart3 className="h-6 w-6 text-muted-foreground" aria-hidden />
        </div>
        <p className="font-medium">Aún no hay datos: la primera sincronización se ejecuta a las 03:30 UTC</p>
        <p className="max-w-md text-sm text-muted-foreground">
          Cada noche se copian las visitas del día anterior desde Vercel Web Analytics. En cuanto llegue la primera
          sincronización aparecerán aquí las gráficas, la tendencia y la estimación de transferencia.
        </p>
      </CardContent>
    </Card>
  );
}

function CargandoPagina() {
  return (
    <div className="flex h-full flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[72px]" />
        ))}
      </div>
      <Skeleton className="min-h-[200px] flex-1" />
    </div>
  );
}

export default function TraficoWeb() {
  const [proyecto, setProyecto] = useState<FiltroProyecto>("ambos");
  const [dias, setDias] = useState<RangoDias>(30);
  const [informeAbierto, setInformeAbierto] = useState(false);
  // La pestaña va en la URL (`?vista=paginas`) para volver a ella al recargar.
  const [params, setParams] = useSearchParams();
  const vistaUrl = params.get("vista");
  const vistaPedida: Vista = esVista(vistaUrl) ? vistaUrl : "visitas";
  // Comportamiento solo existe para la web de Casa Tomás (es la única con el rastreador).
  const vista: Vista = vistaPedida === "comportamiento" && proyecto === "touza-restaurant-website" ? "visitas" : vistaPedida;
  const cambiarVista = (v: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v === "visitas") n.delete("vista");
        else n.set("vista", v);
        return n;
      },
      { replace: true },
    );

  // Fechas en calendario local; la RPC trabaja con días cerrados (< hoy).
  const hoyStr = format(new Date(), ISO);
  const { hoy, desde, hasta, desdeAnterior } = useMemo(() => {
    const base = new Date(`${hoyStr}T00:00:00`);
    return {
      hoy: hoyStr,
      hasta: format(subDays(base, 1), ISO),
      desde: format(subDays(base, dias), ISO),
      // Se pide también el periodo anterior (misma duración) para el Δ% del KPI.
      desdeAnterior: format(subDays(base, 2 * dias), ISO),
    };
  }, [hoyStr, dias]);

  const serieQ = useSerieTrafico(proyecto, desdeAnterior, hasta);
  const tendenciaQ = useTendenciaTrafico(proyecto, dias);
  const fdtQ = useFdtMes();
  const syncQ = useEstadoSyncTrafico();

  const { serieActual, actual, anterior } = useMemo(() => {
    const filas = serieQ.data ?? [];
    const act = filas.filter((f) => f.fecha >= desde);
    const ant = filas.filter((f) => f.fecha < desde);
    return { serieActual: act, actual: resumirSerie(act), anterior: resumirSerie(ant) };
  }, [serieQ.data, desde]);

  const sinDatos = serieQ.isSuccess && actual.diasConDato === 0 && anterior.diasConDato === 0;

  // Alto de la pantalla (reglas del dueño, 2026-10-07 y 10/12/2026: «NO quiero scroll ni vertical ni lateral en
  // Tráfico web»). Filtros, KPIs y pestañas fijos arriba; debajo, UN bloque cada vez (visitas, anomalías,
  // transferencia, páginas, desglose, comportamiento) que ocupa justo el alto que queda. Las tablas largas se
  // parten en páginas de las filas que caben (`usePaginaQueCabe`). Sin medida (jsdom, primer pintado) cae al
  // layout de siempre, con scroll de página; en el móvil, si un bloque no cabe, hace scroll solo esa región.
  const [raiz, setRaiz] = useState<HTMLDivElement | null>(null);
  const alto = useAlturaDisponible(raiz, ALTURA_MINIMA_TRAFICO);
  const kpisListos = !serieQ.isError && !serieQ.isLoading && !sinDatos;
  const nAnomalias = serieActual.filter((f) => f.es_anomalia === true).length;

  const pestanas = [
    { valor: "visitas", etiqueta: "Visitas" },
    { valor: "anomalias", etiqueta: "Anomalías", contador: nAnomalias, tonoContador: "rojo" as const, etiquetaContador: `${nAnomalias} anomalías` },
    { valor: "transferencia", etiqueta: "Transferencia" },
    { valor: "paginas", etiqueta: "Páginas" },
    { valor: "desglose", etiqueta: "Desglose" },
    ...(proyecto !== "touza-restaurant-website" ? [{ valor: "comportamiento", etiqueta: "Comportamiento" }] : []),
  ];

  const contenidoVista = () => {
    switch (vista) {
      case "anomalias":
        return <TablaAnomalias serie={serieActual} />;
      case "transferencia":
        return fdtQ.isError ? (
          <EstadoErrorCarga titulo="la estimación de transferencia" error={fdtQ.error} onReintentar={() => fdtQ.refetch()} />
        ) : fdtQ.isLoading ? (
          <Skeleton className="h-[320px]" />
        ) : (
          <FdtMes filas={fdtQ.data ?? []} proyectoSeleccionado={proyecto === "ambos" ? null : proyecto} />
        );
      case "paginas":
        return <TopPaginas proyecto={proyecto} desde={desde} hasta={hasta} />;
      case "desglose":
        return <Desgloses proyecto={proyecto} desde={desde} hasta={hasta} />;
      case "comportamiento":
        // Comportamiento (eventos propios con consentimiento, Super Admin › Logs): mismo periodo y mismas
        // definiciones que Logs › Estadísticas.
        return <SeccionComportamiento desde={desde} hasta={hasta} />;
      default:
        return (
          <div className="flex h-full min-h-0 flex-col gap-3">
            <AvisosTrafico proyecto={proyecto} estados={syncQ.data} diasConDato={actual.diasConDato} mostrarUltimoSync={false} />
            {tendenciaQ.isError && (
              <EstadoErrorCarga titulo="la tendencia" error={tendenciaQ.error} onReintentar={() => tendenciaQ.refetch()} />
            )}
            <div className="min-h-0 flex-1">
              <GraficoSerieVisitas serie={serieActual} tendencia={tendenciaQ.data} hoy={hoy} />
            </div>
          </div>
        );
    }
  };

  return (
    <SuperAdminLayout>
      <div ref={setRaiz} className="flex min-w-0 flex-col gap-3" style={alto ? { height: alto } : undefined}>
        {/* Sin título "Tráfico web" (2026-09-25): ya lo dice la pestaña activa del menú lateral. Filtros a la izquierda y
            las dos acciones a la derecha, en una sola fila; el origen de los datos (Vercel Web Analytics, con estimación
            de la transferencia) y la hora del último sync van en la línea discreta de debajo de las cifras. */}
        {/* En el móvil: web y acciones (solo icono) en una fila y el periodo debajo; desde `sm`, todo en una fila. */}
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
          <FiltrosTrafico proyecto={proyecto} onProyectoChange={setProyecto} dias={dias} onDiasChange={setDias} />
          <div className="order-2 flex shrink-0 items-center gap-1 sm:order-3 sm:gap-2">
            <Button variant="outline" className="h-11 gap-2 px-3 sm:px-4" onClick={() => setInformeAbierto(true)}>
              <FileBarChart2 className="h-4 w-4" aria-hidden />
              <span className="sr-only sm:not-sr-only">Generar informe</span>
            </Button>
            <EditorPesoPaginas />
          </div>
        </div>

        {/* KPIs fijos bajo los filtros. Mientras cargan, su esqueleto va en la región (CargandoPagina). */}
        {kpisListos && (
          <div className="shrink-0">
            <KpisTrafico
              actual={actual}
              anterior={anterior}
              tendencia={tendenciaQ.data}
              dias={dias}
              proyecto={proyecto}
              estadosSync={syncQ.data}
            />
          </div>
        )}

        {kpisListos && (
          <>
            {/* En el móvil, un desplegable (una fila) en vez de tres filas de pestañas. */}
            <Select value={vista} onValueChange={cambiarVista}>
              <SelectTrigger aria-label="Qué ver" className="h-11 shrink-0 sm:hidden">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pestanas.map((p) => (
                  <SelectItem key={p.valor} value={p.valor}>
                    {p.etiqueta}
                    {p.contador ? ` (${p.contador})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Tabs value={vista} onValueChange={cambiarVista} className="hidden shrink-0 sm:block">
              <PestanasPagina pestanas={pestanas} />
            </Tabs>
          </>
        )}

        {/* Región del bloque elegido. `overflow-y-auto` solo es la red del móvil: en tablet y escritorio cada
            bloque cabe en el alto que le toca. */}
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
          {serieQ.isError ? (
            <EstadoErrorCarga titulo="las visitas" error={serieQ.error} onReintentar={() => serieQ.refetch()} />
          ) : serieQ.isLoading ? (
            <CargandoPagina />
          ) : sinDatos ? (
            <div className="space-y-5">
              <AvisosTrafico proyecto={proyecto} estados={syncQ.data} diasConDato={0} />
              <EstadoVacio />
            </div>
          ) : (
            <div className="h-full min-h-0" data-testid={`vista-${vista}`}>
              {contenidoVista()}
            </div>
          )}
        </div>
      </div>
      {informeAbierto && (
        <Suspense fallback={null}>
          <InformeTraficoDialog abierto={informeAbierto} onAbiertoChange={setInformeAbierto} />
        </Suspense>
      )}
    </SuperAdminLayout>
  );
}
