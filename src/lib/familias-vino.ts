/**
 * Familias de vinos (17/12/2026, dueño: «que se ordene por familias también, aparte de por tintos,
 * blancos…; por ejemplo, los de Pago de Carraovejas juntos»).
 *
 * La tabla Vinos no tiene bodega, así que la familia se deduce del NOMBRE, en dos pasos:
 *
 *   1. Familias conocidas (FAMILIAS_CONOCIDAS): bodegas o grupos cuyos vinos no comparten el
 *      principio del nombre («Pago de Carraovejas», «Carraovejas El Anejón» y «Ossian» son de
 *      Pago de Carraovejas; «Único», «Valbuena» y «Alión», de Vega Sicilia). Si falta alguna o
 *      hay que mover un vino, se añade aquí.
 *   2. El resto, por el principio del nombre: se quitan añada, formato y lo que va entre
 *      paréntesis, se saltan palabras de relleno («El», «de», «Pago», «Dominio», «Pazo», nombres
 *      de pila…) hasta la primera palabra propia, y esa es la clave: «Tomás Postigo 2022» y
 *      «Tomás Postigo 5º Año» → «Tomás Postigo»; «Dominio de Calogía» no se junta con «Dominio
 *      del Pidio». Solo hay familia si al menos DOS vinos la comparten.
 *
 * Todo es puro (sin React ni red) para probarlo aparte.
 */

export interface FamiliaConocida {
  /** Nombre que se enseña. */
  nombre: string;
  /**
   * Palabras enteras (en minúsculas, sin tildes ni puntos) que tienen que estar en el nombre del
   * vino: «unico» encuentra «Único 2010», no «Monúnico».
   */
  claves: readonly string[];
}

/** Bodegas y grupos que no se pueden deducir solo del principio del nombre. Orden: la primera que encaja gana. */
export const FAMILIAS_CONOCIDAS: readonly FamiliaConocida[] = [
  { nombre: "Pago de Carraovejas", claves: ["carraovejas", "ossian", "mein", "emilio rojo", "aiurri", "milsetentayseis", "maranones"] },
  { nombre: "Vega Sicilia", claves: ["vega sicilia", "unico", "valbuena", "alion", "pintia", "macan", "oremus"] },
  { nombre: "La Rioja Alta", claves: ["la rioja alta", "aster", "vina ardanza", "vina arana", "gran reserva 904", "lagar de cervera", "torre de ona"] },
  { nombre: "Marqués de Murrieta", claves: ["marques de murrieta", "murrieta", "castillo ygay", "castillo de ygay", "capellania", "dalmau", "pazo barrantes"] },
  { nombre: "Marqués de Riscal", claves: ["marques de riscal", "riscal", "baron de chirel"] },
  { nombre: "Familia Eguren", claves: ["sierra cantabria", "san vicente", "finca el bosque", "la nieta", "teso la monja", "almirez", "victorino", "alabaster"] },
  { nombre: "Dominio de Pingus", claves: ["pingus", "psi"] },
  { nombre: "Aalto", claves: ["aalto", "aaltos"] },
  { nombre: "Rafael Palacios", claves: ["rafael palacios", "louro do bolo", "as sortes"] },
  { nombre: "Benjamín Romeo (Contador)", claves: ["benjamin romeo", "contador", "que bonito cacareaba"] },
  { nombre: "Juan Gil", claves: ["juan gil", "clio", "el nido"] },
  { nombre: "Otazu", claves: ["otazu"] },
  { nombre: "Léon Beyer", claves: ["leon beyer", "l beyer"] },
  { nombre: "Louis Roederer", claves: ["roederer"] },
  { nombre: "Moët & Chandon", claves: ["moet", "dom perignon"] },
  { nombre: "Agustí Torelló Mata", claves: ["agusti torello"] },
  { nombre: "Emilio Moro", claves: ["emilio moro"] },
];

/**
 * Palabras que no bastan para decir de qué bodega es un vino: artículos y preposiciones,
 * «Pago», «Dominio», «Pazo», «Castillo»… y nombres de pila («Juan Valdelana» y «Juan Gil» no
 * son la misma bodega). La clave sigue hasta la primera palabra que no esté aquí.
 */
const RELLENO = new Set([
  "el", "la", "los", "las", "lo", "de", "del", "do", "da", "dos", "das", "y", "e", "i", "the", "le", "les", "l", "d", "du", "des", "et",
  "pago", "dominio", "finca", "vina", "vinas", "castillo", "bodega", "bodegas", "pazo", "chateau", "clos", "quinta", "casa", "casal",
  "gran", "grand", "cuvee", "champagne", "vino", "vinos", "marques", "conde", "condesa", "baron", "senorio", "abadia", "monasterio",
  "san", "santa", "santo", "don", "dona", "mas", "cellers", "celler", "cave", "domaine", "maison", "torre", "valle", "vinedos",
  "jose", "juan", "pepe", "emilio", "rafael", "benjamin", "tomas", "louis", "leon", "philippe", "michel", "eduardo", "gerardo",
  "francisco", "agusti", "laurent", "jean", "pierre", "maria", "manuel", "antonio", "pedro", "luis", "miguel", "carlos",
  "r", "m", "gh", "j", "a",
]);

/** Minúsculas, sin tildes ni puntos ni apóstrofos; cualquier otro signo, espacio. */
export function normalizarNombreVino(valor: string | null | undefined): string {
  return (valor ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’‘`´.·]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Nombre sin lo que no es de la bodega: lo que va entre paréntesis, añadas y formatos («Magnum», «75 cl»). */
function nombreBase(nombre: string): string {
  return nombre
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(19|20)\d{2}\b/g, " ")
    .replace(/\b\d+([.,]\d+)?\s*(cl|ml|l)\b/gi, " ")
    .replace(/\bmagnum\b/gi, " ");
}

/** Familia conocida que encaja con el nombre, o null. */
export function familiaConocida(nombre: string | null | undefined): FamiliaConocida | null {
  const texto = ` ${normalizarNombreVino(nombre)} `;
  for (const familia of FAMILIAS_CONOCIDAS) {
    if (familia.claves.some((clave) => texto.includes(` ${clave} `))) return familia;
  }
  return null;
}

/**
 * Clave por el principio del nombre y cómo se enseña: las palabras hasta la primera que no es de
 * relleno («Pago de los Capellanes Crianza» → «Pago de los Capellanes»). null si no queda nada.
 */
export function clavePorNombre(nombre: string | null | undefined): { clave: string; nombre: string } | null {
  const palabras = nombreBase(nombre ?? "").split(/\s+/).filter(Boolean);
  const clave: string[] = [];
  const visibles: string[] = [];
  for (const palabra of palabras) {
    const partes = normalizarNombreVino(palabra).split(" ").filter(Boolean);
    if (partes.length === 0) continue;
    visibles.push(palabra);
    clave.push(...partes);
    if (partes.some((p) => !RELLENO.has(p) && !/^\d+$/.test(p))) {
      return { clave: clave.join(" "), nombre: visibles.join(" ") };
    }
  }
  return null;
}

export interface VinoConNombre {
  id: string;
  nombre?: string | null;
}

/**
 * Familia de cada vino (id → nombre de la familia). Solo salen los que comparten familia con
 * otro vino de la lista: un vino solo no forma familia.
 */
export function familiasDeVinos(vinos: readonly VinoConNombre[]): Map<string, string> {
  const grupos = new Map<string, { nombre: string; ids: string[] }>();
  for (const vino of vinos) {
    const conocida = familiaConocida(vino.nombre);
    const porNombre = conocida ? null : clavePorNombre(vino.nombre);
    const clave = conocida ? `conocida:${conocida.nombre}` : porNombre ? `nombre:${porNombre.clave}` : null;
    if (!clave) continue;
    const grupo = grupos.get(clave) ?? { nombre: conocida?.nombre ?? porNombre!.nombre, ids: [] };
    grupo.ids.push(vino.id);
    grupos.set(clave, grupo);
  }
  const nombres = new Map(vinos.map((v) => [v.id, v.nombre ?? ""]));
  const familias = new Map<string, string>();
  for (const [clave, { nombre, ids }] of grupos) {
    if (ids.length < 2) continue;
    const visible = clave.startsWith("nombre:") ? alargarNombre(nombre, ids.map((id) => nombres.get(id) ?? "")) : nombre;
    for (const id of ids) familias.set(id, visible);
  }
  return familias;
}

/** Palabras que unen el nombre de una bodega: «Casar de Burbia», «Juvé & Camps», «Pícaro del Águila». */
const UNION = new Set(["de", "del", "da", "do", "y", "i", "&"]);

/**
 * La familia deducida por el nombre se queda en la primera palabra propia («Casar»); si TODOS sus
 * vinos siguen igual con «de …», «& …» o una inicial, se alarga («Casar de Burbia», «Juvé & Camps»,
 * «Comando G»). No se alarga con palabras del vino («Pazo Señorans Albariño» → «Pazo Señorans»).
 */
function alargarNombre(nombre: string, nombresVinos: string[]): string {
  const listas = nombresVinos.map((n) => nombreBase(n).split(/\s+/).filter(Boolean));
  const igual = (i: number) => {
    const primera = listas[0][i];
    return primera !== undefined && listas.every((l) => l[i] !== undefined && normalizarNombreVino(l[i]) === normalizarNombreVino(primera));
  };
  let n = nombre.split(/\s+/).filter(Boolean).length;
  const palabras = listas[0];
  for (;;) {
    const siguiente = palabras[n];
    if (siguiente === undefined || !igual(n)) break;
    if (UNION.has(normalizarNombreVino(siguiente) || siguiente) && igual(n + 1)) n += 2;
    else if (/^\p{Lu}$/u.test(siguiente)) n += 1;
    else break;
  }
  return palabras.slice(0, n).join(" ");
}

const comparar = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "base" });

export interface GrupoFamilia<T> {
  /** Nombre de la familia, o null para «Resto de vinos» (los que no comparten bodega con otro). */
  familia: string | null;
  vinos: T[];
}

/**
 * Agrupa por familia: primero las familias (por nombre) y, al final, el resto de vinos. Dentro de
 * cada grupo, el orden que ya traía la lista (por tipo y categoría) se respeta si `mantenerOrden`;
 * si no, por nombre.
 */
export function agruparPorFamilia<T extends VinoConNombre>(vinos: readonly T[], { mantenerOrden = true } = {}): GrupoFamilia<T>[] {
  const familias = familiasDeVinos(vinos);
  const porFamilia = new Map<string, T[]>();
  const resto: T[] = [];
  for (const vino of vinos) {
    const familia = familias.get(vino.id);
    if (!familia) {
      resto.push(vino);
      continue;
    }
    const lista = porFamilia.get(familia) ?? [];
    lista.push(vino);
    porFamilia.set(familia, lista);
  }
  const ordenar = (lista: T[]) => (mantenerOrden ? lista : [...lista].sort((a, b) => comparar(a.nombre ?? "", b.nombre ?? "")));
  const grupos: GrupoFamilia<T>[] = [...porFamilia.entries()]
    .sort(([a], [b]) => comparar(a, b))
    .map(([familia, lista]) => ({ familia, vinos: ordenar(lista) }));
  if (resto.length) grupos.push({ familia: null, vinos: [...resto].sort((a, b) => comparar(a.nombre ?? "", b.nombre ?? "")) });
  return grupos;
}

/**
 * Orden plano por familia: los de la misma familia, juntos y en el sitio de su familia
 * (alfabético entre los demás nombres); dentro, por nombre. Para listas sin cabeceras.
 */
export function ordenarPorFamilia<T extends VinoConNombre>(vinos: readonly T[]): T[] {
  const familias = familiasDeVinos(vinos);
  return [...vinos].sort((a, b) => {
    const fa = familias.get(a.id) ?? a.nombre ?? "";
    const fb = familias.get(b.id) ?? b.nombre ?? "";
    return comparar(fa, fb) || comparar(a.nombre ?? "", b.nombre ?? "");
  });
}
