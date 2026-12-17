// Facturas › Conocimiento: subir una tarifa, un documento o escribir una nota (17/12/2026).
import { useEffect, useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSubirConocimiento } from "@/hooks/useConocimiento";
import { ACEPTA_DOCUMENTO, ACEPTA_TARIFA, problemaConArchivo, type TipoConocimiento } from "@/lib/facturas/conocimiento";

const TEXTOS: Record<TipoConocimiento, { titulo: string; descripcion: string; boton: string }> = {
  tarifa: {
    titulo: "Subir una tarifa",
    descripcion: "PDF, Excel o foto con precios de un proveedor. Se guarda y el chat la compara con las demás tarifas y con lo que pagas.",
    boton: "Leer y guardar",
  },
  documento: {
    titulo: "Subir un documento",
    descripcion: "Condiciones, portes, pedido mínimo, fichas o catálogos sin precios. El chat podrá consultarlo.",
    boton: "Leer y guardar",
  },
  nota: {
    titulo: "Escribir una nota",
    descripcion: "Algo que el chat debe saber: un acuerdo, un descuento por volumen, un contacto…",
    boton: "Guardar nota",
  },
};

export function SubirConocimientoDialog({ tipo, onClose }: { tipo: TipoConocimiento | null; onClose: () => void }) {
  const subir = useSubirConocimiento();
  const [archivo, setArchivo] = useState<File | null>(null);
  const [titulo, setTitulo] = useState("");
  const [proveedor, setProveedor] = useState("");
  const [fecha, setFecha] = useState("");
  const [vigente, setVigente] = useState("");
  const [descuento, setDescuento] = useState("");
  const [notas, setNotas] = useState("");
  const [texto, setTexto] = useState("");
  const [problema, setProblema] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!tipo) return;
    setArchivo(null); setTitulo(""); setProveedor(""); setFecha(""); setVigente(""); setDescuento(""); setNotas(""); setTexto(""); setProblema(null);
  }, [tipo]);

  if (!tipo) return null;
  const t = TEXTOS[tipo];
  const dto = descuento.trim() === "" ? 0 : Number(descuento.replace(",", "."));
  const dtoMal = !Number.isFinite(dto) || dto < 0 || dto >= 100;
  const puede = !subir.isPending && !dtoMal && (tipo === "nota" ? texto.trim().length > 0 : !!archivo && !problema);

  const elegir = (f: File | null) => {
    setArchivo(f);
    setProblema(f ? problemaConArchivo(f, tipo === "tarifa" ? "tarifa" : "documento") : null);
  };

  const guardar = async () => {
    try {
      const msg = await subir.mutateAsync({
        accion: tipo, archivo, texto, titulo, proveedor, fecha, vigente_hasta: vigente, descuento_pct: dto, notas,
      });
      toast.success("Guardado en Conocimiento", { description: msg, duration: 12_000 });
      onClose();
    } catch (e) {
      toast.error("No se ha podido guardar", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !subir.isPending && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.titulo}</DialogTitle>
          <DialogDescription>{t.descripcion}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {tipo === "nota" ? (
            <div className="space-y-1">
              <Label htmlFor="con-texto">Nota</Label>
              <Textarea id="con-texto" rows={6} value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={20_000}
                placeholder="Makro nos hace un 5 % si pasamos de 2.000 € al mes." />
            </div>
          ) : (
            <div className="space-y-1">
              <Label>Archivo</Label>
              <input ref={inputRef} type="file" className="hidden" accept={tipo === "tarifa" ? ACEPTA_TARIFA : ACEPTA_DOCUMENTO}
                onChange={(e) => elegir(e.target.files?.[0] ?? null)} data-testid="con-archivo" />
              <Button type="button" variant="outline" className="w-full justify-start" onClick={() => inputRef.current?.click()}>
                <Upload className="mr-2 h-4 w-4" />
                <span className="truncate">{archivo ? archivo.name : "Elegir archivo…"}</span>
              </Button>
              {problema && <p className="text-sm text-destructive">{problema}</p>}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="con-proveedor">Proveedor</Label>
              <Input id="con-proveedor" value={proveedor} onChange={(e) => setProveedor(e.target.value)} maxLength={150}
                placeholder={tipo === "nota" ? "Opcional" : "Si el archivo no lo dice"} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="con-titulo">Título</Label>
              <Input id="con-titulo" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={150} placeholder="Opcional" />
            </div>
          </div>

          {tipo === "tarifa" && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="con-fecha">Fecha</Label>
                <Input id="con-fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="con-vigente">Válida hasta</Label>
                <Input id="con-vigente" type="date" value={vigente} onChange={(e) => setVigente(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="con-dto">Descuento %</Label>
                <Input id="con-dto" inputMode="decimal" value={descuento} onChange={(e) => setDescuento(e.target.value)} placeholder="0" />
                {dtoMal && <p className="text-xs text-destructive">Entre 0 y 99,99</p>}
              </div>
            </div>
          )}

          {tipo !== "nota" && (
            <div className="space-y-1">
              <Label htmlFor="con-notas">Notas</Label>
              <Textarea id="con-notas" rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={2000}
                placeholder={tipo === "tarifa" ? "Portes, pedido mínimo, condiciones…" : "Opcional"} />
            </div>
          )}

          {subir.isPending && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {tipo === "nota" ? "Guardando…" : "Leyendo el archivo. Una tarifa grande puede tardar un minuto."}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={subir.isPending}>Cancelar</Button>
          <Button onClick={guardar} disabled={!puede}>{t.boton}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
