// ============================================================================
//  IA · esquemas JSON para las salidas estructuradas de Claude
// ----------------------------------------------------------------------------
//  OpenAI se llama con `response_format: { type: "json_object" }` y el prompt
//  describe la forma. Claude recibe la forma como esquema en
//  `output_config.format = { type: "json_schema", schema }`, y la API exige:
//    · `additionalProperties: false` en TODOS los objetos;
//    · sin restricciones numéricas (minimum, maximum, multipleOf), de longitud
//      (minLength, maxLength) ni de arrays complejas (maxItems, uniqueItems…).
//  `esquemaParaClaude` lo garantiza aunque el esquema de origen las traiga.
//  Sin imports: lo usan prompts.ts y otros módulos que corren en vitest.
// ============================================================================

export type EsquemaJson = { [clave: string]: unknown };

// ─── Constructores (para escribir los esquemas sin ruido) ──────────────────

export const texto = (): EsquemaJson => ({ type: "string" });
export const nulo = (): EsquemaJson => ({ type: "null" });
export const textoONulo = (): EsquemaJson => ({ anyOf: [texto(), nulo()] });
export const lista = (items: EsquemaJson): EsquemaJson => ({ type: "array", items });
export const listaDeTextos = (): EsquemaJson => lista(texto());
export const enumTexto = (valores: readonly string[]): EsquemaJson => ({ type: "string", enum: [...valores] });

/** Objeto cerrado: todas las claves obligatorias y sin claves extra. */
export function objeto(propiedades: Record<string, EsquemaJson>): EsquemaJson {
  return { type: "object", properties: propiedades, required: Object.keys(propiedades), additionalProperties: false };
}

// ─── Normalización para la API de Anthropic ────────────────────────────────

const NO_ADMITIDAS = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "maxItems",
  "uniqueItems",
  "minProperties",
  "maxProperties",
]);

function esObjeto(e: EsquemaJson): boolean {
  const t = e.type;
  return t === "object" || (Array.isArray(t) && t.includes("object")) || (typeof e.properties === "object" && e.properties !== null);
}

/**
 * Copia profunda del esquema lista para Claude: objetos cerrados con
 * `additionalProperties: false` y sin las restricciones que la API no admite
 * (`minItems` solo se conserva si es 0 o 1). No muta el original.
 */
export function esquemaParaClaude(esquema: EsquemaJson): EsquemaJson {
  const visitar = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(visitar);
    if (!v || typeof v !== "object") return v;
    const origen = v as EsquemaJson;
    const salida: EsquemaJson = {};
    for (const [k, valor] of Object.entries(origen)) {
      if (NO_ADMITIDAS.has(k)) continue;
      if (k === "minItems" && !(valor === 0 || valor === 1)) continue;
      if (k === "properties" && valor && typeof valor === "object" && !Array.isArray(valor)) {
        salida.properties = Object.fromEntries(Object.entries(valor as EsquemaJson).map(([p, s]) => [p, visitar(s)]));
        continue;
      }
      salida[k] = visitar(valor);
    }
    if (esObjeto(salida)) {
      salida.additionalProperties = false;
      if (salida.properties && !Array.isArray(salida.required)) salida.required = Object.keys(salida.properties as EsquemaJson);
    }
    return salida;
  };
  return visitar(esquema) as EsquemaJson;
}

/** Valor de `output_config.format` para un esquema. */
export function formatoClaude(esquema: EsquemaJson): { type: "json_schema"; schema: EsquemaJson } {
  return { type: "json_schema", schema: esquemaParaClaude(esquema) };
}

/**
 * Parsea la respuesta JSON (tolera un bloque ```json por si acaso). Si el texto
 * trae prosa alrededor (respuestas con búsqueda web, que van sin
 * `output_config.format`), prueba con el tramo del primer «{»/«[» al último
 * «}»/«]». Lanza si no es JSON.
 */
export function extraerJson(textoRespuesta: string): unknown {
  const limpio = textoRespuesta.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(limpio);
  } catch {
    for (const [abre, cierra] of [["{", "}"], ["[", "]"]]) {
      const ini = limpio.indexOf(abre);
      const fin = limpio.lastIndexOf(cierra);
      if (ini < 0 || fin <= ini) continue;
      try {
        return JSON.parse(limpio.slice(ini, fin + 1));
      } catch {
        // se prueba el siguiente
      }
    }
    throw new Error(`Claude devolvió JSON inválido: ${limpio.slice(0, 300)}`);
  }
}
