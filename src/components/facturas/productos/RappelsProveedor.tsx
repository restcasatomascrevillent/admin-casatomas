import { useMemo, useState } from "react";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBorrarRappel, useGuardarRappel, useRappelsProveedor } from "@/hooks/useProveedores";
import { useCategoriasProducto } from "@/hooks/useProductosCatalogo";
import { opcionesCategoria } from "@/lib/facturas/productos";
import type { Proveedor } from "@/lib/facturas/proveedores";
import {
  avanceRappel, formularioDe, formularioVacio, MAX_TRAMOS_RAPPEL, MEDIDAS_RAPPEL, textoEstado, textoPeriodo, textoTramos,
  unidadMedida, validarRappel, type FormularioRappel, type MedidaRappel, type PremioRappel, type Rappel,
} from "@/lib/facturas/rappels";

const SELECT =
  "h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base text-foreground focus:outline-none focus:ring-2 focus:ring-ring md:h-10 md:text-sm";

/**
 * «Rappels» de un proveedor: la bonificación por volumen de compras («3 % si paso
 * de 20.000 € este año»). Se ve cómo va cada uno y, con permiso de edición, se
 * añaden, cambian y borran. El chat de Facturas los usa al dar un precio.
 */
export function RappelsProveedor({ p }: { p: Proveedor }) {
  const lista = useRappelsProveedor(p.id);
  const borrar = useBorrarRappel();
  // null = cerrado; sin id = uno nuevo.
  const [editando, setEditando] = useState<FormularioRappel | null>(null);
  const [aBorrar, setABorrar] = useState<number | null>(null);
  const rappels = lista.data?.rappels ?? [];

  return (
    <section className="grid gap-2 rounded-lg border bg-muted/30 p-2" aria-label={`Rappels de ${p.nombre}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-sm font-medium">Rappels</h4>
          <p className="text-xs text-muted-foreground">
            Bonificación por volumen de compras. El chat dirá, debajo del precio de factura, a cuánto te saldría si se cumple.
          </p>
        </div>
        {!editando && !lista.data?.faltaMigracion && (
          <Button type="button" size="sm" variant="secondary" onClick={() => setEditando(formularioVacio())}>
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" /> Añadir rappel
          </Button>
        )}
      </div>

      {lista.isLoading && <p className="text-xs text-muted-foreground">Cargando…</p>}
      {lista.isError && <p className="text-xs text-destructive">No se han podido cargar los rappels.</p>}
      {lista.data?.faltaMigracion && (
        <p className="text-xs text-muted-foreground">Los rappels todavía no están activados en esta base de datos.</p>
      )}
      {lista.data && !lista.data.faltaMigracion && rappels.length === 0 && !editando && (
        <p className="text-xs text-muted-foreground">Este proveedor no tiene ningún rappel configurado.</p>
      )}

      {rappels.length > 0 && (
        <ul className="grid gap-2">
          {rappels.map((r) =>
            editando?.id === r.id ? null : (
              <li key={r.id} className="rounded-md border bg-background p-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium">
                      {r.nombre}
                      {!r.activo && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">Pausado</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">{textoPeriodo(r)}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">{textoTramos(r)}</p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button type="button" size="sm" variant="ghost" aria-label={`Editar ${r.nombre}`} onClick={() => { setEditando(formularioDe(r)); setABorrar(null); }}>
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    {aBorrar === r.id ? (
                      <Button
                        type="button" size="sm" variant="destructive" disabled={borrar.isPending}
                        onClick={() => borrar.mutate(r.id, { onSettled: () => setABorrar(null) })}
                      >
                        Borrar
                      </Button>
                    ) : (
                      <Button type="button" size="sm" variant="ghost" aria-label={`Borrar ${r.nombre}`} onClick={() => setABorrar(r.id)}>
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>
                <Avance r={r} />
                {r.notas && <p className="mt-1 break-words text-xs text-muted-foreground">{r.notas}</p>}
              </li>
            ),
          )}
        </ul>
      )}

      {editando && <FormularioRappelProveedor proveedorId={p.id} inicial={editando} onCerrar={() => setEditando(null)} />}
    </section>
  );
}

/** Barra hasta el siguiente objetivo y la frase de cómo va. */
function Avance({ r }: { r: Rappel }) {
  const pct = avanceRappel(r);
  return (
    <div className="mt-2 grid gap-1">
      {r.estado !== "futuro" && (
        <div
          className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
          aria-label={`Avance de ${r.nombre}`}
        >
          <div className={`h-full rounded-full ${r.siguiente ? "bg-primary" : "bg-emerald-600"}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      <p className="text-xs tabular-nums">{textoEstado(r)}</p>
    </div>
  );
}

function FormularioRappelProveedor({ proveedorId, inicial, onCerrar }: { proveedorId: number; inicial: FormularioRappel; onCerrar: () => void }) {
  const [f, setF] = useState<FormularioRappel>(inicial);
  const [error, setError] = useState<string | null>(null);
  const guardar = useGuardarRappel();
  const categorias = useCategoriasProducto();
  const familias = useMemo(() => opcionesCategoria(categorias.data ?? [], f.categoriaId), [categorias.data, f.categoriaId]);
  const cambiar = (c: Partial<FormularioRappel>) => { setF((a) => ({ ...a, ...c })); setError(null); };
  const cambiarTramo = (i: number, c: Partial<{ desde: string; valor: string }>) =>
    cambiar({ tramos: f.tramos.map((t, j) => (j === i ? { ...t, ...c } : t)) });
  const unidad = unidadMedida(f.medida);
  const unidadPremio = f.premio === "porcentaje" ? "%" : "€";
  const id = `rappel-${proveedorId}-${f.id ?? "nuevo"}`;

  const enviar = () => {
    const v = validarRappel(f, proveedorId);
    if ("error" in v) return setError(v.error);
    guardar.mutate(v.datos, { onSuccess: onCerrar });
  };

  return (
    // No es un <form>: la ficha del proveedor puede envolverlo en el suyo. Intro guarda el rappel.
    <div
      className="grid gap-2 rounded-md border bg-background p-2 sm:grid-cols-2"
      role="group" aria-label={f.id ? "Editar rappel" : "Nuevo rappel"}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); e.stopPropagation(); enviar(); }
      }}
    >
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor={`${id}-nombre`}>Nombre</Label>
        <Input id={`${id}-nombre`} value={f.nombre} maxLength={80} onChange={(e) => cambiar({ nombre: e.target.value })} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor={`${id}-desde`}>Desde</Label>
        <Input id={`${id}-desde`} type="date" value={f.desde} onChange={(e) => cambiar({ desde: e.target.value })} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor={`${id}-hasta`}>Hasta</Label>
        <Input id={`${id}-hasta`} type="date" value={f.hasta} onChange={(e) => cambiar({ hasta: e.target.value })} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor={`${id}-medida`}>Se mide por</Label>
        <select id={`${id}-medida`} className={SELECT} value={f.medida} onChange={(e) => cambiar({ medida: e.target.value as MedidaRappel })}>
          {MEDIDAS_RAPPEL.map((m) => <option key={m.valor} value={m.valor}>{m.etiqueta}</option>)}
        </select>
      </div>
      <div className="grid gap-1">
        <Label htmlFor={`${id}-familia`}>Cuenta</Label>
        <select
          id={`${id}-familia`} className={SELECT} value={f.categoriaId ?? ""}
          onChange={(e) => cambiar({ categoriaId: e.target.value ? Number(e.target.value) : null })}
        >
          <option value="">Todo lo que le compro</option>
          {familias.map((o) => <option key={o.id} value={o.id}>Solo {o.etiqueta}</option>)}
        </select>
      </div>
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor={`${id}-premio`}>El premio es</Label>
        <select id={`${id}-premio`} className={SELECT} value={f.premio} onChange={(e) => cambiar({ premio: e.target.value as PremioRappel })}>
          <option value="porcentaje">Un porcentaje de lo comprado</option>
          <option value="importe">Un importe fijo en euros</option>
        </select>
      </div>

      <fieldset className="grid gap-2 sm:col-span-2">
        <legend className="text-sm font-medium">Objetivos</legend>
        {f.tramos.map((t, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <div className="grid min-w-[8rem] flex-1 gap-1">
              <Label htmlFor={`${id}-objetivo-${i}`}>Al llegar a ({unidad})</Label>
              <Input
                id={`${id}-objetivo-${i}`} inputMode="decimal" value={t.desde} placeholder={f.medida === "importe" ? "20.000" : "5.000"}
                onChange={(e) => cambiarTramo(i, { desde: e.target.value })}
              />
            </div>
            <div className="grid min-w-[6rem] flex-1 gap-1">
              <Label htmlFor={`${id}-premio-${i}`}>Premio ({unidadPremio})</Label>
              <Input
                id={`${id}-premio-${i}`} inputMode="decimal" value={t.valor} placeholder={f.premio === "porcentaje" ? "3" : "500"}
                onChange={(e) => cambiarTramo(i, { valor: e.target.value })}
              />
            </div>
            {f.tramos.length > 1 && (
              <Button type="button" variant="ghost" aria-label={`Quitar el objetivo ${i + 1}`} onClick={() => cambiar({ tramos: f.tramos.filter((_, j) => j !== i) })}>
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        ))}
        {f.tramos.length < MAX_TRAMOS_RAPPEL && (
          <div>
            <Button type="button" size="sm" variant="ghost" onClick={() => cambiar({ tramos: [...f.tramos, { desde: "", valor: "" }] })}>
              <Plus className="mr-1 h-4 w-4" aria-hidden="true" /> Añadir otro objetivo más alto
            </Button>
          </div>
        )}
      </fieldset>

      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor={`${id}-notas`}>Notas</Label>
        <Input id={`${id}-notas`} value={f.notas} maxLength={300} placeholder="Opcional: cómo se cobra, con quién se pactó…" onChange={(e) => cambiar({ notas: e.target.value })} />
      </div>
      {f.id !== undefined && (
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <Checkbox checked={f.activo} onCheckedChange={(v) => cambiar({ activo: v === true })} />
          Activo (si lo pausas, el chat deja de usarlo)
        </label>
      )}
      {error && <p className="text-sm text-destructive sm:col-span-2" role="alert">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
        <Button type="button" variant="ghost" onClick={onCerrar}>Cancelar</Button>
        <Button type="button" disabled={guardar.isPending} onClick={enviar}>
          {guardar.isPending ? "Guardando…" : "Guardar rappel"}
        </Button>
      </div>
    </div>
  );
}
