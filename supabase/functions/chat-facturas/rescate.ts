// ─── Rescates de la retrospectiva del 12/12/2026 ─────────────────────────────
//  Leídas las 123 conversaciones guardadas, cuatro fallos se repetían y no
//  dependen de cómo redacte el modelo: se arreglan aquí, en el programa.
//
//   1. Proveedor arrastrado. «Almirez» justo después de preguntar por un
//      proveedor «Almirante»: el modelo buscó Almirez SOLO en Almirante y
//      contestó «no hay compras». Si el proveedor del filtro no está nombrado
//      en la pregunta y no sale nada, se repite sin proveedor.
//   2. Negativa sin buscar. «Pago de cursus precio» → «Solo puedo consultar
//      facturas…» sin ninguna consulta. Antes de aceptar esa respuesta se
//      busca el texto como producto.
//   3. Precio por la consulta de litros. «Precio vino Carraovejas» fue a
//      volumen_comprado y dio «no encuentro». Un precio de un producto
//      concreto va siempre por compras_producto.
//   4. Una consulta por proveedor. «¿Qué proveedor me vende pluma ibérica más
//      barato?» costó 12 consultas cuando la primera ya traía todos. Lo ya
//      consultado en la misma respuesta no se vuelve a pedir.
//
//  Módulo puro (sin red): lo usan herramientas.ts y bucle.ts.

const norm = (v: unknown): string =>
  String(v ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9ñ\s]/g, " ").replace(/\s+/g, " ").trim();

/** Palabras de un nombre de proveedor que no lo identifican («Grupo», «S.L.», «Distribuciones»…). */
const VACIAS_PROVEEDOR = new Set([
  "grupo", "distribuciones", "distribuidora", "comercial", "suministros", "hermanos", "hnos", "hijos", "bodegas", "bodega",
  "sociedad", "cooperativa", "compania", "cia", "sl", "slu", "sa", "sau", "sll", "scl", "cb", "the", "del", "los", "las", "de", "la", "el", "y",
]);

/** ¿La pregunta nombra a ese proveedor? (alguna palabra propia de su nombre, de 3 letras o más). */
export function proveedorNombrado(proveedor: unknown, pregunta: unknown): boolean {
  const palabras = norm(proveedor).split(" ").filter((w) => w.length >= 3 && !VACIAS_PROVEEDOR.has(w));
  if (palabras.length === 0) return true; // sin nombre que comprobar: no se toca
  const p = ` ${norm(pregunta)} `;
  return palabras.some((w) => p.includes(` ${w} `) || (w.length >= 5 && p.includes(w.slice(0, -1))));
}

export const notaSinProveedor = (proveedor: string): string =>
  `El usuario NO nombro a «${proveedor}» en esta pregunta (venia de la anterior) y a ese proveedor no hay compras de este producto: ` +
  "esta busqueda es en TODOS los proveedores. Si trae compras, contesta con ellas diciendo de que proveedor son; no digas que no hay.";

/** «precio», «a cuánto», «cuánto cuesta/vale/sale», «coste»… */
export function esPreguntaDePrecio(pregunta: unknown): boolean {
  return /(^| )(precios?|costes?|cuesta[n]?|vale[n]?|a cuanto|cuanto (me |nos )?(sale|cuesta|vale|cobra)|a como)( |$)/.test(norm(pregunta));
}

/** La pregunta pide cantidades (litros, kilos, botellas, cuántos…), no un precio de compra. */
export function pideCantidad(pregunta: unknown): boolean {
  return /(^| )(litros?|kilos?|kg|botellas|cajas|barriles|unidades|cuant[oa]s|cantidad(es)?|volumen|consumo)( |$)/.test(norm(pregunta));
}

export const notaDesvioPrecio = (producto: string): string =>
  `Pregunta de PRECIO de «${producto}»: se ha contestado con compras_producto (precio de la ultima factura), no con volumen_comprado.`;

// ─── Negativa sin haber buscado ──────────────────────────────────────────────

/** «Solo puedo consultar facturas…», «no puedo ayudarte con eso»: la respuesta de «eso no es de facturas». */
export function pareceNegativa(respuesta: unknown): boolean {
  const r = norm(respuesta);
  // Empieza por la negativa y no trae cifras: una respuesta con datos que diga «solo puedo darte…» no lo es.
  if (!r || r.length > 400 || /\d/.test(r)) return false;
  return /^((lo siento|perdona|disculpa|vaya) )?((solo|unicamente) (puedo|respondo|contesto|atiendo)|no puedo (ayudar|responder|contestar)[a-z]*)( |$)/.test(r);
}

/** Palabras que acompañan a un nombre de producto en una pregunta y no son parte de él. */
const RELLENO = new Set([
  "precio", "precios", "coste", "costes", "cuesta", "cuestan", "vale", "valen", "sale", "salen", "cuanto", "cuanta", "como", "a",
  "dime", "dame", "quiero", "saber", "ver", "busca", "buscar", "por", "favor", "compro", "compramos", "compra", "me", "nos", "que", "cual",
  "es", "esta", "el", "la", "los", "las", "un", "una", "del", "al", "ultimo", "ultima", "actual", "hoy", "ahora",
]);

/**
 * El producto que nombra una pregunta corta («Pago de cursus precio» → «pago de cursus»):
 * la pregunta sin las palabras de relleno de los extremos. null si no queda un nombre
 * (menos de 3 letras, más de 6 palabras o un saludo).
 */
export function productoDePregunta(pregunta: unknown): string | null {
  const palabras = norm(pregunta).split(" ").filter(Boolean);
  while (palabras.length > 0 && (RELLENO.has(palabras[0]) || palabras[0] === "de")) palabras.shift();
  while (palabras.length > 0 && (RELLENO.has(palabras[palabras.length - 1]) || palabras[palabras.length - 1] === "de")) palabras.pop();
  const utiles = palabras.filter((w) => !RELLENO.has(w) && w !== "de" && w !== "y");
  if (utiles.length === 0 || palabras.length > 6 || utiles.join("").length < 3) return null;
  if (/^(hola|buenas|buenos|gracias|adios|vale|ok|si|no)( |$)/.test(palabras.join(" "))) return null;
  return palabras.join(" ");
}

/**
 * Producto que hay que buscar antes de dar por buena una negativa del modelo:
 * solo si la respuesta es de «eso no es de facturas» y la pregunta nombra algo.
 */
export function productoARescatar(pregunta: unknown, respuesta: unknown): string | null {
  return pareceNegativa(respuesta) ? productoDePregunta(pregunta) : null;
}

// ─── Consultas repetidas en la misma respuesta ───────────────────────────────

/** Lo ya consultado en esta petición. */
export interface Consultado {
  /** Llamadas hechas (herramienta + argumentos). */
  llamadas: Set<string>;
  /** Productos ya pedidos a compras_producto SIN proveedor (el resultado trae todos los proveedores). */
  productosEnteros: Set<string>;
}

export const nuevoConsultado = (): Consultado => ({ llamadas: new Set(), productosEnteros: new Set() });

function claveLlamada(nombre: string, args: unknown): string {
  const a = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const limpio = Object.keys(a).sort().filter((k) => a[k] !== null && a[k] !== undefined && a[k] !== "")
    .map((k) => [k, typeof a[k] === "string" ? norm(a[k]) : a[k]]);
  return `${nombre}:${JSON.stringify(limpio)}`;
}

/**
 * Si esta llamada no aporta nada nuevo, lo que se le contesta al modelo en vez de consultar:
 * la misma llamada ya hecha, o compras_producto por un proveedor (que la pregunta no nombra)
 * de un producto que ya se trajo con todos sus proveedores. null = hay que consultarla.
 */
export function consultaRepetida(nombre: string, args: unknown, pregunta: string, c: Consultado): { ya_consultado: true; nota: string } | null {
  if (c.llamadas.has(claveLlamada(nombre, args))) {
    return { ya_consultado: true, nota: "Esta misma consulta ya esta hecha en esta respuesta: usa aquel resultado. No la repitas." };
  }
  const a = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  if (nombre === "compras_producto" && norm(a.proveedor) && c.productosEnteros.has(norm(a.producto)) && !proveedorNombrado(a.proveedor, pregunta)) {
    return {
      ya_consultado: true,
      nota: "La consulta anterior de este producto ya trae TODOS sus proveedores (por_proveedor), cada uno con su ultimo precio: " +
            "contesta con ella. No consultes proveedor por proveedor.",
    };
  }
  return null;
}

/** Apunta una llamada que ha devuelto datos (las fallidas y los «no hay» se pueden reintentar). */
export function apuntarConsulta(nombre: string, args: unknown, c: Consultado): void {
  c.llamadas.add(claveLlamada(nombre, args));
  const a = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  if (nombre === "compras_producto" && !norm(a.proveedor) && norm(a.producto)) c.productosEnteros.add(norm(a.producto));
}
