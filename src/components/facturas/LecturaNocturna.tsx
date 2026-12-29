import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, Loader2, MoonStar, RotateCcw, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUsuarioIdOpcional } from "@/hooks/useAuth";
import { usePermisosFacturas } from "@/hooks/usePermisosFacturas";
import { POSICION_AVISOS } from "@/lib/facturas/colaSubida";
import { descartarTrabajo, reintentarTrabajo } from "@/lib/facturas/documentoLargo";
import {
  agruparNocturnos,
  CLAVE_LECTURA_NOCTURNA,
  leerLecturaNocturna,
  situacion,
  textoNocturno,
  type TrabajoNocturno,
} from "@/lib/facturas/lecturaNocturna";

/** Con más documentos que estos, la lista empieza plegada. */
const MAX_A_LA_VISTA = 4;

/**
 * Pestaña «Cargar» · lectura nocturna (28/12/2026, petición del dueño): lo que
 * se sube ya no se lee al momento, espera a la tanda de las 03:00. Aquí se ve
 * lo que está esperando (y se puede quitar), lo que se está leyendo esta noche
 * y lo que no se pudo leer, con el motivo que dio Claude. Quien consulta
 * Facturas ve lo de todos; quien solo sube, lo suyo. No pinta nada si no hay.
 */
export function LecturaNocturna() {
  const queryClient = useQueryClient();
  const usuarioId = useUsuarioIdOpcional();
  const permisos = usePermisosFacturas();
  const soloLoMio = !permisos.consultar;
  const [abierta, setAbierta] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const { data = [] } = useQuery({
    queryKey: [CLAVE_LECTURA_NOCTURNA, soloLoMio ? usuarioId : "todos"],
    queryFn: () => leerLecturaNocturna(soloLoMio ? usuarioId : null),
    enabled: !!usuarioId && !permisos.cargando,
    refetchInterval: 60_000,
    staleTime: 10_000,
  });
  const { esperando, enMarcha, fallidos } = agruparNocturnos(data);
  const cola = [...enMarcha, ...esperando];
  if (cola.length === 0 && fallidos.length === 0) return null;

  const refrescar = () => queryClient.invalidateQueries({ queryKey: [CLAVE_LECTURA_NOCTURNA] });
  const accion = async (t: TrabajoNocturno, que: "quitar" | "reintentar") => {
    setOcupado(t.id);
    try {
      const r = que === "quitar" ? await descartarTrabajo(t.id) : await reintentarTrabajo(t.id);
      if (!r.ok) {
        toast.error(que === "quitar" ? `No se ha quitado ${t.nombre_original}` : `No se ha podido reintentar ${t.nombre_original}`, {
          description: r.motivo ?? "Inténtalo de nuevo en un momento.",
          position: POSICION_AVISOS,
        });
      } else if (que === "reintentar") {
        toast.success("Leyéndolo ahora", { description: t.nombre_original, position: POSICION_AVISOS });
        queryClient.invalidateQueries({ queryKey: ["ocr_trabajos_en_curso"] });
      }
    } finally {
      setOcupado(null);
      void refrescar();
    }
  };

  const plegable = cola.length > MAX_A_LA_VISTA;
  const visibles = plegable && !abierta ? [] : cola;
  const titulo =
    esperando.length > 0 && enMarcha.length === 0
      ? `${esperando.length} ${esperando.length === 1 ? "documento se leerá" : "documentos se leerán"} esta madrugada (03:00)`
      : enMarcha.length > 0 && esperando.length === 0
        ? `Leyendo la tanda de esta noche: ${enMarcha.length === 1 ? "queda 1 documento" : `quedan ${enMarcha.length} documentos`}`
        : `Lectura de madrugada: ${enMarcha.length} en la tanda de esta noche y ${esperando.length} para la próxima`;

  return (
    <section className="shrink-0 space-y-3" aria-label="Lectura de madrugada" data-testid="lectura-nocturna">
      {cola.length > 0 && (
        <div className="rounded-lg border bg-muted/40 p-3">
          <div className="flex items-start gap-2">
            <MoonStar className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{titulo}</p>
              <p className="text-xs text-muted-foreground">
                Las facturas y albaranes se leen de madrugada, de uno en uno, para no frenar el panel. Mañana los tendrás en Compras.
              </p>
            </div>
            {plegable && (
              <Button
                type="button"
                variant="ghost"
                className="h-11 shrink-0 gap-1 px-3 text-sm"
                onClick={() => setAbierta((v) => !v)}
                aria-expanded={abierta}
              >
                {abierta ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
                {abierta ? "Ocultar" : "Ver lista"}
              </Button>
            )}
          </div>
          {visibles.length > 0 && (
            <ul className="mt-2 max-h-56 divide-y overflow-y-auto overscroll-contain">
              {visibles.map((t) => (
                <li key={t.id} className="flex items-center gap-2 py-1.5" data-situacion={situacion(t) ?? ""}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{t.nombre_original}</p>
                    <p className="text-xs text-muted-foreground">{textoNocturno(t)}</p>
                  </div>
                  {t.estado === "programado" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11 shrink-0 text-muted-foreground hover:text-foreground"
                      disabled={ocupado === t.id}
                      onClick={() => void accion(t, "quitar")}
                      aria-label={`Quitar ${t.nombre_original} de la lectura de madrugada`}
                      title="Quitar (no se leerá)"
                    >
                      {ocupado === t.id ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <X className="h-4 w-4" aria-hidden="true" />}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {fallidos.length > 0 && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <XCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            {fallidos.length === 1 ? "1 documento no se pudo leer de madrugada" : `${fallidos.length} documentos no se pudieron leer de madrugada`}
          </p>
          <ul className="mt-1 max-h-56 divide-y overflow-y-auto overscroll-contain">
            {fallidos.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-x-2 py-1.5" data-situacion="fallido">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="truncate text-sm">{t.nombre_original}</p>
                  <p className="break-words text-xs text-muted-foreground">{textoNocturno(t)}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-11 shrink-0 gap-1.5 px-3 text-muted-foreground hover:text-foreground"
                  disabled={ocupado === t.id}
                  onClick={() => void accion(t, "reintentar")}
                  aria-label={`Reintentar ahora ${t.nombre_original}`}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Reintentar ahora
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 shrink-0 text-muted-foreground hover:text-foreground"
                  disabled={ocupado === t.id}
                  onClick={() => void accion(t, "quitar")}
                  aria-label={`Quitar ${t.nombre_original}`}
                  title="Quitar de la lista"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
