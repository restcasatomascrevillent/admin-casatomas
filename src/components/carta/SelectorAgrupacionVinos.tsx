import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export type AgrupacionVinos = "tipo" | "bodega";

/**
 * Gestor Web › Carta › Vinos: ver los vinos por tipo (tintos, blancos…, como la carta de la web)
 * o por bodega/familia (17/12/2026, dueño: «los de Pago de Carraovejas juntos»). Solo cambia
 * cómo se ven aquí; el orden de la web no se toca.
 */
export function SelectorAgrupacionVinos({ valor, onChange }: { valor: AgrupacionVinos; onChange: (valor: AgrupacionVinos) => void }) {
  return (
    <ToggleGroup
      type="single"
      value={valor}
      onValueChange={(v) => v && onChange(v as AgrupacionVinos)}
      variant="outline"
      aria-label="Ver los vinos agrupados"
      className="w-full gap-0 sm:w-auto sm:gap-1"
    >
      <ToggleGroupItem value="tipo" className="h-10 flex-1 whitespace-nowrap pointer-coarse:h-11 sm:flex-none" title="Tintos, blancos, espumosos… como en la web">
        Por tipo
      </ToggleGroupItem>
      <ToggleGroupItem value="bodega" className="h-10 flex-1 whitespace-nowrap pointer-coarse:h-11 sm:flex-none" title="Los vinos de la misma bodega o grupo, juntos">
        Por bodega
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
