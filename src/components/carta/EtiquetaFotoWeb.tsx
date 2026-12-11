import { Globe, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { EXPLICACION_FOTO_NO_ACTIVA, type EstadoFotoWeb } from "./fotoEnWeb";

/**
 * Etiqueta sobre la foto de un plato o vino: «Activa en web» (verde) si el
 * cliente la ve en la web de Casa Tomás, «No activa en web» (gris) si no, con
 * el motivo al pasar el ratón y para el lector de pantalla. Ver fotoEnWeb.ts.
 *
 * Va dentro de un contenedor `relative`; no captura clics (la foto sigue
 * abriéndose en grande).
 */
export function EtiquetaFotoWeb({ estado, className }: { estado: EstadoFotoWeb; className?: string }) {
  const explicacion = estado.activa
    ? "El cliente ve esta foto en la web de Casa Tomás."
    : EXPLICACION_FOTO_NO_ACTIVA[estado.motivo ?? "oculta_en_web"];
  return (
    <span
      data-testid="etiqueta-foto-web"
      data-activa={estado.activa ? "si" : "no"}
      title={explicacion}
      className={cn(
        "pointer-events-none absolute left-1.5 top-1.5 z-10 inline-flex max-w-[calc(100%-0.75rem)] items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold leading-tight shadow",
        estado.activa ? "bg-emerald-600 text-white" : "bg-zinc-800/85 text-white",
        className,
      )}
    >
      {estado.activa ? (
        <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <EyeOff className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span>{estado.activa ? "Activa en web" : "No activa en web"}</span>
      <span className="sr-only">. {explicacion}</span>
    </span>
  );
}

/** La misma información en una línea bajo la foto (en móvil no hay «pasar el ratón»). */
export function NotaFotoWeb({ estado }: { estado: EstadoFotoWeb }) {
  return (
    <p data-testid="nota-foto-web" className="text-xs text-muted-foreground">
      {estado.activa ? "El cliente ve esta foto en la web de Casa Tomás." : EXPLICACION_FOTO_NO_ACTIVA[estado.motivo ?? "oculta_en_web"]}
    </p>
  );
}
