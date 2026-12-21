import { ArrowRight, ImageOff } from "lucide-react";
import type { FotoControl } from "@/lib/control/calendario";

const TEXTO_RECORTE: Record<string, string> = {
  con_fondo: "Fondo quitado y puesto el de carta",
  fallido: "No se pudo quitar el fondo",
  sin_recorte: "Sin quitar el fondo",
};

function Foto({ src, alt, vacio }: { src: string | null; alt: string; vacio: string }) {
  return src ? (
    <a href={src.startsWith("https://") ? src : undefined} target="_blank" rel="noopener noreferrer" className="block">
      <img src={src} alt={alt} loading="lazy" className="h-36 w-28 rounded-md border bg-white object-contain sm:h-44 sm:w-36" />
    </a>
  ) : (
    <div className="flex h-36 w-28 flex-col items-center justify-center gap-1 rounded-md border border-dashed text-center text-xs text-muted-foreground sm:h-44 sm:w-36">
      <ImageOff className="h-5 w-5" aria-hidden="true" />
      {vacio}
    </div>
  );
}

/**
 * «Foto subida → foto que ha quedado» de una foto de carta, con lo que pasó
 * por el camino (fondo, original en Drive, avisos).
 */
export function FotosControl({ foto, subida, etiquetaSubida = "Foto subida" }: { foto: FotoControl | null; subida?: string | null; etiquetaSubida?: string }) {
  const miniatura = subida ?? foto?.miniatura ?? null;
  // Sacado del historial (anterior al registro de control): solo se sabe la foto que quedó.
  if (!miniatura && foto?.fotoFinal)
    return (
      <div className="space-y-2">
        <figure className="space-y-1">
          <figcaption className="text-xs font-medium text-muted-foreground">Foto que quedó en la ficha</figcaption>
          <Foto src={foto.fotoFinal} alt="Foto que ha quedado en la ficha" vacio="" />
        </figure>
        <p className="text-xs text-muted-foreground">
          {foto.recorte === "con_fondo" ? "Con el fondo de carta. " : ""}De este cambio no hay copia de la foto que se subió ni del resultado del recorte.
        </p>
      </div>
    );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <figure className="space-y-1">
          <figcaption className="text-xs font-medium text-muted-foreground">{etiquetaSubida}</figcaption>
          <Foto src={miniatura} alt={etiquetaSubida} vacio="Sin copia de la foto" />
        </figure>
        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <figure className="space-y-1">
          <figcaption className="text-xs font-medium text-muted-foreground">Foto que ha quedado</figcaption>
          <Foto src={foto?.fotoFinal ?? null} alt="Foto que ha quedado en la ficha" vacio={foto ? "La ficha no tiene foto" : "Aún no se ha guardado el vino"} />
        </figure>
      </div>
      {foto && (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {foto.recorte && <li>{TEXTO_RECORTE[foto.recorte] ?? foto.recorte}{foto.eleccion === "original" ? " · se eligió «Usar foto original»" : ""}</li>}
          {foto.originalEnDrive !== null && <li>{foto.originalEnDrive ? "Original guardado en Drive" : "El original NO se guardó en Drive"}</li>}
          {foto.aviso && <li className="text-amber-700 dark:text-amber-300">{foto.aviso}</li>}
          {foto.lecturaId && <li className="break-all">Identificador de la subida: {foto.lecturaId}</li>}
        </ul>
      )}
    </div>
  );
}
