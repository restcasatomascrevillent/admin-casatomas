// Facturas › Conocimiento: ficha de una tarifa, documento o nota (ver su contenido y editar sus datos).
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useActualizarConocimiento, useLineasTarifa, useTextoDocumento } from "@/hooks/useConocimiento";
import { formatoEuros, formatoFecha, textoAhorro, type FuenteConocimiento } from "@/lib/facturas/conocimiento";

const precio = (n: number) => (Math.abs(n) < 1 ? `${n.toLocaleString("es-ES", { maximumFractionDigits: 4 })} €` : formatoEuros(n));

export function FichaConocimientoDialog({ fuente, puedeEditar, onClose }: { fuente: FuenteConocimiento | null; puedeEditar: boolean; onClose: () => void }) {
  const [titulo, setTitulo] = useState("");
  const [proveedor, setProveedor] = useState("");
  const [vigente, setVigente] = useState("");
  const [descuento, setDescuento] = useState("");
  const [notas, setNotas] = useState("");
  const [filtro, setFiltro] = useState("");
  const actualizar = useActualizarConocimiento();
  const esTarifa = fuente?.tipo === "tarifa";
  const lineas = useLineasTarifa(esTarifa ? fuente?.id ?? null : null, filtro);
  const texto = useTextoDocumento(fuente && !esTarifa ? fuente.id : null);

  useEffect(() => {
    if (!fuente) return;
    setTitulo(fuente.titulo); setProveedor(fuente.proveedor ?? ""); setVigente(fuente.vigente_hasta ?? "");
    setDescuento(fuente.descuento_pct ? String(fuente.descuento_pct).replace(".", ",") : ""); setNotas(fuente.notas ?? ""); setFiltro("");
  }, [fuente]);

  if (!fuente) return null;
  const dto = descuento.trim() === "" ? 0 : Number(descuento.replace(",", "."));
  const dtoMal = !Number.isFinite(dto) || dto < 0 || dto >= 100;

  const cambios: Record<string, unknown> = {};
  if (titulo.trim() !== fuente.titulo) cambios.titulo = titulo.trim();
  if ((proveedor.trim() || null) !== (fuente.proveedor ?? null)) cambios.proveedor = proveedor.trim() || null;
  if ((vigente || null) !== (fuente.vigente_hasta ?? null)) cambios.vigente_hasta = vigente || null;
  if (esTarifa && !dtoMal && dto !== fuente.descuento_pct) cambios.descuento_pct = dto;
  if ((notas.trim() || null) !== (fuente.notas ?? null)) cambios.notas = notas.trim() || null;
  const hayCambios = Object.keys(cambios).length > 0;

  const guardar = async () => {
    await actualizar.mutateAsync({ id: fuente.id, cambios });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] max-w-3xl flex-col">
        <DialogHeader>
          <DialogTitle className="pr-6">{fuente.titulo}</DialogTitle>
          <DialogDescription>
            {[fuente.nombre_archivo, fuente.fecha_documento ? `del ${formatoFecha(fuente.fecha_documento)}` : null,
              `guardado el ${formatoFecha(fuente.creado_en)}`].filter(Boolean).join(" · ")}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {puedeEditar && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="fc-titulo">Título</Label>
                <Input id="fc-titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={150} /></div>
              <div className="space-y-1"><Label htmlFor="fc-prov">Proveedor</Label>
                <Input id="fc-prov" value={proveedor} onChange={(e) => setProveedor(e.target.value)} maxLength={150} /></div>
              <div className="space-y-1"><Label htmlFor="fc-vig">Válida hasta</Label>
                <Input id="fc-vig" type="date" value={vigente} onChange={(e) => setVigente(e.target.value)} /></div>
              {esTarifa && (
                <div className="space-y-1"><Label htmlFor="fc-dto">Descuento pactado %</Label>
                  <Input id="fc-dto" inputMode="decimal" value={descuento} onChange={(e) => setDescuento(e.target.value)} placeholder="0" />
                  {dtoMal && <p className="text-xs text-destructive">Entre 0 y 99,99</p>}</div>
              )}
              <div className="space-y-1 sm:col-span-2"><Label htmlFor="fc-notas">Notas</Label>
                <Textarea id="fc-notas" rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={2000} /></div>
            </div>
          )}

          {esTarifa ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{fuente.lineas_leidas} artículos</span>
                <span className="text-muted-foreground">· {fuente.lineas_casadas} que ya compras</span>
                {fuente.resumen && <span className="text-emerald-700">· {textoAhorro(fuente.resumen)}</span>}
                <Input className="ml-auto h-8 w-full sm:w-52" placeholder="Buscar artículo…" value={filtro} onChange={(e) => setFiltro(e.target.value)} />
              </div>
              <div className="overflow-x-auto rounded border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="p-2">Artículo</th>
                      <th className="p-2 text-right">Precio sin IVA</th>
                      <th className="hidden p-2 sm:table-cell">Lo que compras</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineas.isLoading && <tr><td colSpan={3} className="p-3"><Loader2 className="h-4 w-4 animate-spin" /></td></tr>}
                    {(lineas.data ?? []).map((l) => (
                      <tr key={l.id} className="border-t align-top">
                        <td className="p-2">
                          {l.producto}
                          {(l.formato || l.contenido_cantidad) && (
                            <span className="block text-xs text-muted-foreground">
                              {l.formato ?? `${l.contenido_cantidad?.toLocaleString("es-ES")} ${l.contenido_unidad ?? ""}`}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap p-2 text-right">
                          {precio(l.precio)}{l.unidad ? <span className="text-xs text-muted-foreground"> /{l.unidad}</span> : null}
                          {fuente.descuento_pct > 0 && (
                            <span className="block text-xs text-emerald-700">{precio(l.precio * (1 - fuente.descuento_pct / 100))} con dto.</span>
                          )}
                        </td>
                        <td className="hidden p-2 text-xs text-muted-foreground sm:table-cell">
                          {l.producto_catalogo ?? "—"}
                          {l.confianza && l.confianza !== "alta" && <span className="block">Revisar</span>}
                        </td>
                      </tr>
                    ))}
                    {!lineas.isLoading && (lineas.data ?? []).length === 0 && (
                      <tr><td colSpan={3} className="p-3 text-muted-foreground">Ningún artículo con ese nombre.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              {(lineas.data ?? []).length >= 300 && <p className="text-xs text-muted-foreground">Se enseñan los 300 primeros: busca para ver otros.</p>}
            </div>
          ) : (
            <div className="whitespace-pre-wrap rounded border bg-muted/30 p-3 text-sm">
              {texto.isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : texto.data || "Sin texto."}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cerrar</Button>
          {puedeEditar && <Button onClick={guardar} disabled={!hayCambios || dtoMal || !titulo.trim() || actualizar.isPending}>Guardar cambios</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
