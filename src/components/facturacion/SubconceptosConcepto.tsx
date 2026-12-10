import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_SUBCONCEPTOS, euros, nuevoSubconcepto, precioDeSubconceptos, subconceptosConImporte, type LineaFactura, type Subconcepto } from "./modelo";

/**
 * Subconceptos de un concepto del recibo (10/12/2026, petición del dueño: «que se puedan añadir
 * subconceptos para desglosar lo que entra en cada cosa»). Cada uno lleva una descripción y,
 * si se quiere, un importe. Con algún importe, el precio del concepto es la suma (lo hace
 * `conSubconceptos` en el modelo); sin importes, son solo el detalle de lo que incluye.
 */
export function SubconceptosConcepto({ linea, numero, cambiar }: {
  linea: LineaFactura;
  /** Número del concepto en pantalla, para los nombres accesibles («Subconcepto 1 del concepto 2»). */
  numero: number;
  cambiar: (subconceptos: Subconcepto[]) => void;
}) {
  const lista = linea.subconceptos ?? [];
  const editar = (id: string, cambio: Partial<Subconcepto>) => cambiar(lista.map(s => (s.id === id ? { ...s, ...cambio } : s)));
  const ponerImporte = (id: string, valor: string) => {
    if (valor.trim() === "") { cambiar(lista.map(s => { if (s.id !== id) return s; const { importe: _i, ...resto } = s; return resto; })); return; }
    const n = Number(valor);
    if (Number.isFinite(n)) editar(id, { importe: Math.max(0, n) });
  };
  return <div className="space-y-2 rounded-md border border-dashed p-2" aria-label={`Subconceptos del concepto ${numero}`} role="group">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs font-medium text-muted-foreground">Subconceptos{lista.length ? ` · ${lista.length}` : ""}</span>
      {subconceptosConImporte(linea) && <span className="text-xs text-muted-foreground">Suma: <strong>{euros(precioDeSubconceptos(linea))}</strong> (precio del concepto)</span>}
    </div>
    {lista.map((s, i) => <div key={s.id} className="flex items-end gap-2">
      <label className="min-w-0 flex-1 space-y-1">
        <span className="sr-only">{`Descripción del subconcepto ${i + 1} del concepto ${numero}`}</span>
        <Input maxLength={160} placeholder="Qué incluye…" value={s.concepto} onChange={e => editar(s.id, { concepto: e.target.value })} />
      </label>
      <label className="w-28 shrink-0 space-y-1 sm:w-32">
        <span className="sr-only">{`Importe del subconcepto ${i + 1} del concepto ${numero} (€)`}</span>
        <Input type="number" min={0} max={1000000} step="0.01" placeholder="€ (opcional)" value={s.importe ?? ""} onChange={e => ponerImporte(s.id, e.target.value)} />
      </label>
      <Button type="button" variant="ghost" size="icon" aria-label={`Quitar subconcepto ${i + 1} del concepto ${numero}`} className="shrink-0 text-destructive hover:text-destructive" onClick={() => cambiar(lista.filter(v => v.id !== s.id))}><Trash2 className="h-4 w-4" /></Button>
    </div>)}
    <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5" disabled={lista.length >= MAX_SUBCONCEPTOS} onClick={() => cambiar([...lista, nuevoSubconcepto()])}>
      <Plus className="h-3.5 w-3.5" />Añadir subconcepto
    </Button>
    {lista.length > 0 && <p className="text-[11px] leading-snug text-muted-foreground">Salen debajo del concepto en el recibo y en el PDF. Si les pones importe, el precio del concepto es la suma; sin importe son solo el detalle.</p>}
  </div>;
}
