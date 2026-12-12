import { useId } from "react";
import { Switch } from "@/components/ui/switch";

interface FotoEnWebToggleProps {
  imagenUrl?: string | null;
  nombre: string;
  /**
   * Columna `mostrar_foto_web` (20261227100000). `undefined` = la migración aún
   * no está aplicada: el interruptor sale encendido y deshabilitado (la web
   * enseña la foto, como siempre).
   */
  mostrar?: boolean | null;
  isPending: boolean;
  onChange: (mostrar: boolean) => void;
}

/**
 * «Foto en la web» (el dueño, 11/12/2026): apagado, la web no enseña la foto de
 * ESTE plato o vino; la foto sigue guardada y vuelve al encenderlo. Distinto de
 * «Quitar foto» (la borra) y del interruptor global «Fotos de platos».
 */
export function FotoEnWebToggle({ imagenUrl, nombre, mostrar, isPending, onChange }: FotoEnWebToggleProps) {
  const id = useId();
  const tieneFoto = !!imagenUrl?.trim();
  const disponible = mostrar !== undefined;
  const motivo = !tieneFoto
    ? "Sin foto: no hay nada que enseñar en la web."
    : !disponible
      ? "Disponible cuando se aplique la migración de la foto en la web."
      : mostrar === false
        ? "La foto está guardada pero el cliente no la ve."
        : null;
  return (
    <div className="rounded-md bg-muted/50 px-2 py-1.5">
      <label htmlFor={id} className="flex min-h-11 items-center justify-between gap-3 text-sm text-muted-foreground">
        Foto en la web
        <Switch
          id={id}
          aria-label={`Foto en la web: ${nombre}`}
          aria-describedby={motivo ? `${id}-motivo` : undefined}
          checked={tieneFoto && mostrar !== false}
          disabled={!tieneFoto || !disponible || isPending}
          onCheckedChange={(checked) => { if (tieneFoto && disponible && !isPending) onChange(checked); }}
          className="data-[state=checked]:bg-emerald-600"
        />
      </label>
      {motivo && <p id={`${id}-motivo`} className="pb-1 text-xs text-muted-foreground">{motivo}</p>}
    </div>
  );
}
