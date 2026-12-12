// ─── Rappels: «y si se cumple el rappel te saldría a…» (12/12/2026) ──────────
//  Un rappel es la bonificación que da un proveedor al llegar a un volumen de
//  compras en un periodo (migración 20261230100000_proveedores_rappels). Se
//  configura en la ficha del proveedor. Cuando el chat da el precio de un
//  producto, debajo va cuánto saldría con el rappel de ese proveedor.
//
//  Las cuentas se hacen AQUÍ (el modelo no calcula, regla 6): el resultado de
//  la consulta lleva un bloque `rappel` con las frases ya redactadas, igual
//  que `vino_carta`. Módulo puro (sin red) para poder probarlo con vitest.

/** RPC que contestan «a cuánto compro X»: solo esas llevan el bloque de rappel. */
export const esConsultaDePrecio = (rpc: string): boolean =>
  rpc === "compras_producto_agente" || rpc === "historial_precios_agente";

/** Proveedores a los que se les busca rappel en una respuesta y rappels por proveedor. */
export const MAX_PROVEEDORES_RAPPEL = 4;
export const MAX_RAPPELS_PROVEEDOR = 2;

export interface PrecioProveedor {
  proveedor: string;
  precio: number;
  unidad?: string;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const txt = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const clave = (v: string): string => v.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();

/**
 * Precio de factura por proveedor que trae el resultado: primero el de la última
 * factura y después el último de cada proveedor (el coste real si hay unidades sin cargo).
 */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function preciosDeResultado(data: any): { precios: PrecioProveedor[]; producto: string | null } {
  const precios: PrecioProveedor[] = [];
  if (!data || typeof data !== "object" || Array.isArray(data) || data.error !== undefined || data.sin_datos === true) {
    return { precios, producto: null };
  }
  const vistos = new Set<string>();
  const añadir = (proveedor: unknown, precio: unknown, unidad: unknown) => {
    const p = txt(proveedor);
    const n = num(precio);
    if (!p || n === null || n <= 0 || vistos.has(clave(p)) || precios.length >= MAX_PROVEEDORES_RAPPEL) return;
    vistos.add(clave(p));
    precios.push({ proveedor: p, precio: n, ...(txt(unidad) ? { unidad: txt(unidad) } : {}) });
  };
  const u = data.ultima_factura && typeof data.ultima_factura === "object" ? data.ultima_factura : null;
  if (u) añadir(u.proveedor, u.precio_unitario, u.unidad);
  if (Array.isArray(data.por_proveedor)) {
    for (const p of data.por_proveedor) añadir(p?.proveedor, p?.ultimo_coste_efectivo ?? p?.ultimo_precio, p?.unidad);
  }
  return { precios, producto: u ? txt(u.producto) || null : null };
}

// ─── Formato español ─────────────────────────────────────────────────────────

const miles = (entero: string): string => entero.replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** 1234.5 → «1.234,50»; con `decimales` 0 → «1.235». */
export function numeroEs(n: number, decimales = 2): string {
  const [e, d] = Math.abs(n).toFixed(decimales).split(".");
  return `${n < 0 ? "-" : ""}${miles(e)}${d ? `,${d}` : ""}`;
}

/** Precio: 2 decimales, 4 por debajo de 1 € (como las líneas de factura). */
export const precioEs = (n: number): string => `${numeroEs(n, n < 1 ? 4 : 2)} €`;

/** Porcentaje sin ceros de sobra: 3 → «3 %», 2.5 → «2,5 %». */
export const pctEs = (n: number): string => `${String(Math.round(n * 100) / 100).replace(".", ",")} %`;

/** Cantidad en la medida del rappel: «18.500 €», «1.200 l», «350,5 kg». */
export function cantidadEs(n: number, medida: unknown): string {
  const s = Number.isInteger(n) ? numeroEs(n, 0) : numeroEs(n, 2).replace(/,?0+$/, "");
  return `${s} ${medida === "litros" ? "l" : medida === "kilos" ? "kg" : "€"}`;
}

/** «2026-12-31» → «31/12/2026». */
export const fechaEs = (iso: unknown): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(txt(iso));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : txt(iso);
};

/** Precio con el rappel aplicado (el modelo lo copia, no lo calcula). */
export function precioConRappel(precio: number, pct: number): number {
  const neto = precio * (1 - pct / 100);
  const dec = neto < 1 ? 4 : 2;
  return Math.round(neto * 10 ** dec) / 10 ** dec;
}

// ─── Frases ──────────────────────────────────────────────────────────────────

/** Un rappel tal como lo devuelve proveedores_rappel_estado (solo lo que se usa aquí). */
interface Rappel {
  proveedor?: unknown;
  /** Textos con los que se pidió su proveedor (el nombre de la factura puede no ser el canónico). */
  pedido?: unknown;
  nombre?: unknown;
  hasta?: unknown;
  medida?: unknown;
  categoria?: unknown;
  premio?: unknown;
  acumulado?: unknown;
  aplica?: unknown;
  alcanzado?: { desde?: unknown; valor?: unknown; pct?: unknown } | null;
  siguiente?: { desde?: unknown; valor?: unknown; pct?: unknown; falta?: unknown } | null;
  proyeccion?: unknown;
  proyeccion_llega?: unknown;
}

/** «3 %» o, si el premio es un importe fijo, «500 €, un 2,5 %». */
function premioEs(r: Rappel, t: { valor?: unknown; pct?: unknown }, pct: number): string {
  const valor = num(t.valor);
  return r.premio === "importe" && valor !== null ? `${cantidadEs(valor, "importe")}, un ${pctEs(pct)}` : pctEs(pct);
}

/**
 * Las frases de UN rappel para UN precio: el tramo ya alcanzado («te sale a»)
 * y el siguiente («si se cumple… te saldría a»). Vacío si no hay nada que decir.
 */
export function frasesRappel(r: Rappel, precio: number): string[] {
  const nombre = txt(r.nombre) || "sin nombre";
  const acumulado = num(r.acumulado) ?? 0;
  const llevas = `llevas ${cantidadEs(acumulado, r.medida)}`;
  const ambito = txt(r.categoria);
  // Rappel limitado a una familia y no se sabe si este producto es de ella: se dice.
  const condicion = ambito && r.aplica !== true ? `Solo si este producto cuenta como ${ambito}: ` : "";
  const sobre = ambito && r.aplica === true ? ` en ${ambito}` : "";
  const frases: string[] = [];

  const alc = r.alcanzado && typeof r.alcanzado === "object" ? r.alcanzado : null;
  const pctAlc = alc ? num(alc.pct) : null;
  if (alc && pctAlc !== null && pctAlc > 0) {
    frases.push(
      `${condicion}Rappel «${nombre}» ya alcanzado (${premioEs(r, alc, pctAlc)} por pasar de ` +
      `${cantidadEs(num(alc.desde) ?? 0, r.medida)}${sobre}; ${llevas}): te sale a ${precioEs(precioConRappel(precio, pctAlc))} ` +
      `en vez de ${precioEs(precio)}.`,
    );
  }

  const sig = r.siguiente && typeof r.siguiente === "object" ? r.siguiente : null;
  const pctSig = sig ? num(sig.pct) : null;
  if (sig && pctSig !== null && pctSig > 0) {
    const objetivo = cantidadEs(num(sig.desde) ?? 0, r.medida);
    const falta = num(sig.falta);
    const faltan = falta !== null ? `faltan ${cantidadEs(falta, r.medida)}` : "";
    const ritmo = num(r.proyeccion) !== null && typeof r.proyeccion_llega === "boolean"
      ? ` Al ritmo actual acabarías en ${cantidadEs(Math.round(num(r.proyeccion) as number), r.medida)}: ${r.proyeccion_llega ? "llegarías" : "no llegarías"}.`
      : "";
    const saldria = `te saldría a ${precioEs(precioConRappel(precio, pctSig))} en vez de ${precioEs(precio)}.`;
    frases.push(
      frases.length > 0
        ? `Si llegas a ${objetivo} antes del ${fechaEs(r.hasta)}${faltan ? ` (${faltan})` : ""} sube ${r.premio === "importe" ? "a" : "al"} ${premioEs(r, sig, pctSig)}: ${saldria}${ritmo}`
        : `${condicion}Si se cumple el rappel «${nombre}» (${premioEs(r, sig, pctSig)} al llegar a ${objetivo}${sobre} antes del ` +
          `${fechaEs(r.hasta)}; ${[llevas, faltan].filter(Boolean).join(", ")}): ${saldria}${ritmo}`,
    );
  }
  return frases;
}

export const NOTA_RAPPEL =
  "El proveedor tiene un rappel (bonificacion por volumen de compras) configurado. Da PRIMERO el precio de factura como siempre y, " +
  "DEBAJO, en linea aparte, copia las frases de `lineas` del proveedor de ese precio, tal cual (cifras ya calculadas: no las " +
  "recalcules ni las apliques a otro proveedor). El rappel se cobra al cerrar el periodo: no rebaja la factura.";

export interface BloqueRappel {
  como_leer: string;
  proveedores: { proveedor: string; precio_factura: number; unidad?: string; lineas: string[] }[];
}

const esDelProveedor = (r: Rappel, proveedor: string): boolean =>
  clave(txt(r.proveedor)) === clave(proveedor) ||
  (Array.isArray(r.pedido) && r.pedido.some((t) => clave(txt(t)) === clave(proveedor)));

/**
 * Bloque `rappel` del resultado: por cada proveedor con precio y rappel vigente,
 * las frases listas. null si ningún proveedor del resultado tiene rappel.
 */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function bloqueRappel(precios: PrecioProveedor[], respuesta: any): BloqueRappel | null {
  const rappels: Rappel[] = respuesta && typeof respuesta === "object" && Array.isArray(respuesta.rappels) ? respuesta.rappels : [];
  if (rappels.length === 0 || precios.length === 0) return null;
  const proveedores: BloqueRappel["proveedores"] = [];
  for (const p of precios) {
    const suyos = rappels.filter((r) => r && typeof r === "object" && r.aplica !== false && esDelProveedor(r, p.proveedor));
    const lineas = suyos.slice(0, MAX_RAPPELS_PROVEEDOR).flatMap((r) => frasesRappel(r, p.precio));
    if (lineas.length > 0) {
      proveedores.push({ proveedor: p.proveedor, precio_factura: p.precio, ...(p.unidad ? { unidad: p.unidad } : {}), lineas });
    }
  }
  return proveedores.length > 0 ? { como_leer: NOTA_RAPPEL, proveedores } : null;
}

/** Cómo contestar a «¿cómo voy con el rappel de X?» (herramienta `rappels`). */
export const NOTA_RESPUESTA_RAPPELS =
  "Rappels configurados (bonificacion por volumen). De cada uno di: proveedor, nombre, periodo (desde-hasta), acumulado en su medida " +
  "(importe = EUR sin IVA; litros; kilos), el tramo alcanzado (alcanzado: pct y premio_eur ganado hasta hoy) y el siguiente " +
  "(siguiente: desde, falta, pct y premio_eur al llegar). proyeccion = donde se acabaria al ritmo actual; proyeccion_llega dice si " +
  "se alcanza el siguiente tramo. estado futuro/terminado: dilo. sin_rappel: no hay ninguno configurado para ese proveedor " +
  "(se configuran en Facturas > Proveedores, en la ficha del proveedor). No calcules nada: usa estas cifras.";
