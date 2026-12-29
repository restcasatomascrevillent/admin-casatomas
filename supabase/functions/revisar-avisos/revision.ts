// ============================================================================
//  revisar-avisos · revisión de avisos de madrugada (29/12/2026, migración
//  20270109100000_avisos_revision_nocturna)
// ----------------------------------------------------------------------------
//  Pablo: «una tarea programada cada día de madrugada que sea revisión avisos,
//  que tire contra la API, que revise los avisos y lo arregle todo». Por
//  tarjeta: «Corregir y también borrar».
//
//  La base de datos prepara los CASOS de la noche (documentos con avisos de
//  lectura, con un aviso de importe inusual / proveedor nuevo / precio, o
//  posibles duplicados). Aquí, para cada caso, se le enseña a Claude el
//  documento ORIGINAL (foto o PDF) junto a lo que hay guardado, y Claude dice:
//
//    · correcto         lo guardado coincide con el papel;
//    · corregir         con las correcciones de cabecera y de líneas;
//    · duplicado        es el mismo documento que su «gemelo»;
//    · no_es_documento  no es una factura ni un albarán (un menú, una comanda…);
//    · incompleto       falta una hoja, o es solo una hoja de otro documento;
//    · ilegible         no se puede leer con seguridad.
//
//  Qué se hace con cada veredicto lo decide la base de datos
//  (avisos_revision_aplicar), con copia de lo que había y sin quedarse con una
//  corrección que no cuadre. Aquí no se escribe nada en facturas.
//
//  Sin Deno.env ni SDK: los tests lo llaman directo.
// ============================================================================

import { type EsquemaJson, enumTexto, lista, nulo, objeto, texto, textoONulo } from "../_shared/ia/esquema.ts";

export const VEREDICTOS = ["correcto", "corregir", "duplicado", "no_es_documento", "incompleto", "ilegible"] as const;
export type Veredicto = (typeof VEREDICTOS)[number];
export const ACCIONES_LINEA = ["cambiar", "borrar", "nueva"] as const;
export type AccionLinea = (typeof ACCIONES_LINEA)[number];

const numeroONulo = (): EsquemaJson => ({ anyOf: [{ type: "number" }, nulo()] });
const enteroONulo = (): EsquemaJson => ({ anyOf: [{ type: "integer" }, nulo()] });

export const ESQUEMA_VEREDICTO: EsquemaJson = objeto({
  veredicto: enumTexto(VEREDICTOS),
  confianza: { type: "number" },
  explicacion: texto(),
  cabecera: objeto({
    numero_documento: textoONulo(),
    fecha: textoONulo(),
    subtotal: numeroONulo(),
    iva: numeroONulo(),
    retencion_irpf: numeroONulo(),
    total: numeroONulo(),
    proveedor_id: enteroONulo(),
  }),
  lineas: lista(objeto({
    accion: enumTexto(ACCIONES_LINEA),
    id: enteroONulo(),
    nombre: textoONulo(),
    cantidad: numeroONulo(),
    unidad: textoONulo(),
    precio_unitario: numeroONulo(),
    total: numeroONulo(),
    iva_pct: numeroONulo(),
  })),
});

export interface LineaGuardada {
  id: number;
  nombre: string | null;
  cantidad: number | null;
  unidad: string | null;
  precio_unitario: number | null;
  descuento_pct?: number | null;
  total: number | null;
  iva_pct: number | null;
  pagina?: number | null;
}

export interface PaginaOriginal {
  numero: number;
  path: string;
  mime: string;
  bytes: number;
}

export interface Caso {
  caso_id: number;
  factura_id: number;
  motivos: string[];
  existe: boolean;
  cabecera: Record<string, unknown> | null;
  alertas: { codigo: string | null; mensaje: string | null }[] | null;
  lineas: LineaGuardada[];
  avisos: { tipo: string; titulo: string | null; mensaje: string | null }[];
  gemelo: (Record<string, unknown> & { id: number; lineas?: unknown[] }) | null;
  proveedores_parecidos: { id: number; nombre: string; cif: string | null }[];
  original: { drive_url: string | null; archivo_path: string | null; paginas: PaginaOriginal[] } | null;
}

export interface LoteCasos {
  dia: string;
  pendientes: number;
  lote: Caso[];
}

export interface CambioLinea {
  accion: AccionLinea;
  id: number | null;
  nombre: string | null;
  cantidad: number | null;
  unidad: string | null;
  precio_unitario: number | null;
  total: number | null;
  iva_pct: number | null;
}

export interface ResultadoRevision {
  veredicto: Veredicto;
  confianza: number;
  explicacion: string;
  cabecera: {
    numero_documento: string | null;
    fecha: string | null;
    subtotal: number | null;
    iva: number | null;
    retencion_irpf: number | null;
    total: number | null;
    proveedor_id: number | null;
  };
  lineas: CambioLinea[];
  modelo?: string;
}

/** Una pieza del original, lista para enseñársela a Claude. */
export interface Pieza {
  mime: string;
  base64: string;
}

/** Tipos que Claude lee. HEIC/TIFF/BMP no: el caso queda como fallo con ese motivo. */
export const MIMES_LEGIBLES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif"];
/** Tope de lo que se manda en una petición (los originales llegan a 10 MB por pieza). */
export const MAX_BYTES_ORIGINAL = 18 * 1024 * 1024;
export const MAX_PIEZAS = 12;

export const SISTEMA = `Eres el revisor de las facturas y albaranes de proveedor de un restaurante de Crevillent (Alicante). El panel los lee solo con una IA de visión y a veces se equivoca. Tu trabajo es comparar LO GUARDADO en el panel con el DOCUMENTO ORIGINAL que te adjunto (foto o PDF) y decir qué hay que hacer. Lo que digas se aplica solo, de madrugada, sin que nadie lo mire antes: sé exacto y prudente.

Manda siempre el papel. No inventes ni «arregles» para que cuadre: copia lo que pone el documento.

VEREDICTOS
- "correcto": lo guardado coincide con el papel en lo que importa (proveedor, número, fecha, importes y líneas). Diferencias sin importancia (mayúsculas, abreviaturas del nombre de un producto) no cuentan. Si los avisos del panel dicen que algo no cuadra pero el papel dice lo mismo que lo guardado, es "correcto": explica por qué no cuadra (por ejemplo, un cargo que el papel no detalla).
- "corregir": algo está mal leído y sabes con seguridad qué pone el papel. Devuelve SOLO los cambios.
- "duplicado": solo si te doy un «gemelo» y el original es el mismo documento que el gemelo (mismo proveedor, mismo número o mismo día, mismas líneas e importe). Si el parecido viene de un número mal leído y en realidad son dos documentos distintos, NO es duplicado: es "corregir" con el número bueno.
- "no_es_documento": el original no es una factura, un albarán, un tique ni una nota de compra de un proveedor (un menú, una comanda, una foto que no viene a cuento, un folleto).
- "incompleto": falta una hoja (los totales o las líneas no están en lo que ves), o lo guardado es solo una hoja de un documento más largo que está guardado aparte.
- "ilegible": no se lee con la seguridad que hace falta (foto movida, cortada, a mano e indescifrable).

CÓMO CORREGIR
- cabecera: pon un valor SOLO en lo que haya que cambiar; lo demás, null. fecha en AAAA-MM-DD. subtotal = base imponible sin IVA; iva = cuota de IVA; total = lo que se paga. Si el documento es un albarán sin importes, no inventes totales.
- cabecera.proveedor_id: solo si el proveedor guardado está mal leído y el bueno es uno de la lista «Proveedores parecidos» que te doy; pon su id. Si no está en la lista, déjalo null y dilo en la explicación.
- lineas: una entrada por cada línea que cambie.
  · "cambiar": con el id de la línea guardada; pon valor solo en los campos que cambian (los demás, null).
  · "borrar": con el id de una línea que no está en el papel (repetida, o de otro documento que se ve debajo).
  · "nueva": id null; una línea del papel que falta (nombre y total obligatorios; cantidad, unidad, precio_unitario e iva_pct si se leen). Incluye portes, envases o cargos que el papel traiga como línea.
- total de una línea = importe de la línea SIN IVA, con su descuento aplicado. precio_unitario × cantidad debe dar el total (salvo descuento).
- unidad: «kg» si se vende al peso, «ud», «caja», «l», «docena»… como en el papel.
- Las líneas, una vez corregidas, tienen que sumar el subtotal del papel; y subtotal + iva (− retención) el total. Compruébalo antes de contestar. Si no consigues que cuadre copiando el papel, no es "corregir" con dudas: baja la confianza o usa "incompleto".

CONFIANZA (0 a 1): cuánto de seguro estás del veredicto Y de cada cifra que cambias. 0,9 o más solo si lo lees sin ninguna duda. Con letra a mano difícil o foto regular, menos de 0,8: no se tocará nada y lo mirará el dueño.

EXPLICACION: una a tres frases en español de España, claras para el dueño, sin jerga: qué estaba mal y qué has cambiado (con las cifras), o por qué está bien, o qué tiene que hacer él.`;

const corto = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const cifra = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

const TITULO_MOTIVO: Record<string, string> = {
  avisos: "El panel tiene avisos de lectura en este documento (abajo).",
  importe: "El panel avisa de que su importe es mucho mayor de lo normal en este proveedor: comprueba que el total esté bien leído.",
  proveedor: "Es el primer documento de este proveedor: comprueba que el proveedor esté bien leído y no sea uno de los parecidos.",
  duplicado: "Puede ser el mismo documento que su «gemelo» (abajo), subido dos veces.",
  precio: "El panel avisa de una subida o bajada de precio en una de sus líneas: comprueba cantidades, unidades y precios de las líneas.",
};

/** Lo que se sabe del documento, en texto (lo guardado, los avisos y el gemelo). */
export function mensajeCaso(c: Caso, numPiezas: number): string {
  const cab = c.cabecera ?? {};
  const out: string[] = [
    `Documento ${c.factura_id} guardado en el panel:`,
    `- Tipo: ${cifra(cab.tipo)} · Proveedor: ${corto(cab.proveedor, 160) || "—"} (id ${cifra(cab.proveedor_id)}, CIF ${cifra(cab.cif)})`,
    `- Número: ${cifra(cab.numero_documento)} · Fecha: ${cifra(cab.fecha)}`,
    `- Base (subtotal): ${cifra(cab.subtotal)} · IVA: ${cifra(cab.iva)} · Retención: ${cifra(cab.retencion_irpf)} · Total: ${cifra(cab.total)}`,
    "",
    "Por qué se revisa:",
    ...c.motivos.map((m) => `- ${TITULO_MOTIVO[m] ?? m}`),
  ];
  if (c.alertas?.length) {
    out.push("", "Avisos de lectura del panel:", ...c.alertas.map((a) => `- [${a.codigo ?? "?"}] ${corto(a.mensaje, 400)}`));
  }
  if (c.avisos.length) {
    out.push("", "Avisos al dueño:", ...c.avisos.map((a) => `- ${corto(a.titulo, 160)}: ${corto(a.mensaje, 500)}`));
  }
  out.push("", `Líneas guardadas (${c.lineas.length}): id | nombre | cantidad | unidad | precio unitario | dto % | total sin IVA | IVA %`);
  for (const l of c.lineas.slice(0, 250)) {
    out.push(`${l.id} | ${corto(l.nombre, 120)} | ${cifra(l.cantidad)} | ${cifra(l.unidad)} | ${cifra(l.precio_unitario)} | ${cifra(l.descuento_pct)} | ${cifra(l.total)} | ${cifra(l.iva_pct)}`);
  }
  if (c.lineas.length > 250) out.push(`… y ${c.lineas.length - 250} líneas más.`);
  if (c.gemelo) {
    const g = c.gemelo;
    out.push(
      "",
      `Gemelo (documento ${g.id}, ${g.verificada ? "ya revisado" : "sin revisar"}): ${cifra(g.tipo)} · ${corto(g.proveedor, 160)} · nº ${cifra(g.numero_documento)} · ${cifra(g.fecha)} · base ${cifra(g.subtotal)} · IVA ${cifra(g.iva)} · total ${cifra(g.total)}`,
      ...((Array.isArray(g.lineas) ? g.lineas : []) as Record<string, unknown>[]).slice(0, 80)
        .map((l) => `  · ${corto(l.nombre, 100)} | ${cifra(l.cantidad)} | ${cifra(l.precio_unitario)} | ${cifra(l.total)}`),
    );
  }
  if (c.proveedores_parecidos.length) {
    out.push("", "Proveedores parecidos que ya existen (id · nombre · CIF):", ...c.proveedores_parecidos.map((p) => `- ${p.id} · ${corto(p.nombre, 120)} · ${cifra(p.cif)}`));
  }
  out.push("", numPiezas === 1 ? "Te adjunto el documento original." : `Te adjunto el documento original en ${numPiezas} piezas, por orden.`);
  return out.join("\n");
}

const numero = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) ? n : null;
};
const entero = (v: unknown): number | null => {
  const n = numero(v);
  return n !== null && Number.isInteger(n) && n > 0 ? n : null;
};
const textoLimpio = (v: unknown, n: number): string | null => {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "";
  return s || null;
};
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Deja la respuesta de Claude en algo coherente (nunca lanza). Lo que no se
 * entiende baja a «ilegible» con confianza 0, que no toca nada. Las líneas que
 * citan un id que no es del documento se descartan y, si había alguna, el
 * veredicto «corregir» pierde la confianza (la base de datos no lo aplicará).
 */
export function leerVeredicto(raw: unknown, c: Pick<Caso, "lineas" | "proveedores_parecidos" | "gemelo">): ResultadoRevision {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const vale = (VEREDICTOS as readonly string[]).includes(String(r.veredicto));
  let veredicto: Veredicto = vale ? (r.veredicto as Veredicto) : "ilegible";
  let confianza = vale ? Math.min(1, Math.max(0, numero(r.confianza) ?? 0)) : 0;
  let explicacion = textoLimpio(r.explicacion, 1200) ?? "La revisión no ha explicado su decisión.";

  const cab = (r.cabecera && typeof r.cabecera === "object" ? r.cabecera : {}) as Record<string, unknown>;
  const fecha = textoLimpio(cab.fecha, 10);
  const proveedorId = entero(cab.proveedor_id);
  const cabecera: ResultadoRevision["cabecera"] = {
    numero_documento: textoLimpio(cab.numero_documento, 120),
    fecha: fecha && FECHA.test(fecha) && !Number.isNaN(Date.parse(`${fecha}T00:00:00Z`)) ? fecha : null,
    subtotal: numero(cab.subtotal),
    iva: numero(cab.iva),
    retencion_irpf: numero(cab.retencion_irpf),
    total: numero(cab.total),
    proveedor_id: proveedorId !== null && c.proveedores_parecidos.some((p) => p.id === proveedorId) ? proveedorId : null,
  };

  const ids = new Set(c.lineas.map((l) => l.id));
  const vistos = new Set<number>();
  const lineas: CambioLinea[] = [];
  let descartadas = 0;
  for (const x of Array.isArray(r.lineas) ? r.lineas : []) {
    const l = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const accion = (ACCIONES_LINEA as readonly string[]).includes(String(l.accion)) ? (l.accion as AccionLinea) : null;
    const id = entero(l.id);
    const linea: CambioLinea = {
      accion: accion ?? "cambiar",
      id: accion === "nueva" ? null : id,
      nombre: textoLimpio(l.nombre, 300),
      cantidad: numero(l.cantidad),
      unidad: textoLimpio(l.unidad, 20),
      precio_unitario: numero(l.precio_unitario),
      total: numero(l.total),
      iva_pct: numero(l.iva_pct),
    };
    const mala = !accion ||
      (accion !== "nueva" && (id === null || !ids.has(id) || vistos.has(id))) ||
      (accion === "nueva" && (!linea.nombre || linea.total === null));
    if (mala) {
      descartadas++;
      continue;
    }
    if (id !== null && accion !== "nueva") vistos.add(id);
    lineas.push(linea);
  }

  if (veredicto === "corregir") {
    const hayCabecera = Object.values(cabecera).some((v) => v !== null);
    if (descartadas > 0) {
      confianza = 0;
      explicacion = `La corrección propuesta cita líneas que no son de este documento: no se aplica. ${explicacion}`.slice(0, 1200);
    } else if (!hayCabecera && lineas.length === 0) {
      // «Corregir» sin nada que cambiar: lo guardado está bien.
      veredicto = "correcto";
    }
  }
  if (veredicto === "duplicado" && !c.gemelo) {
    veredicto = "incompleto";
    confianza = 0;
  }
  const limpio = veredicto === "corregir";
  return {
    veredicto,
    confianza: Math.round(confianza * 100) / 100,
    explicacion,
    cabecera: limpio ? cabecera : { numero_documento: null, fecha: null, subtotal: null, iva: null, retencion_irpf: null, total: null, proveedor_id: null },
    lineas: limpio ? lineas : [],
  };
}

export interface DepsOriginal {
  /** Descarga una pieza del bucket de originales. */
  deStorage: (path: string) => Promise<{ bytes: Uint8Array; tipo: string | null }>;
  /** Descarga el original de Drive a partir de su URL (null si la URL no es de Drive). */
  deDrive: (url: string) => Promise<{ bytes: Uint8Array; tipo: string } | null>;
  base64: (bytes: Uint8Array) => string;
}

const mimeDePath = (p: string): string | null => {
  const e = p.toLowerCase().split(".").pop() ?? "";
  return ({ pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" } as Record<string, string>)[e] ?? null;
};

/**
 * El original del documento, listo para Claude. Por orden: las páginas que se
 * leyeron (si siguen en el servidor), el fichero de Drive y el fichero
 * pendiente de subir a Drive. Lanza con un motivo claro si no hay manera.
 */
export async function cargarOriginal(o: Caso["original"], deps: DepsOriginal): Promise<Pieza[]> {
  if (!o) throw new Error("El documento no tiene original guardado");
  const motivos: string[] = [];
  const comprobar = (mime: string, bytes: number, total: number) => {
    if (!MIMES_LEGIBLES.includes(mime)) throw new Error(`formato que no se puede revisar (${mime})`);
    if (bytes === 0) throw new Error("fichero vacío");
    if (total > MAX_BYTES_ORIGINAL) throw new Error("el original pesa demasiado para revisarlo de una vez");
  };

  const paginas = [...(o.paginas ?? [])].sort((a, b) => a.numero - b.numero);
  if (paginas.length > 0 && paginas.length <= MAX_PIEZAS) {
    try {
      const piezas: Pieza[] = [];
      let total = 0;
      for (const p of paginas) {
        const { bytes } = await deps.deStorage(p.path);
        total += bytes.length;
        comprobar(p.mime, bytes.length, total);
        piezas.push({ mime: p.mime, base64: deps.base64(bytes) });
      }
      return piezas;
    } catch (e) {
      motivos.push(`páginas: ${(e as Error)?.message ?? e}`);
    }
  }
  if (o.drive_url) {
    try {
      const f = await deps.deDrive(o.drive_url);
      if (!f) throw new Error("la dirección de Drive no es válida");
      comprobar(f.tipo, f.bytes.length, f.bytes.length);
      return [{ mime: f.tipo, base64: deps.base64(f.bytes) }];
    } catch (e) {
      motivos.push(`Drive: ${(e as Error)?.message ?? e}`);
    }
  }
  if (o.archivo_path) {
    try {
      const f = await deps.deStorage(o.archivo_path);
      const mime = (f.tipo && MIMES_LEGIBLES.includes(f.tipo) ? f.tipo : null) ?? mimeDePath(o.archivo_path) ?? f.tipo ?? "application/octet-stream";
      comprobar(mime, f.bytes.length, f.bytes.length);
      return [{ mime, base64: deps.base64(f.bytes) }];
    } catch (e) {
      motivos.push(`servidor: ${(e as Error)?.message ?? e}`);
    }
  }
  throw new Error(motivos.length ? `No se ha podido abrir el original (${motivos.join("; ")})` : "El documento no tiene original guardado");
}
