// ============================================================================
//  IA · proveedor y clave por función (fase 1 de OpenAI → Anthropic, 12/12/2026)
// ----------------------------------------------------------------------------
//  Interruptor por función, en los secretos de Supabase:
//
//    IA_PROVEEDOR_<FUNCION> = openai (por defecto) | anthropic
//
//  <FUNCION> es el nombre de la función en mayúsculas y con «_» en vez de «-»:
//  traducir-contenido → IA_PROVEEDOR_TRADUCIR_CONTENIDO. Sin la variable, o con
//  cualquier otro valor, se usa OpenAI: en producción nada cambia hasta que
//  alguien la cree a propósito.
//
//  Clave de Anthropic por PROCESO, como _shared/clave-openai.ts (12/12/2026),
//  para medir el gasto real por separado (un workspace de Anthropic por proceso,
//  igual que un proyecto de OpenAI):
//
//    'ocr'     → ANTHROPIC_API_KEY_OCR     (procesar-factura, ocr-trabajo, clasificar-productos…)
//    'chat'    → ANTHROPIC_API_KEY_CHAT    (chat-facturas)
//    'chatweb' → ANTHROPIC_API_KEY_CHATWEB (chat-web)
//    'vinos'   → ANTHROPIC_API_KEY_VINOS   (extraer-vino-foto, buscar-puntuacion-parker)
//    'otros'   → ANTHROPIC_API_KEY         (clave general: el resto)
//
//  Si la clave del proceso no existe o está vacía, se usa ANTHROPIC_API_KEY.
//  El mapeo función → proceso es el mismo que usan las funciones con OpenAI.
//
//  Modelo y esfuerzo por función (fase 2, 17/12/2026):
//
//    IA_MODELO_<FUNCION>   = claude-haiku-5-5 | claude-sonnet-5-5 | claude-opus-5-5
//                            (también vale «haiku», «sonnet» u «opus»)
//    IA_ESFUERZO_<FUNCION> = low | medium | high
//
//  Sin secreto, o con un valor que no esté en la lista, manda la tabla de
//  MODELO_POR_FUNCION (lo no listado, Haiku) y el esfuerzo de
//  ESFUERZO_POR_FUNCION (chat-web: "low") o, si no está, el por defecto del
//  modelo: Haiku "low", Sonnet y Opus "medium".
//
//  Sin imports ni Deno al cargarse: `env` se inyecta (tests).
// ============================================================================

export type ProveedorIa = "openai" | "anthropic";

/** Modelos de Claude que se pueden usar (IDs exactos, sin fecha). */
export const MODELO_HAIKU = "claude-haiku-5-5";
export const MODELO_SONNET = "claude-sonnet-5-5";
export const MODELO_OPUS = "claude-opus-5-5";
export const MODELOS_CLAUDE = [MODELO_HAIKU, MODELO_SONNET, MODELO_OPUS] as const;
export type ModeloClaude = (typeof MODELOS_CLAUDE)[number];

/** Alias del Haiku (fase 1): el modelo por defecto de lo que no está en la tabla. */
export const MODELO_CLAUDE: ModeloClaude = MODELO_HAIKU;

export type EsfuerzoIa = "low" | "medium" | "high";
export const ESFUERZOS: readonly EsfuerzoIa[] = ["low", "medium", "high"];

export type LectorEnv = (nombre: string) => string | undefined;

export function envDeDeno(nombre: string): string | undefined {
  return (globalThis as typeof globalThis & { Deno?: { env: { get(n: string): string | undefined } } })
    .Deno?.env.get(nombre);
}

/** «traducir-contenido» → «TRADUCIR_CONTENIDO». */
export function sufijoEnv(funcion: string): string {
  return funcion.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export const variableProveedor = (funcion: string) => `IA_PROVEEDOR_${sufijoEnv(funcion)}`;
export type ProcesoIa = "ocr" | "chat" | "chatweb" | "vinos" | "otros";

/** Proceso de cada función (el mismo que pasan a claveOpenAI). El resto: «otros». */
const PROCESO_POR_FUNCION: Record<string, ProcesoIa> = {
  "procesar-factura": "ocr",
  "ocr-trabajo": "ocr",
  "clasificar-productos": "ocr",
  "importar-factura-historica": "ocr",
  "embeddings-nombres": "ocr",
  "revisar-avisos": "ocr",
  "chat-facturas": "chat",
  "chat-web": "chatweb",
  "extraer-vino-foto": "vinos",
  "buscar-puntuacion-parker": "vinos",
};

export function procesoDeFuncion(funcion: string): ProcesoIa {
  return PROCESO_POR_FUNCION[funcion.trim().toLowerCase()] ?? "otros";
}

/** Secreto de la clave del proceso; null para «otros» (usa ANTHROPIC_API_KEY). */
export function variableClaveAnthropic(funcion: string): string | null {
  const proceso = procesoDeFuncion(funcion);
  return proceso === "otros" ? null : `ANTHROPIC_API_KEY_${proceso.toUpperCase()}`;
}

/** Proveedor elegido para la función. Todo lo que no sea «anthropic» es OpenAI. */
export function proveedorDeFuncion(funcion: string, env: LectorEnv = envDeDeno): ProveedorIa {
  const valor = (env(variableProveedor(funcion)) ?? "").trim().toLowerCase();
  return valor === "anthropic" ? "anthropic" : "openai";
}

/** Clave de Anthropic del proceso de la función, con respaldo en ANTHROPIC_API_KEY ("" si no hay ninguna). */
export function claveAnthropic(funcion: string, env: LectorEnv = envDeDeno): string {
  const variable = variableClaveAnthropic(funcion);
  const propia = variable ? (env(variable) ?? "").trim() : "";
  if (propia) return propia;
  return (env("ANTHROPIC_API_KEY") ?? "").trim();
}

// ─── Modelo y esfuerzo por función (fase 2) ─────────────────────────────────

export const variableModelo = (funcion: string) => `IA_MODELO_${sufijoEnv(funcion)}`;
export const variableEsfuerzo = (funcion: string) => `IA_ESFUERZO_${sufijoEnv(funcion)}`;

/** Modelo por defecto de cada función. Lo que no está aquí va con Haiku 5.5. */
export const MODELO_POR_FUNCION: Readonly<Record<string, ModeloClaude>> = {
  "chat-facturas": MODELO_OPUS,
  // Revisa las respuestas del chat de Facturas: al menos tan capaz como el propio chat.
  "revisar-chat-ia": MODELO_OPUS,
  // Corrige y borra documentos sin que nadie lo mire antes: el más capaz leyendo fotos.
  "revisar-avisos": MODELO_OPUS,
  "buscar-puntuacion-parker": MODELO_OPUS,
  "extraer-vino-foto": MODELO_OPUS,
  "procesar-factura": MODELO_SONNET,
  "ocr-trabajo": MODELO_SONNET,
  "importar-factura-historica": MODELO_SONNET,
  "clasificar-productos": MODELO_SONNET,
  "interpretar-reserva-manuscrita": MODELO_SONNET,
  "procesar-dibujo-perimetro": MODELO_SONNET,
  "instagram-ia": MODELO_SONNET,
};

const ALIAS_MODELO: Readonly<Record<string, ModeloClaude>> = { haiku: MODELO_HAIKU, sonnet: MODELO_SONNET, opus: MODELO_OPUS };

export function esModeloClaude(valor: string): valor is ModeloClaude {
  return (MODELOS_CLAUDE as readonly string[]).includes(valor);
}

/** Modelo de Claude de la función: secreto IA_MODELO_<FUNCION> si es válido; si no, la tabla. */
export function modeloDeFuncion(funcion: string, env: LectorEnv = envDeDeno): ModeloClaude {
  const valor = (env(variableModelo(funcion)) ?? "").trim().toLowerCase();
  if (valor) {
    if (esModeloClaude(valor)) return valor;
    if (ALIAS_MODELO[valor]) return ALIAS_MODELO[valor];
  }
  return MODELO_POR_FUNCION[funcion.trim().toLowerCase()] ?? MODELO_HAIKU;
}

/**
 * Esfuerzo por defecto de algunas funciones, por encima del del modelo (el
 * secreto IA_ESFUERZO_<FUNCION> sigue mandando). chat-web: "low", porque con
 * max_tokens de 300 + 2.000 de margen el razonamiento en "medium" podía agotar
 * el tope antes de redactar (revisión del 17/12/2026).
 */
export const ESFUERZO_POR_FUNCION: Readonly<Record<string, EsfuerzoIa>> = {
  "chat-web": "low",
};

/** Esfuerzo por defecto de cada modelo. */
export function esfuerzoPorDefecto(modelo: string): EsfuerzoIa {
  return modelo === MODELO_HAIKU ? "low" : "medium";
}

/**
 * `output_config.effort` de la función: secreto IA_ESFUERZO_<FUNCION> si es
 * válido; si no, el de ESFUERZO_POR_FUNCION; si no, el del modelo.
 */
export function esfuerzoDeFuncion(funcion: string, env: LectorEnv = envDeDeno, modelo?: string): EsfuerzoIa {
  const valor = (env(variableEsfuerzo(funcion)) ?? "").trim().toLowerCase();
  if ((ESFUERZOS as readonly string[]).includes(valor)) return valor as EsfuerzoIa;
  const propio = ESFUERZO_POR_FUNCION[funcion.trim().toLowerCase()];
  if (propio) return propio;
  return esfuerzoPorDefecto(modelo ?? modeloDeFuncion(funcion, env));
}
