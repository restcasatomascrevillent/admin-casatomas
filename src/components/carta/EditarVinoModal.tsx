import { useEffect, useRef, useState } from "react";
import { EnlaceAbrirEnDrive } from "./EnlaceAbrirEnDrive";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { nombreCarta, descripcionCarta } from "@/lib/limites-carta";
import { categoriasConOrigen, categoriaVino, mensajeFaltaOrigen, origenVinoClaro, paisVino, regionVino } from "@/lib/origen-vino";
import { Camera, Loader2, Sparkles, Undo2, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormLabel,
} from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { borrarFotoSiNoSeUsa } from "@/lib/storage-carta";
import { Vino, useVinos } from "@/hooks/useVinos";
import { toast } from "sonner";
import { CamposVino } from "./CamposVino";
import { esFotoCarta, rutaOriginalDesdeCarta } from "./fotoCartaVino";
import { obtenerOriginalFoto } from "./originalDrive";
import { rutaEnBucket, subirFotoCarta } from "./subirFotoCarta";
import { useRecorteVino } from "./recorte/useRecorteVino";
import { aceptarFotoCarta } from "./recorte/fotoYaRecortada";
import { PegarFotoRecortada } from "./recorte/PegarFotoRecortada";
import { SelectorFotoCarta } from "./recorte/SelectorFotoCarta";
import { trasGuardarFotoCarta } from "./recorte/avisoGuardadoSinFondo";
import { noCerrarAlTocarFuera } from "./dialogoCarta";
import { esquemaPrecioCarta, precioParaCampo } from "./precioCarta";
import { BotonCambiarFondo } from "./recorte/BotonCambiarFondo";
import { ACCEPT_FOTO, mensajeErrorStorage } from "@/lib/validarFoto";
import { useLecturaEtiquetaVino } from "./lecturaEtiquetaVino";
import { PistaPrecioVino } from "./PistaPrecioVino";
import { CamposCopaParker } from "./CamposCopaParker";
import { camposCopaParker, cambiosCopaParker, copaParkerParaCampos, COPA_PARKER_VACIO, exigirPrecioCopa } from "./copaParker";
import { PanelParker } from "./parker/PanelParker";
import { useBusquedaParker } from "./parker/useBusquedaParker";
import { usePuntuacionesParker } from "./parker/usePuntuacionesParker";
import { EtiquetaFotoWeb, NotaFotoWeb } from "./EtiquetaFotoWeb";
import { estadoFotoWebVino } from "./fotoEnWeb";

// Origen obligatorio también al editar (04/11/2026): país, región y categoría
// con denominación. Un vino de «… — ORIGEN PENDIENTE» no se guarda hasta
// elegirle la suya (así se corrigen los que quedan).
// Copa y añada que se sirve: ver copaParker.ts. Parker (08/11/2026): las
// puntuaciones con fuente se ven, confirman, buscan y añaden aquí mismo
// (parker/PanelParker.tsx); se guardan al momento, aparte del formulario.
const formSchema = z
  .object({
    nombre: nombreCarta,
    categoria: categoriaVino,
    precio_eur: esquemaPrecioCarta,
    descripcion: descripcionCarta,
    ingredientes: z.string().optional(),
    denominacion_origen: z.string().optional(),
    ubicacion_pais: paisVino,
    ubicacion_region: regionVino,
    ...camposCopaParker,
  })
  .superRefine(exigirPrecioCopa);

/**
 * Deriva el nombre de fichero en Storage a partir de la URL pública guardada.
 * Todas las subidas de esta carpeta usan `${id}.${extensión}` como nombre
 * (ver más abajo, y BebidaForm/CoctelForm/PlatoForm/VinoForm), así que basta
 * con recuperar la extensión de la URL vieja (sin el `?t=...` que se añade
 * como cache-buster al subir) para reconstruir el path a borrar.
 */
function nombreArchivoStorage(id: string, imagenUrl: string | null | undefined): string | null {
  if (!imagenUrl) return null;
  const sinQuery = imagenUrl.split("?")[0];
  const ext = sinQuery.split(".").pop();
  if (!ext) return null;
  return `${id}.${ext}`;
}

interface EditarVinoModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vino: Vino | null;
}

export function EditarVinoModal({ open, onOpenChange, vino }: EditarVinoModalProps) {
  const { actualizarVino, categorias, denominaciones, regiones, paises } = useVinos();
  // Foto nueva: recorte gratis en el navegador → sticker → foto con fondo de carta.
  const recorte = useRecorteVino();
  const { limpiar: limpiarRecorte } = recorte;
  const imageFile = recorte.archivoFinal;
  // Foto ya guardada (URL) o restaurada; la foto nueva la enseña SelectorFotoCarta.
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  // «Activa en web» solo para la foto guardada: una foto nueva aún no está en la web.
  const estadoFotoGuardada =
    vino?.imagen_url && imagePreview === vino.imagen_url ? estadoFotoWebVino(vino) : null;
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  // «Volver a la foto original»: URL a guardar en imagen_url (sin tocar Storage).
  const [urlRestaurada, setUrlRestaurada] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const form = useForm<z.input<typeof formSchema>, unknown, z.output<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      nombre: "",
      categoria: "",
      precio_eur: "",
      descripcion: "",
      ingredientes: "",
      denominacion_origen: "",
      ubicacion_pais: "",
      ubicacion_region: "",
      ...COPA_PARKER_VACIO,
    },
  });

  // Sin las categorías «… — ORIGEN PENDIENTE»: no se puede elegir ninguna.
  const categoriasValidas = categoriasConOrigen(categorias);

  // Vino ya existente: la IA NO lee sola; botón «Leer etiqueta con IA» que solo
  // rellena los campos vacíos (lecturaEtiquetaVino.ts).
  const lectura = useLecturaEtiquetaVino(form, categoriasValidas);

  // Origen sin completar (p. ej. uno de «… — ORIGEN PENDIENTE»): se dice qué falta.
  const [categoriaActual, paisActual, regionActual] = useWatch({
    control: form.control,
    name: ["categoria", "ubicacion_pais", "ubicacion_region"],
  });
  const origenActual = { categoria: categoriaActual, ubicacion_pais: paisActual, ubicacion_region: regionActual };
  const avisoOrigen =
    open && vino && !origenVinoClaro(origenActual)
      ? `Origen por confirmar. ${mensajeFaltaOrigen(origenActual)} Complétalo para poder guardar; después ya se puede publicar.`
      : null;
  const { limpiar: limpiarLectura } = lectura;

  // Parker: filas guardadas de este vino y búsqueda bajo demanda.
  const parker = usePuntuacionesParker();
  const filasParker = parker.porVino(vino?.id);
  const busquedaParker = useBusquedaParker();
  const { limpiar: limpiarParker } = busquedaParker;

  useEffect(() => {
    if (!open) {
      limpiarLectura();
      limpiarParker();
      return;
    }
    if (!vino) return;

    form.reset({
      nombre: vino.nombre ?? "",
      categoria: vino.categoria ?? "",
      precio_eur: precioParaCampo(vino.precio_eur),
      descripcion: vino.descripcion ?? "",
      ingredientes: vino.ingredientes ?? "",
      denominacion_origen: vino.denominacion_origen ?? "",
      ubicacion_pais: vino.ubicacion_pais ?? "",
      ubicacion_region: vino.ubicacion_region ?? "",
      ...copaParkerParaCampos(vino),
    });

    limpiarRecorte();
    setImagePreview(vino.imagen_url ?? null);
    setRemoveImage(false);
    setUrlRestaurada(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [open, vino, form, limpiarRecorte, limpiarLectura, limpiarParker]);

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => void usarFoto(e.target.files?.[0], e.target);

  /** Foto elegida o pegada («Pegar foto recortada»): si ya viene sin fondo, no se pasa el modelo. */
  const usarFoto = async (elegida: File | undefined, input?: HTMLInputElement | null) => {
    const file = elegida ? await aceptarFotoCarta(elegida, input) : null;
    if (!file) return;

    lectura.cancelar();
    busquedaParker.limpiar();
    recorte.iniciar(file);
    setRemoveImage(false);
    setUrlRestaurada(null);
    setImagePreview(null);
  };

  // «Volver a la foto original»: solo si la foto guardada lleva fondo de carta.
  const original = !imageFile && !removeImage && !urlRestaurada && esFotoCarta(vino?.imagen_url);
  const [buscandoOriginal, setBuscandoOriginal] = useState(false);
  /**
   * El original vive en Google Drive (08/11/2026): se carga en el formulario
   * con «Usar foto original» elegido y, al guardar, pasa a ser la foto de la
   * web. Mientras no se haya movido a Drive, el original antiguo del bucket
   * (`<id>.<ext>`): la ficha vuelve a apuntar a él, como antes.
   */
  const volverAOriginal = async () => {
    if (!original || !vino) return;
    setBuscandoOriginal(true);
    try {
      const { original: o, errorDrive } = await obtenerOriginalFoto("Vinos", vino.id, vino.imagen_url);
      if (!o) {
        toast.error("No hay original guardado de esta foto", { description: errorDrive ? `Google Drive: ${errorDrive}` : "Vuelve a subir la foto." });
        return;
      }
      if (o.origen === "bucket") {
        const url = `${rutaOriginalDesdeCarta(vino.imagen_url) ?? o.archivo.name}?t=${Date.now()}`;
        setUrlRestaurada(url);
        setImagePreview(url);
        return;
      }
      lectura.cancelar();
      recorte.iniciar(o.archivo);
      recorte.setEleccion("original");
      setRemoveImage(false);
      setUrlRestaurada(null);
      setImagePreview(null);
    } finally {
      setBuscandoOriginal(false);
    }
  };

  // Foto que leería la IA: la nueva o, si no, la guardada (la de la web: el original ya no está en Supabase).
  const fotoParaLeer: File | string | null = recorte.fotoLigera ?? imagePreview;

  const clearImage = () => {
    lectura.cancelar();
    setUrlRestaurada(null);
    limpiarRecorte();
    setImagePreview(null);
    setRemoveImage(true);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const onSubmit = async (values: z.output<typeof formSchema>) => {
    if (!vino) return;

    setIsUploadingImage(true);
    try {
      let imageUrlUpdate: string | null | undefined = undefined;
      // Foto que esta ficha deja de usar: se borra DESPUÉS de guardar (si el
      // guardado falla, la ficha la sigue mostrando) y solo si ninguna otra
      // ficha la usa (la Magnum comparte la foto de la botella normal).
      let fotoAntigua: string | null = null;

      if (imageFile) {
        // Original intacto + foto de carta `-carta-<ext>.webp` (subirFotoCarta.ts).
        const subida = await subirFotoCarta("vinos", vino.id, {
          original: recorte.original,
          compuesta: recorte.usaCarta ? recorte.compuesta : null,
        });
        imageUrlUpdate = subida.url;
        // Si el nuevo fichero cambia de nombre (p. ej. .jpg -> .png), el upsert
        // no sobrescribe el antiguo: se anota para borrarlo tras guardar.
        const nombreArchivoAnterior = rutaEnBucket(vino.imagen_url, "vinos") ?? nombreArchivoStorage(vino.id, vino.imagen_url);
        if (nombreArchivoAnterior && !subida.rutas.includes(nombreArchivoAnterior)) fotoAntigua = nombreArchivoAnterior;
      } else if (urlRestaurada) {
        // Deshacer el fondo de carta: el original sigue en Storage, solo se
        // vuelve a apuntar a él (la foto de carta se queda, no se borra).
        imageUrlUpdate = urlRestaurada;
      } else if (removeImage) {
        imageUrlUpdate = null;
        fotoAntigua = rutaEnBucket(vino.imagen_url, "vinos") ?? nombreArchivoStorage(vino.id, vino.imagen_url);
      }

      await actualizarVino.mutateAsync({
        id: vino.id,
        nombre: values.nombre,
        categoria: values.categoria,
        precio_eur: values.precio_eur,
        descripcion: values.descripcion?.trim() || null,
        ingredientes: values.ingredientes?.trim() || null,
        denominacion_origen: values.denominacion_origen?.trim() || null,
        ubicacion_region: values.ubicacion_region?.trim() || null,
        ubicacion_pais: values.ubicacion_pais?.trim() || null,
        // Solo lo que cambia: ver `cambiosCopaParker`.
        ...cambiosCopaParker(values, vino),
        // Sin alergenos_oficiales/alergenos_notas a propósito: el modal ya no
        // los muestra y así los valores guardados de cada vino no se tocan.
        ...(imageUrlUpdate !== undefined ? { imagen_url: imageUrlUpdate } : {}),
        // Sin foto no hay nada que expandir en la web (la BD también lo fuerza).
        ...(imageUrlUpdate === null ? { expanded: false } : {}),
      });

      if (fotoAntigua) {
        await borrarFotoSiNoSeUsa({ tabla: "Vinos", bucket: "vinos", ruta: fotoAntigua, excluirId: vino.id });
      }

      trasGuardarFotoCarta(recorte, { tabla: "Vinos", id: vino.id, nombre: vino.nombre });
      onOpenChange(false);
    } catch (error) {
      console.error("Error updating vino:", error);
      toast.error("No se pudo actualizar el vino", { description: mensajeErrorStorage(error) ?? undefined });
    } finally {
      setIsUploadingImage(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="carta-contraste max-w-2xl max-h-[90dvh] overflow-y-auto" onInteractOutside={noCerrarAlTocarFuera}>
        <DialogHeader>
          <DialogTitle>Editar Vino</DialogTitle>
          <DialogDescription>
            Modifica los datos del vino seleccionado
          </DialogDescription>
          <EnlaceAbrirEnDrive carpetaId={vino?.drive_folder_id} />
        </DialogHeader>

        <Form {...form}>
          <form noValidate onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-2">
              <FormLabel>Foto de la botella</FormLabel>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleImageChange}
                accept={ACCEPT_FOTO}
                className="hidden"
              />
              <PegarFotoRecortada onFoto={(f) => void usarFoto(f)} />

              {recorte.original ? (
                <SelectorFotoCarta
                  recorte={recorte}
                  superpuesto={
                    <Button
                      type="button"
                      variant="destructive"
                      size="icon"
                      className="absolute top-2 right-2 h-11 w-11"
                      aria-label="Quitar foto"
                      onClick={clearImage}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  }
                />
              ) : imagePreview ? (
                <div className="relative mx-auto h-56 w-full max-w-xs overflow-hidden rounded-lg border bg-muted">
                  {estadoFotoGuardada && <EtiquetaFotoWeb estado={estadoFotoGuardada} className="left-2 top-2 text-xs" />}
                  <img src={imagePreview} alt="Foto de la botella" className="h-full w-full object-contain" />
                  <Button
                    type="button"
                    variant="destructive"
                    size="icon"
                    className="absolute top-2 right-2 h-11 w-11"
                    onClick={clearImage}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed rounded-lg cursor-pointer hover:bg-muted/50 transition-colors"
                >
                  <Camera className="h-8 w-8 text-muted-foreground mb-2" />
                  <p className="text-sm text-muted-foreground">Toca para añadir imagen</p>
                </div>
              )}

              {!recorte.original && estadoFotoGuardada && <NotaFotoWeb estado={estadoFotoGuardada} />}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()}>
                  Cambiar foto
                </Button>
                <BotonCambiarFondo
                  recorte={recorte}
                  tabla="Vinos"
                  id={vino?.id}
                  url={removeImage || urlRestaurada ? null : vino?.imagen_url}
                  onIniciado={() => {
                    setRemoveImage(false);
                    setUrlRestaurada(null);
                    setImagePreview(null);
                  }}
                />
                {original && (
                  <Button type="button" variant="outline" onClick={() => void volverAOriginal()} disabled={buscandoOriginal}>
                    {buscandoOriginal ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Undo2 className="mr-2 h-4 w-4" />}
                    Volver a la foto original
                  </Button>
                )}
                {fotoParaLeer &&
                  (lectura.leyendo ? (
                    <span className="inline-flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Leyendo la etiqueta…
                    </span>
                  ) : (
                    <Button type="button" variant="outline" onClick={() => void lectura.leer(fotoParaLeer)}>
                      <Sparkles className="mr-2 h-4 w-4" />
                      Leer etiqueta con IA
                    </Button>
                  ))}
                {(imagePreview || recorte.original) && (
                  <Button type="button" variant="outline" className="text-destructive" onClick={clearImage}>
                    Quitar foto
                  </Button>
                )}
              </div>
            </div>

            <CamposVino
              control={form.control}
              categorias={categoriasValidas}
              denominaciones={denominaciones}
              regiones={regiones}
              paises={paises}
              bajoPrecio={
                <PistaPrecioVino
                  datos={lectura.datos}
                  onUsar={(precio) => form.setValue("precio_eur", precio, { shouldValidate: true, shouldDirty: true })}
                />
              }
              avisoOrigen={avisoOrigen}
            />

            <CamposCopaParker
              control={form.control}
              parker={
                vino ? (
                  <PanelParker
                    control={form.control}
                    getValues={form.getValues}
                    setValue={form.setValue}
                    busqueda={busquedaParker}
                    datosEtiqueta={lectura.datos}
                    vinoId={vino.id}
                    filas={filasParker}
                    guardando={parker.guardar.isPending || parker.confirmar.isPending || parker.borrar.isPending}
                    onGuardar={async (resultado, origen) => {
                      await parker.guardar.mutateAsync({ vinoId: vino.id, resultado, origen });
                      busquedaParker.limpiar();
                      toast.success("Puntuación guardada. Si es de la añada que se sirve y está verificada, sale en la web al guardar la ficha.");
                    }}
                    onConfirmar={(f) => parker.confirmar.mutate(f)}
                    onBorrar={(f) => parker.borrar.mutate(f.id)}
                  />
                ) : null
              }
            />

            {/* Con dedo el pie queda pegado abajo del diálogo (formulario largo o teclado abierto en
                iOS): «Guardar» siempre a la vista. Con ratón, igual que antes. En el móvil, «Cancelar» y
                «Guardar» a medias del ancho y el pie por encima de todo (z-20 + isolate): en un iPhone se
                colaba entre los dos un botón del formulario («Usar» del precio sugerido, 02/11/2026). */}
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end pointer-coarse:sticky pointer-coarse:bottom-[-1.5625rem] pointer-coarse:z-20 pointer-coarse:isolate pointer-coarse:-mx-6 pointer-coarse:border-t pointer-coarse:bg-background pointer-coarse:px-6 pointer-coarse:py-3">
              <Button type="button" variant="outline" className="h-11 px-5" onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
              <Button type="submit" className="h-11 px-5" disabled={actualizarVino.isPending || isUploadingImage || recorte.trabajando || recorte.faltaFondo}>
                {actualizarVino.isPending || isUploadingImage ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Guardando...
                  </>
                ) : (
                  "Guardar cambios"
                )}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
