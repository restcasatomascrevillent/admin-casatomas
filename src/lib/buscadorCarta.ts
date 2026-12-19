/**
 * Buscador de la carta del panel (19/12/2026, petición del dueño): busca a la vez en platos, bebidas, vinos y
 * cócteles, sin distinguir mayúsculas ni tildes («coctel» encuentra «Cóctel»), en el nombre, la descripción, la
 * categoría y, en los vinos, también en la denominación, la región, el país y la uva.
 */

/** Minúsculas, sin tildes ni diéresis y sin espacios de sobra. */
export function normalizarBusqueda(texto: string | null | undefined): string {
  return (texto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Campos de texto en los que se busca (los que no tenga un elemento se ignoran). */
const CAMPOS_BUSQUEDA = [
  "nombre",
  "descripcion",
  "categoria",
  "denominacion_origen",
  "ubicacion_region",
  "ubicacion_pais",
  "ingredientes",
] as const;

type ElementoBuscable = Partial<Record<(typeof CAMPOS_BUSQUEDA)[number], string | null>>;

/**
 * ¿Coincide el elemento con lo buscado? Cada palabra tiene que aparecer en alguno de sus campos, en cualquier
 * orden («ribera tinto» encuentra un tinto de Ribera del Duero). Sin nada escrito, todo coincide.
 */
export function coincideBusqueda(elemento: ElementoBuscable, busqueda: string): boolean {
  const palabras = normalizarBusqueda(busqueda).split(" ").filter(Boolean);
  if (palabras.length === 0) return true;
  const texto = CAMPOS_BUSQUEDA.map((campo) => normalizarBusqueda(elemento[campo])).join(" \n ");
  return palabras.every((palabra) => texto.includes(palabra));
}
