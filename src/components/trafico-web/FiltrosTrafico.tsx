import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SelectorSubrayado } from "@/components/panel/SelectorSubrayado";
import type { FiltroProyecto } from "@/hooks/useTraficoWeb";
import { RANGOS_DIAS, type RangoDias } from "./calculos";

interface FiltrosTraficoProps {
  proyecto: FiltroProyecto;
  onProyectoChange: (p: FiltroProyecto) => void;
  dias: RangoDias;
  onDiasChange: (d: RangoDias) => void;
}

export function FiltrosTrafico({ proyecto, onProyectoChange, dias, onDiasChange }: FiltrosTraficoProps) {
  return (
    // `contents` (10/12/2026, sin scroll): el selector de web y el de periodo son hijos directos de la fila de la página,
    // que en el móvil pone las acciones al lado de la web y el periodo debajo (una fila menos).
    <div className="contents">
      <Select value={proyecto} onValueChange={(v) => onProyectoChange(v as FiltroProyecto)}>
        <SelectTrigger aria-label="Web" className="order-1 h-11 w-auto min-w-0 flex-1 sm:w-[200px] sm:flex-none">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="ambos">Ambas webs</SelectItem>
          <SelectItem value="casa-tomas-story">Casa Tomás</SelectItem>
          <SelectItem value="touza-restaurant-website">Touza</SelectItem>
        </SelectContent>
      </Select>
      <SelectorSubrayado
        aria-label="Periodo"
        className="order-3 w-full sm:order-2 sm:mr-auto sm:w-auto"
        valor={String(dias)}
        onCambio={(v) => onDiasChange(Number(v) as RangoDias)}
        opciones={RANGOS_DIAS.map((d) => ({ valor: String(d), etiqueta: `${d} días` }))}
      />
    </div>
  );
}
