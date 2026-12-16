// ============================================================================
//  Facturas › Proveedores › Rappels (migración 20261230100000)
// ----------------------------------------------------------------------------
//  Un rappel es la bonificación que da un proveedor al llegar a un volumen de
//  compras en un periodo: «3 % si paso de 20.000 € este año». Se configura en
//  la ficha del proveedor y el chat de Facturas lo usa para decir, debajo del
//  precio de factura, a cuánto saldría el producto si se cumple.
//
//  Aquí va lo que no necesita red: los tipos, leer lo que se teclea («20.000»,
//  «3,5»), validar el formulario y redactar cómo va cada rappel.
// ============================================================================

export type MedidaRappel = "importe" | "litros" | "kilos";
export type PremioRappel = "porcentaje" | "importe";

export interface TramoRappel {
  desde: number;
  valor: number;
}

/** Un rappel con su estado, tal como lo devuelve `proveedores_rappels_listado`. */
export interface Rappel {
  id: number;
  proveedor_id: number;
  nombre: string;
  desde: string;
  hasta: string;
  medida: MedidaRappel;
  categoria_id?: number | null;
  categoria?: string | null;
  premio: PremioRappel;
  tramos: TramoRappel[];
  notas?: string | null;
  activo: boolean;
  estado: "futuro" | "en_curso" | "terminado";
  acumulado: number;
  importe: number;
  alcanzado?: { desde: number; valor: number; pct?: number; premio_eur?: number };
  siguiente?: { desde: number; valor: number; falta: number; pct?: number; premio_eur?: number };
  proyeccion?: number;
  proyeccion_llega?: boolean;
}

/** Lo que se teclea en el formulario (todo texto, como en los campos). */
export interface FormularioRappel {
  id?: number;
  nombre: string;
  desde: string;
  hasta: string;
  medida: MedidaRappel;
  categoriaId: number | null;
  premio: PremioRappel;
  tramos: { desde: string; valor: string }[];
  notas: string;
  activo: boolean;
}

export const MAX_TRAMOS_RAPPEL = 6;

export const MEDIDAS_RAPPEL: { valor: MedidaRappel; etiqueta: string; unidad: string }[] = [
  { valor: "importe", etiqueta: "Importe comprado (€ sin IVA)", unidad: "€" },
  { valor: "litros", etiqueta: "Litros comprados", unidad: "l" },
  { valor: "kilos", etiqueta: "Kilos comprados", unidad: "kg" },
];

export const unidadMedida = (m: MedidaRappel): string => MEDIDAS_RAPPEL.find((x) => x.valor === m)?.unidad ?? "€";

/** El año natural en curso, que es el periodo habitual de un rappel. */
export function formularioVacio(hoy: Date = new Date()): FormularioRappel {
  const año = hoy.getFullYear();
  return {
    nombre: `Rappel ${año}`, desde: `${año}-01-01`, hasta: `${año}-12-31`, medida: "importe", categoriaId: null,
    premio: "porcentaje", tramos: [{ desde: "", valor: "" }], notas: "", activo: true,
  };
}

/** «18.500», «640,20»: miles siempre con punto (Intl en español no lo pone a los de cuatro cifras) y céntimos solo si los hay. */
function numero(n: number): string {
  const [e, d] = Math.abs(n).toFixed(2).split(".");
  return `${n < 0 ? "−" : ""}${e.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}${d === "00" ? "" : `,${d}`}`;
}
const numeroTexto = (n: number): string => String(n).replace(".", ",");

export function formularioDe(r: Rappel): FormularioRappel {
  return {
    id: r.id, nombre: r.nombre, desde: r.desde, hasta: r.hasta, medida: r.medida, categoriaId: r.categoria_id ?? null,
    premio: r.premio, tramos: r.tramos.map((t) => ({ desde: numeroTexto(t.desde), valor: numeroTexto(t.valor) })),
    notas: r.notas ?? "", activo: r.activo,
  };
}

/**
 * Número tecleado a la española: «20.000» = 20000, «3,5» = 3.5, «1.234,56» = 1234.56.
 * Un punto solo es separador de miles si le siguen justo tres cifras («2.5» = 2,5).
 * null si no es un número.
 */
export function leerNumero(texto: string): number | null {
  let s = texto.replace(/[\s€%]/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export type ResultadoFormulario =
  | { ok: true; datos: Record<string, unknown> }
  | { ok: false; error: string };

/** Valida el formulario (las mismas reglas que la base de datos) y lo deja listo para `proveedores_rappel_guardar`. */
export function validarRappel(f: FormularioRappel, proveedorId: number): ResultadoFormulario {
  const nombre = f.nombre.replace(/\s+/g, " ").trim();
  if (!nombre) return { ok: false, error: "Pon un nombre al rappel." };
  if (nombre.length > 80) return { ok: false, error: "El nombre no puede pasar de 80 caracteres." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.desde) || !/^\d{4}-\d{2}-\d{2}$/.test(f.hasta)) return { ok: false, error: "Pon las dos fechas del periodo." };
  if (f.hasta < f.desde) return { ok: false, error: "El periodo acaba antes de empezar." };
  const usados = f.tramos.filter((t) => t.desde.trim() !== "" || t.valor.trim() !== "");
  if (usados.length === 0) return { ok: false, error: "Pon al menos un objetivo con su premio." };
  if (usados.length > MAX_TRAMOS_RAPPEL) return { ok: false, error: `Como mucho ${MAX_TRAMOS_RAPPEL} tramos.` };
  const tramos: TramoRappel[] = [];
  for (const t of usados) {
    const desde = leerNumero(t.desde);
    const valor = leerNumero(t.valor);
    if (desde === null || desde <= 0) return { ok: false, error: "Cada tramo necesita un objetivo mayor que 0." };
    if (valor === null || valor <= 0) return { ok: false, error: "Cada tramo necesita su premio." };
    if (f.premio === "porcentaje" && valor > 100) return { ok: false, error: "El porcentaje no puede pasar de 100." };
    tramos.push({ desde, valor });
  }
  tramos.sort((a, b) => a.desde - b.desde);
  for (let i = 1; i < tramos.length; i++) {
    if (tramos[i].desde === tramos[i - 1].desde) return { ok: false, error: "Hay dos tramos con el mismo objetivo." };
    if (tramos[i].valor <= tramos[i - 1].valor) return { ok: false, error: "Un tramo más alto tiene que dar más premio que el anterior." };
  }
  const notas = f.notas.replace(/\s+/g, " ").trim();
  if (notas.length > 300) return { ok: false, error: "Las notas no pueden pasar de 300 caracteres." };
  return {
    ok: true,
    datos: {
      ...(f.id ? { id: f.id } : { proveedor_id: proveedorId }),
      nombre, desde: f.desde, hasta: f.hasta, medida: f.medida, categoria_id: f.categoriaId, premio: f.premio,
      tramos, notas: notas || null, activo: f.activo,
    },
  };
}

// ─── Cómo va ─────────────────────────────────────────────────────────────────

const fecha = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};
export const cantidadRappel = (n: number, medida: MedidaRappel): string => `${numero(n)} ${unidadMedida(medida)}`;
const premioTexto = (valor: number, premio: PremioRappel): string => (premio === "porcentaje" ? `${numeroTexto(valor)} %` : `${numero(valor)} €`);

/** «3 % desde 20.000 € · 5 % desde 30.000 €». */
export function textoTramos(r: Pick<Rappel, "tramos" | "premio" | "medida">): string {
  return r.tramos.map((t) => `${premioTexto(t.valor, r.premio)} desde ${cantidadRappel(t.desde, r.medida)}`).join(" · ");
}

/** «Del 01/01/2026 al 31/12/2026 · sobre Cervezas». */
export function textoPeriodo(r: Pick<Rappel, "desde" | "hasta" | "categoria">): string {
  return `Del ${fecha(r.desde)} al ${fecha(r.hasta)}${r.categoria ? ` · solo ${r.categoria}` : " · todas sus compras"}`;
}

/** Porcentaje del siguiente objetivo ya cubierto (0-100); 100 si no queda ninguno. */
export function avanceRappel(r: Pick<Rappel, "acumulado" | "siguiente">): number {
  if (!r.siguiente) return 100;
  return r.siguiente.desde > 0 ? Math.max(0, Math.min(100, Math.round((r.acumulado / r.siguiente.desde) * 100))) : 0;
}

/** Una frase con cómo va: lo que llevas, lo ganado, lo que falta y si al ritmo actual llegas. */
export function textoEstado(r: Rappel): string {
  if (r.estado === "futuro") return `Empieza el ${fecha(r.desde)}.`;
  const partes = [`Llevas ${cantidadRappel(r.acumulado, r.medida)}`];
  if (r.alcanzado) {
    const ganado = r.alcanzado.premio_eur != null ? `: ${numero(r.alcanzado.premio_eur)} € de rappel` : "";
    partes.push(`tramo de ${premioTexto(r.alcanzado.valor, r.premio)} ${r.estado === "terminado" ? "conseguido" : "ya alcanzado"}${ganado}`);
  }
  if (r.estado === "terminado") return `${partes.join(" · ")}. Periodo cerrado${r.alcanzado ? "" : " sin llegar al objetivo"}.`;
  if (r.siguiente) {
    partes.push(`faltan ${cantidadRappel(r.siguiente.falta, r.medida)} para el ${r.alcanzado ? "siguiente " : ""}tramo de ${premioTexto(r.siguiente.valor, r.premio)}`);
  }
  let ritmo = "";
  if (r.proyeccion != null && r.proyeccion_llega != null) {
    ritmo = ` Al ritmo actual acabarías en ${cantidadRappel(Math.round(r.proyeccion), r.medida)}: ${r.proyeccion_llega ? "llegas" : "no llegas"}.`;
  }
  return `${partes.join(" · ")}.${ritmo}`;
}
