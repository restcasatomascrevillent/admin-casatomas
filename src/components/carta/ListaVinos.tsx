import { useState, useEffect, useMemo, useRef } from "react";
import { Award, Wine, Eye, EyeOff, Move, Info, MapPinOff } from "lucide-react";
import { Vino, useVinos } from "@/hooks/useVinos";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FotoExpandidaToggle } from "./FotoExpandidaToggle";
import { FotoEnWebToggle } from "./FotoEnWebToggle";
import { toast } from "sonner";
import { etiquetaAlergeno, parseAlergenos } from "@/lib/alergenos";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VisibilidadToggles } from "./VisibilidadToggles";
import { EditarVinoModal } from "./EditarVinoModal";
import { ImagePositionSelector } from "../gestion-web/ImagePositionSelector";
import { AccionesTarjeta, EstadoLectura, EtiquetaCategoria } from "./PartesTarjetaCarta";
import { lineaFotoEnWeb, lineaFotoExpandida } from "./estadoLectura";
import { FotoRapidaCarta, type FotoRapidaHandle } from "./FotoRapidaCarta";
import { TarjetaCartaLateral } from "./TarjetaCartaLateral";
import { cartasVino, EXPLICACION_CARTAS_VINO, textoPublicacionVino, vinoPublicado } from "./publicacionVino";
import { avisoTarjetaSinOrigen, mensajeFaltaOrigen, origenVinoClaro } from "@/lib/origen-vino";
import { ETIQUETA_ORIGEN_POR_CONFIRMAR } from "@/lib/tipos-vino";
import { usePuntuacionesParker } from "./parker/usePuntuacionesParker";
import { resumenParker } from "./parker/parker";
import { usePreciosCompraVinos } from "./usePreciosCompraVinos";
import { PrecioCompraVino } from "./PrecioCompraVino";
import { agruparPorFamilia } from "@/lib/familias-vino";
import { useListaProgresiva } from "@/hooks/useListaProgresiva";

// Aspect ratio de la tarjeta (ancho/alto) para el modo colapsado h-40
const CARTA_CARD_ASPECT_RATIO = 300 / 160;

interface ListaVinosProps {
  vinos: Vino[];
  /**
   * Solo «Ver» en la carta, sin «Editar» (06/11/2026): sin interruptores ni botones
   * (Foto, Editar, Eliminar, posición de la foto); en qué carta sale se lee en texto.
   */
  soloLectura?: boolean;
  /**
   * Agrupar por bodega/familia (17/12/2026): una cabecera por familia («Pago de Carraovejas»,
   * «Vega Sicilia»…) y, al final, «Resto de vinos». Sin esto, la lista tal como llega (por tipo).
   */
  agruparPorBodega?: boolean;
}

/**
 * Vino sin origen claro (sin país o región, o con la categoría «… — ORIGEN
 * PENDIENTE»): no se puede publicar hasta completarlo (04/11/2026).
 */
function EtiquetaOrigenPorConfirmar({ titulo }: { titulo: string }) {
  return (
    <Badge
      variant="outline"
      title={titulo}
      className="max-w-full gap-1 rounded-md border-amber-500/60 bg-amber-50 px-1.5 py-0 text-[11px] pointer-coarse:text-xs font-semibold leading-5 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
    >
      <MapPinOff className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{ETIQUETA_ORIGEN_POR_CONFIRMAR}</span>
    </Badge>
  );
}

export function ListaVinos({ vinos, soloLectura = false, agruparPorBodega = false }: ListaVinosProps) {
  const {
    eliminarVino,
    toggleExpanded,
    toggleFotoWeb,
    toggleRestaurante,
    toggleTouza,
    actualizarVino,
  } = useVinos();
  const parker = usePuntuacionesParker();
  // Precio de compra (última factura, con IVA): solo para quien edita la carta (25/11/2026).
  const preciosCompra = usePreciosCompraVinos(!soloLectura);
  const [vinoAEditar, setVinoAEditar] = useState<Vino | null>(null);
  const [vinoAEliminar, setVinoAEliminar] = useState<Vino | null>(null);
  const fotoRapida = useRef<FotoRapidaHandle>(null);
  const [fotoAVisualizar, setFotoAVisualizar] = useState<{ url: string; nombre: string } | null>(null);
  const [fotosOcultas, setFotosOcultas] = useState<Set<string>>(() => new Set(vinos.map(v => v.id)));
  const [posicionVino, setPosicionVino] = useState<Vino | null>(null);
  const grupos = useMemo(() => (agruparPorBodega ? agruparPorFamilia(vinos) : null), [agruparPorBodega, vinos]);
  // Se pinta por tramos (21/12/2026): con todos los vinos a la vez el móvil iba a tirones. Al
  // cambiar de filtro o de agrupación (cambia el primer vino) se vuelve al primer tramo.
  const { visibles, quedan, centinela } = useListaProgresiva(
    vinos.length,
    `${agruparPorBodega ? "bodega" : "tipo"}|${(grupos ? grupos[0]?.vinos[0]?.id : vinos[0]?.id) ?? ""}`,
  );
  const gruposVisibles = useMemo(() => {
    if (!grupos) return null;
    let libres = visibles;
    const salida: { familia: string | null; total: number; vinos: Vino[] }[] = [];
    for (const grupo of grupos) {
      if (libres <= 0) break;
      const trozo = grupo.vinos.slice(0, libres);
      libres -= trozo.length;
      salida.push({ familia: grupo.familia, total: grupo.vinos.length, vinos: trozo });
    }
    return salida;
  }, [grupos, visibles]);

  // Las fotos empiezan ocultas en el panel; solo se ocultan las tarjetas que
  // aparecen por primera vez (antes, cualquier refresco volvía a ocultarlas
  // todas, también la que se acababa de subir con «Foto»).
  const idsVistos = useRef(new Set(vinos.map((v) => v.id)));
  useEffect(() => {
    const nuevos = vinos.filter((v) => !idsVistos.current.has(v.id));
    if (nuevos.length === 0) return;
    nuevos.forEach((v) => idsVistos.current.add(v.id));
    setFotosOcultas(prev => {
      const next = new Set(prev);
      nuevos.forEach((v) => next.add(v.id));
      return next;
    });
  }, [vinos]);

  /** Tras subir una foto con «Foto», se enseña en su tarjeta. */
  const mostrarFoto = (id: string) =>
    setFotosOcultas(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });

  const toggleFotoVisible = (id: string) => {
    setFotosOcultas(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleExpanded = (vino: Vino, checked: boolean) => {
    if (!vino.imagen_url?.trim()) return;
    // El toast (y el aviso de si se ha publicado o no) lo emite el hook.
    toggleExpanded.mutate({
      id: vino.id,
      expanded: checked,
      nombre: vino.nombre ?? undefined,
    });
  };

  const handlePositionChange = (position: number) => {
    if (!posicionVino) return;
    actualizarVino.mutate(
      { id: posicionVino.id, imagen_posicion_y: position },
      {
        onSuccess: () => {
          toast.success("Posición de imagen actualizada");
        },
      }
    );
  };

  /** Tarjeta de un vino (la misma por tipo y por bodega). */
  const tarjeta = (vino: Vino) => {
    const tieneFoto = Boolean(vino.imagen_url?.trim());
    const fotoOculta = fotosOcultas.has(vino.id);
    const nombre = vino.nombre || "Vino";
    const alergenos = parseAlergenos(vino.alergenos_oficiales);
    const parkerVino = resumenParker(vino, parker.porVino(vino.id));
    const cartas = cartasVino(vino);
    const publicado = vinoPublicado(cartas);
    const origenClaro = origenVinoClaro(vino);
    const faltaOrigen = mensajeFaltaOrigen(vino);
    return (
      <TarjetaCartaLateral
        key={vino.id}
        // Sin origen claro no se atenúa: el aviso ámbar tiene que leerse bien.
        className={cn(!publicado && origenClaro && "opacity-60", !origenClaro && "border-amber-500/60")}
        foto={
          tieneFoto && !fotoOculta
            ? {
                url: vino.imagen_url!,
                alt: nombre,
                onAbrir: () => setFotoAVisualizar({ url: vino.imagen_url!, nombre }),
              }
            : null
        }
        categoria={
          origenClaro ? (
            <EtiquetaCategoria categoria={vino.categoria} />
          ) : (
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <EtiquetaOrigenPorConfirmar titulo={faltaOrigen} />
              <EtiquetaCategoria categoria={vino.categoria} />
            </div>
          )
        }
        titulo={<h3 className="font-semibold text-lg leading-tight [overflow-wrap:anywhere]">{vino.nombre}</h3>}
        controlesFoto={
          <>
            {tieneFoto && !soloLectura && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-11 w-11"
                title="Ajustar posición de imagen"
                aria-label="Ajustar posición de imagen"
                onClick={() => setPosicionVino(vino)}
              >
                <Move className="h-4 w-4" />
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-11 w-11 disabled:opacity-100"
              disabled={!tieneFoto}
              title={!tieneFoto ? "Este vino no tiene foto" : fotoOculta ? "Mostrar foto" : "Ocultar foto"}
              aria-label={!tieneFoto ? "Este vino no tiene foto" : fotoOculta ? "Mostrar foto" : "Ocultar foto"}
              onClick={() => toggleFotoVisible(vino.id)}
            >
              {fotoOculta ? <EyeOff className="h-4 w-4 text-muted-foreground" /> : <Eye className="h-4 w-4" />}
            </Button>
          </>
        }
        controles={
          soloLectura ? (
            <EstadoLectura
              lineas={[
                { texto: textoPublicacionVino(cartas), tono: publicado ? "normal" : "apagado" },
                !origenClaro && { texto: avisoTarjetaSinOrigen(vino), tono: "aviso" },
                lineaFotoExpandida(vino.imagen_url, vino.expanded),
                lineaFotoEnWeb(vino.imagen_url, vino.mostrar_foto_web),
              ]}
            />
          ) : (
            <>
              {/* Publicación: un interruptor por carta; sin origen claro no se enciende. */}
              <VisibilidadToggles
                restaurante={cartas.restaurante}
                touza={cartas.touza}
                onRestauranteChange={(checked) =>
                  toggleRestaurante.mutate({ id: vino.id, restaurante: checked, touza: cartas.touza })
                }
                onTouzaChange={(checked) =>
                  toggleTouza.mutate({ id: vino.id, touza: checked, restaurante: cartas.restaurante })
                }
                isPending={toggleRestaurante.isPending || toggleTouza.isPending}
                bloquearEncender={!origenClaro}
                nota={
                  origenClaro ? (
                    <span className={publicado ? "text-muted-foreground" : "font-medium text-destructive"}>
                      {textoPublicacionVino(cartas)}
                    </span>
                  ) : (
                    <span className="font-medium text-amber-800 dark:text-amber-300">
                      {publicado && `${textoPublicacionVino(cartas)} `}
                      {avisoTarjetaSinOrigen(vino)}
                    </span>
                  )
                }
                compact
              />
              <FotoExpandidaToggle
                imagenUrl={vino.imagen_url}
                nombre={nombre}
                expanded={vino.expanded}
                isPending={toggleExpanded.isPending}
                onChange={(checked) => handleToggleExpanded(vino, checked)}
              />
              <FotoEnWebToggle
                imagenUrl={vino.imagen_url}
                nombre={nombre}
                mostrar={vino.mostrar_foto_web}
                isPending={toggleFotoWeb.isPending}
                onChange={(mostrar) => toggleFotoWeb.mutate({ id: vino.id, mostrar, nombre })}
              />
            </>
          )
        }
        info={
          <>
            {vino.descripcion && (
              <p className="text-sm text-muted-foreground line-clamp-2">{vino.descripcion}</p>
            )}
            {vino.ingredientes && (
              <p className="text-sm text-muted-foreground line-clamp-2">
                <span className="font-medium text-foreground/80">Ingredientes:</span> {vino.ingredientes}
              </p>
            )}

            {/* Origen */}
            {(vino.denominacion_origen || vino.ubicacion_region || vino.ubicacion_pais) && (
              <p className="text-xs text-muted-foreground">
                {[vino.denominacion_origen, vino.ubicacion_region, vino.ubicacion_pais]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}

            {/* Precio, la copa y la puntuación Parker (04/11/2026). Desde el 08/11/2026 el
                icono «RP» es la puntuación que enseña la web (verificada y de la añada que se
                sirve); si falta algo (añada, revisión…) sale un aviso en ámbar o gris. */}
            <div className="flex flex-wrap items-end justify-between gap-2 pt-2 border-t">
              <div className="flex items-baseline gap-1">
                <span className="text-2xl font-bold text-primary">
                  {vino.precio_eur ? `${vino.precio_eur.toFixed(2)}` : "—"}
                </span>
                <span className="text-lg font-medium text-primary">€</span>
              </div>
              {(vino.copeo || parkerVino.tipo !== "sin_datos") && (
                <div className="flex flex-wrap items-center gap-1">
                  {vino.copeo && (
                    <Badge variant="secondary" className="gap-1 px-1.5 py-0 text-xs" title="Se sirve por copas">
                      <Wine className="h-3 w-3" aria-hidden="true" />
                      {vino.precio_copa_eur ? `Copa ${vino.precio_copa_eur.toFixed(2)} €` : "Copa"}
                    </Badge>
                  )}
                  {parkerVino.tipo === "publicada" ? (
                    <Badge variant="outline" className="gap-1 px-1.5 py-0 text-xs" title={parkerVino.detalle}>
                      <Award className="h-3 w-3" aria-hidden="true" />
                      {parkerVino.texto}
                    </Badge>
                  ) : parkerVino.tipo !== "sin_datos" ? (
                    <Badge
                      variant="outline"
                      className={cn(
                        "gap-1 px-1.5 py-0 text-xs font-normal",
                        parkerVino.tipo === "revision" || parkerVino.tipo === "falta_anada"
                          ? "border-amber-500/60 text-amber-800 dark:text-amber-300"
                          : "text-muted-foreground",
                      )}
                      title={parkerVino.detalle}
                      data-testid="parker-aviso"
                    >
                      <Award className="h-3 w-3" aria-hidden="true" />
                      {parkerVino.texto}
                    </Badge>
                  ) : null}
                </div>
              )}
              {!soloLectura && preciosCompra.has(vino.id) && (
                <PrecioCompraVino precio={preciosCompra.get(vino.id)!} precioCarta={vino.precio_eur} />
              )}
            </div>
          </>
        }
        infoExtra={
          <>
            {alergenos.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-2 border-t">
                {alergenos.map((alergeno) => (
                  <Badge key={alergeno} variant="outline" className="text-xs py-0 px-1.5">
                    {etiquetaAlergeno(alergeno)}
                  </Badge>
                ))}
              </div>
            )}

            {vino.alergenos_notas && (
              <p className="text-xs text-muted-foreground italic pt-2 border-t">
                {vino.alergenos_notas}
              </p>
            )}
          </>
        }
        acciones={
          soloLectura ? null : (
            <AccionesTarjeta
              nombre={vino.nombre}
              tieneFoto={tieneFoto}
              onFoto={() => fotoRapida.current?.abrir(vino)}
              onEditar={() => setVinoAEditar(vino)}
              onEliminar={() => setVinoAEliminar(vino)}
            />
          )
        }
      />
    );
  };

  if (vinos.length === 0) {
    return (
      <div className="flex items-center justify-center h-40 border-2 border-dashed rounded-lg">
        <div className="text-center">
          <Wine className="mx-auto h-12 w-12 text-muted-foreground" />
          <p className="mt-2 text-sm text-muted-foreground">
            No hay vinos en esta categoría. Haz clic en "Añadir" para comenzar.
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Qué hace cada interruptor (04/11/2026, dueño: «pon una explicación breve»). Sin interruptores, sobra. */}
      {!soloLectura && (
        <p className="mb-3 flex items-start gap-2 rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{EXPLICACION_CARTAS_VINO}</span>
        </p>
      )}
      {gruposVisibles ? (
        <div className="space-y-6" data-testid="vinos-por-bodega">
          {gruposVisibles.map((grupo) => (
            <section key={grupo.familia ?? "resto"} aria-label={grupo.familia ?? "Resto de vinos"} data-testid="grupo-bodega">
              <h3 className="mb-2 flex items-baseline gap-2 border-b pb-1 text-base font-semibold">
                {grupo.familia ?? "Resto de vinos"}
                <span className="text-sm font-normal text-muted-foreground">
                  {grupo.total} {grupo.total === 1 ? "vino" : "vinos"}
                  {grupo.familia === null && " · cada uno de una bodega distinta"}
                </span>
              </h3>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{grupo.vinos.map(tarjeta)}</div>
            </section>
          ))}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{vinos.slice(0, visibles).map(tarjeta)}</div>
      )}
      {quedan > 0 && (
        <div ref={centinela} className="py-4 text-center text-sm text-muted-foreground" data-testid="vinos-cargando-mas">
          Cargando más vinos…
        </div>
      )}

      {/* Con solo «Ver» no se monta nada de lo que escribe (borrar, foto, ficha de edición). */}
      {!soloLectura && (
        <>
          <AlertDialog open={!!vinoAEliminar} onOpenChange={(open) => !open && setVinoAEliminar(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>¿Eliminar vino?</AlertDialogTitle>
                <AlertDialogDescription>
                  Esta acción eliminará permanentemente "{vinoAEliminar?.nombre}" de la carta. Esta acción no se puede deshacer.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    if (vinoAEliminar) eliminarVino.mutate(vinoAEliminar.id);
                    setVinoAEliminar(null);
                  }}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  Eliminar
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <FotoRapidaCarta
            ref={fotoRapida}
            tipo="vino"
            bucket="vinos"
            tabla="Vinos"
            onGuardada={mostrarFoto}
            guardarUrl={(id, url) => actualizarVino.mutateAsync({ id, imagen_url: url })}
            quitarFoto={(id) => actualizarVino.mutateAsync({ id, imagen_url: null, expanded: false })}
          />

          <EditarVinoModal
            open={!!vinoAEditar}
            onOpenChange={(open) => {
              if (!open) setVinoAEditar(null);
            }}
            vino={vinoAEditar}
          />
        </>
      )}

      <Dialog
        open={!!fotoAVisualizar}
        onOpenChange={(open) => {
          if (!open) setFotoAVisualizar(null);
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{fotoAVisualizar?.nombre || "Foto"}</DialogTitle>
          </DialogHeader>
          {fotoAVisualizar && (
            <img
              src={fotoAVisualizar.url}
              alt={fotoAVisualizar.nombre}
              className="max-h-[75dvh] w-full rounded-md object-contain"
            />
          )}
        </DialogContent>
      </Dialog>

      {!soloLectura && posicionVino && posicionVino.imagen_url && (
        <ImagePositionSelector
          open={!!posicionVino}
          onOpenChange={(open) => {
            if (!open) setPosicionVino(null);
          }}
          imageUrl={posicionVino.imagen_url}
          currentPosition={posicionVino.imagen_posicion_y ?? 50}
          onPositionChange={handlePositionChange}
          aspectRatio={CARTA_CARD_ASPECT_RATIO}
        />
      )}
    </>
  );
}
