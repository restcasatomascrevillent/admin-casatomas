// Base de conocimiento de Facturas (17/12/2026, migración 20270103100000_conocimiento_facturas).
// Tarifas, documentos y notas que el chat de Análisis usa para comparar precios entre
// proveedores (comparar_tarifas, oportunidades_tarifas) y consultar condiciones (buscar_conocimiento).

export type TipoConocimiento = "tarifa" | "documento" | "nota";

export interface ResumenComparacion {
  lineas_que_compras?: number;
  comparables?: number;
  interesa?: number;
  productos_interesa?: number;
  ahorro_anual_interesa?: number;
}

export interface FuenteConocimiento {
  id: string;
  tipo: TipoConocimiento;
  titulo: string;
  proveedor: string | null;
  proveedor_id: number | null;
  fecha_documento: string | null;
  vigente_hasta: string | null;
  descuento_pct: number;
  notas: string | null;
  nombre_archivo: string | null;
  lineas_leidas: number;
  lineas_casadas: number;
  resumen: ResumenComparacion | null;
  comparado_en: string | null;
  activa: boolean;
  creado_en: string;
}

export interface LineaTarifa {
  id: number;
  producto: string;
  formato: string | null;
  unidad: string | null;
  contenido_cantidad: number | null;
  contenido_unidad: string | null;
  precio: number;
  producto_catalogo: string | null;
  confianza: string | null;
}

/** Mismo tope que la función (chat-facturas). */
export const MAX_BYTES_CONOCIMIENTO = 8 * 1024 * 1024;

export const ACEPTA_TARIFA =
  ".pdf,.xlsx,.xlsm,.xls,.csv,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp,text/csv";
export const ACEPTA_DOCUMENTO = `${ACEPTA_TARIFA},.txt,.md,text/plain`;

/** null si vale; si no, el motivo para enseñar al usuario. */
export function problemaConArchivo(archivo: { name: string; type: string; size: number }, tipo: "tarifa" | "documento"): string | null {
  const ext = tipo === "tarifa" ? /\.(pdf|xlsx|xlsm|xls|csv|png|jpe?g|webp)$/i : /\.(pdf|xlsx|xlsm|xls|csv|png|jpe?g|webp|txt|md)$/i;
  if (/\.docx?$/i.test(archivo.name)) return "Un Word no se puede leer: guárdalo antes como PDF.";
  if (!ext.test(archivo.name)) {
    return tipo === "tarifa"
      ? "Sube la tarifa en PDF, Excel (.xlsx, .xls, .csv) o foto (JPG, PNG)."
      : "Sube el documento en PDF, foto, Excel, CSV o texto (.txt).";
  }
  if (archivo.size <= 0) return "El archivo está vacío.";
  if (archivo.size > MAX_BYTES_CONOCIMIENTO) return "El archivo pesa más de 8 MB.";
  return null;
}

export type EstadoVigencia = "archivada" | "caducada" | "caduca_pronto" | "vigente";

/** Estado de una entrada para la etiqueta de la lista (`hoy` en AAAA-MM-DD). */
export function estadoVigencia(f: Pick<FuenteConocimiento, "activa" | "vigente_hasta">, hoy: string): EstadoVigencia {
  if (!f.activa) return "archivada";
  if (!f.vigente_hasta) return "vigente";
  if (f.vigente_hasta < hoy) return "caducada";
  const dias = (Date.parse(`${f.vigente_hasta}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86_400_000;
  return dias <= 15 ? "caduca_pronto" : "vigente";
}

/** Ahorro posible con las tarifas que cuentan (activas y vigentes): productos y € al año. */
export function ahorroTotal(fuentes: FuenteConocimiento[], hoy: string): { productos: number; euros: number; tarifas: number } {
  let productos = 0;
  let euros = 0;
  let tarifas = 0;
  for (const f of fuentes) {
    if (f.tipo !== "tarifa") continue;
    const e = estadoVigencia(f, hoy);
    if (e === "archivada" || e === "caducada") continue;
    tarifas++;
    productos += Number(f.resumen?.productos_interesa ?? f.resumen?.interesa ?? 0);
    euros += Number(f.resumen?.ahorro_anual_interesa ?? 0);
  }
  return { productos, euros: Math.round(euros * 100) / 100, tarifas };
}

/** 1.234,56 € (también con 4 cifras: «es-ES» no agrupa los miles por debajo de 10.000). */
export const formatoEuros = (n: number): string => {
  const [ent, dec] = Math.abs(n).toFixed(2).split(".");
  return `${n < 0 ? "-" : ""}${ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${dec} €`;
};

export const formatoFecha = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");

/** Hoy en Madrid, AAAA-MM-DD. */
export const hoyMadrid = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Europe/Madrid" });

/** Preguntas de ejemplo para el chat de Análisis. */
export const PREGUNTAS_EJEMPLO = [
  "¿Dónde está más barato el aceite de oliva?",
  "¿Qué me conviene comprar con las tarifas guardadas?",
  "¿Qué pedido mínimo y portes tiene cada proveedor?",
];

/** Una tarifa en una línea: «12 más baratos · 1.234,50 €/año». */
export function textoAhorro(r: ResumenComparacion | null): string | null {
  if (!r) return null;
  const n = Number(r.productos_interesa ?? r.interesa ?? 0);
  const e = Number(r.ahorro_anual_interesa ?? 0);
  if (n <= 0) return "Nada más barato que lo que pagas";
  return `${n} más ${n === 1 ? "barato" : "baratos"}${e > 0 ? ` · ${formatoEuros(e)}/año` : ""}`;
}
