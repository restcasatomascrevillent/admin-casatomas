// format-novedad
// ---------------------------------------------------------------------------
// Antes: proxy a un webhook de n8n ("DescripciónIA.json", nodo "Modelo",
// gpt-4o-mini) que reescribía/mejoraba el texto de una novedad. Ahora llama a
// OpenAI directamente — el prompt y el modelo (gpt-4o-mini) se conservan tal
// cual el workflow original, incluida la normalización de tags (capitaliza
// la primera letra) que hacía el nodo "Parseo JSON".
//
// Contrato de entrada y salida SIN CAMBIOS respecto a la versión anterior
// (lo consume src/components/gestion-web/EditorNovedadesWeb.tsx, fuera del
// alcance de esta tarea, así que no se toca esa parte):
//   in:  { tipo, idioma, tono, texto, canal }
//   out: { tipo, title, body, bullets, cta: {text,url}, tags, meta } en éxito
//        { title:null, subtitle:null, body, bullets:[], cta:null, tags:[],
//          meta:{missing,source:'fallback',...} } si algo falla (nunca 500
//        puro: el editor no debe romperse porque falle la IA).
//        400 { error } si el cuerpo no es un objeto JSON, si `texto` falta o
//        no es una cadena (VAL-05): eso es un error del llamante, no de la IA.
//
// Proveedor (12/12/2026): OpenAI por defecto, con la llamada de siempre
// (llamarOpenAI). Con el secreto IA_PROVEEDOR_FORMAT_NOVEDAD=anthropic la
// atiende Claude Haiku 5.5 con ESQUEMA_NOVEDAD (ver _shared/ia/); si Claude
// rechaza o da 429/5xx, se repite con OpenAI. Mismo contrato de salida.
// ---------------------------------------------------------------------------
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { AcumuladorUso, registrarUso } from "../_shared/registrar-uso-ia.ts";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
import { generarJson } from "../_shared/ia/cliente.ts";
import { enumTexto, listaDeTextos, nulo, objeto, texto as tipoTexto } from "../_shared/ia/esquema.ts";
const createClient = clienteConAuditoria(createClientBase, "format-novedad");

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const OPENAI_KEY = Deno.env.get("OPENAI_API_KEY");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const MODEL = "gpt-4o-mini"; // mismo modelo que usaba el nodo "Modelo" de DescripciónIA.json

const SYSTEM_PROMPT =
  "Eres un editor de contenidos en español para una sección de Novedades. Devuelve SOLO JSON válido y nada más. No uses markdown. No inventes datos: reescribe y mejora SOLO con lo que venga en el Texto.";

/** Forma de la respuesta para Claude: la misma que describe buildUserPrompt. */
function esquemaNovedad(tipo: string) {
  return objeto({
    tipo: enumTexto([tipo]),
    title: tipoTexto(),
    body: tipoTexto(),
    bullets: listaDeTextos(),
    cta: objeto({ text: tipoTexto(), url: nulo() }),
    tags: listaDeTextos(),
    meta: objeto({ warnings: listaDeTextos(), missing: listaDeTextos() }),
  });
}

/** Resultado de la llamada: el JSON del modelo o el fallback que hay que devolver tal cual. */
type Salida = { parsed: Record<string, unknown> } | { fallback: Record<string, unknown> };

function buildUserPrompt(tipo: string, idioma: string, tono: string, texto: string): string {
  return `Vas a REESCRIBIR y MEJORAR el texto de entrada para una sección de Novedades, usando únicamente la información/ideas del propio texto. Mantén el idioma y el tono indicados.

Entrada:
Tipo: ${tipo}
Idioma: ${idioma}
Tono: ${tono}
Texto: ${texto}

Devuelve SOLO este JSON (sin texto extra):
{
  "tipo": "${tipo}",
  "title": "...",
  "body": "...",
  "bullets": ["...","..."],
  "cta": {"text": "...", "url": null},
  "tags": ["...","..."],
  "meta": {"warnings": [], "missing": []}
}

Reglas estrictas:
- title: 6–10 palabras, claro y atractivo, sin comillas.
- body: 2–4 frases, mucho mejor redactado que el texto original, más claro y profesional, sin inventar datos.
- bullets: EXACTAMENTE 2 puntos clave (frases cortas).
- cta.text: OBLIGATORIO (ej: "Descubrir novedades", "Ver detalles", "Más información"). cta.url siempre null.
- tags: EXACTAMENTE 2 o 3 etiquetas, en minúsculas, sin #.
- Si el Texto no incluye datos concretos (fechas, URL, detalles), NO los inventes; añade esos campos a meta.missing.
- Si Tipo = "anuncio": corto, cercano y claro. Si Tono = "formal": lenguaje formal.`;
}

// ─── Autenticación / autorización ────────────────────────────────────────────
// Esta función es un proxy de OpenAI. Antes estaba ABIERTA A INTERNET:
// config.toml la declara `verify_jwt = false` y el código no comprobaba nada,
// así que cualquiera podía hacer POST y gastar el saldo de OpenAI sin límite.
//
// ⚠️ Poner `verify_jwt = true` NO habría bastado: la anon key es un JWT válido
// y viaja en el bundle público del panel. Hay que comprobar que detrás del
// token hay un USUARIO real y que tiene acceso a la sección.
//
// Mismo patrón que procesar-factura/index.ts:379-438.
//
// Sección `gestion_web` (no `carta`): el único consumidor es
// src/components/gestion-web/EditorNovedadesWeb.tsx, que vive en
// src/pages/GestionWeb.tsx → ruta /gestion-web → ROUTE_TO_SECTION la mapea a
// `gestion_web` (ProtectedRoute.tsx:21). `carta` ni siquiera es un section_key
// válido: los de la carta son `gestor_carta`.
//
// Nivel 'view' (no 'edit') a propósito: es lo que el panel exige para entrar
// en /gestion-web (ProtectedRoute.tsx:63-64 comprueba can_view) y el editor no
// tiene gating adicional por can_edit. Verificado en la BD: hay 2 usuarios con
// can_view=true y can_edit=false sobre gestion_web, que hoy usan este botón;
// exigir 'edit' se los cargaría en silencio.
async function autenticar(
  req: Request,
): Promise<{ ok: true; userId: string } | { ok: false; response: Response }> {
  const deny = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    console.error("[format-novedad] Sin cabecera Authorization");
    return { ok: false, response: deny({ error: "No autorizado" }, 401) };
  }

  const supabaseUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data: { user }, error: userError } = await supabaseUser.auth.getUser();
  if (userError || !user) {
    // Aquí cae la anon key suelta: JWT válido pero sin usuario detrás.
    console.error("[format-novedad] Token sin usuario:", userError?.message);
    return { ok: false, response: deny({ error: "Usuario no autenticado" }, 401) };
  }

  const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // has_section_permission ya devuelve true para administradores.
  const { data: permitido, error: permError } = await supabaseAdmin.rpc(
    "has_section_permission",
    { _user_id: user.id, _section: "gestion_web", _permission: "view" },
  );

  if (permError) {
    console.error("[format-novedad] Error comprobando permisos:", permError.message);
    return { ok: false, response: deny({ error: "Error verificando permisos" }, 500) };
  }

  if (!permitido) {
    console.error("[format-novedad] Usuario sin acceso a gestion_web:", user.id);
    return { ok: false, response: deny({ error: "Sin permisos sobre la sección de gestión web" }, 403) };
  }

  return { ok: true, userId: user.id };
}

const capFirst = (s: unknown): unknown => {
  if (typeof s !== "string" || s.length === 0) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
};

function buildFallback(texto: string, message: string, extra?: Record<string, unknown>) {
  return {
    title: null,
    subtitle: null,
    body: texto,
    bullets: [],
    cta: null,
    tags: [],
    meta: {
      // EditorNovedadesWeb ya sabe mostrar warnings si meta.missing tiene contenido
      missing: [message],
      source: "fallback",
      ...(extra || {}),
    },
  };
}

serve(conAuditoriaDePeticion("format-novedad", createClientBase, async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  // Autenticación ANTES de tocar OpenAI. Va FUERA del try/catch de abajo a
  // propósito: ese catch devuelve buildFallback() con HTTP 200, y un rechazo
  // por permisos tiene que salir como 401/403 de verdad, no disfrazado de
  // "la IA no está disponible".
  const auth = await autenticar(req);
  if (!auth.ok) return auth.response;

  // ── Contabilidad de consumo (migracion 20260928193000) ──
  // Fuera del try para que el `finally` lo vea. Esta funcion tiene CINCO
  // salidas que devuelven HTTP 200 con un fallback (sin clave, OpenAI !ok, sin
  // contenido, JSON invalido, catch): de esas cinco, las tres ultimas ocurren
  // DESPUES de que OpenAI haya facturado la llamada. Registrar en el camino
  // feliz dejaria ese gasto invisible, que es justo el que interesa ver.
  const uso = new AcumuladorUso("format-novedad", MODEL, "chat");
  const inicioMs = Date.now();

  // Lectura y validación del cuerpo ANTES del try de abajo (VAL-05, QA-T-05):
  // ese catch responde 200 con un fallback, y un cuerpo roto es un error del
  // llamante, no un fallo de la IA. Antes, un JSON roto o un `texto` que no
  // era cadena (`texto.trim` lanzaba) salían como 200. No se llama a OpenAI.
  const malaPeticion = (error: string) =>
    new Response(JSON.stringify({ error }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  let entrada: unknown;
  try {
    entrada = await req.json();
  } catch {
    return malaPeticion("JSON no válido");
  }
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) {
    return malaPeticion("JSON no válido");
  }
  const { tipo, idioma, tono, texto: textoIn } = entrada as Record<string, unknown>;
  if (textoIn !== undefined && textoIn !== null && typeof textoIn !== "string") {
    return malaPeticion("El campo texto debe ser una cadena");
  }
  for (const [nombre, valor] of [["tipo", tipo], ["idioma", idioma], ["tono", tono]] as const) {
    if (valor !== undefined && valor !== null && typeof valor !== "string") {
      return malaPeticion(`El campo ${nombre} debe ser una cadena`);
    }
  }
  const texto = (textoIn as string | null | undefined) ?? "";
  if (texto.trim() === "") {
    return malaPeticion("El campo texto es obligatorio");
  }

  try {

    if (!OPENAI_KEY) {
      console.error("[format-novedad] OPENAI_API_KEY no configurada");
      return new Response(
        JSON.stringify(buildFallback(texto, "El generador de contenido no está disponible ahora mismo.")),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const tipoFinal = (tipo as string | null | undefined) || "anuncio";
    const idiomaFinal = (idioma as string | null | undefined) || "es";
    const tonoFinal = (tono as string | null | undefined) || "cercano";

    console.log("Generando novedad:", { tipo: tipoFinal, idioma: idiomaFinal, tono: tonoFinal });

    // La llamada a OpenAI de siempre, sin cambios: solo devuelve el resultado
    // en vez de la Response (los fallbacks son los mismos).
    const llamarOpenAI = async (): Promise<Salida> => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);

      let openaiRes: Response;
      try {
        openaiRes = await fetch(OPENAI_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${OPENAI_KEY}`,
          },
          body: JSON.stringify({
            model: MODEL,
            temperature: 0.7,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              { role: "user", content: buildUserPrompt(tipoFinal, idiomaFinal, tonoFinal, texto) },
            ],
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!openaiRes.ok) {
        const errText = await openaiRes.text();
        console.error("Error de OpenAI:", openaiRes.status, errText);
        // Una respuesta !ok no trae `usage`, pero la llamada se hizo: se cuenta
        // como llamada con 0 tokens para que el recuento de intentos cuadre. Un
        // 429 repetido se ve asi en la pantalla aunque no haya coste.
        uso.sumar(null);
        uso.marcarError();
        return {
          fallback: buildFallback(texto, `El generador de contenido falló (${openaiRes.status}). Se ha usado el texto original.`, {
            openai_status: openaiRes.status,
          }),
        };
      }

      const body = await openaiRes.json();
      uso.sumar(body?.usage);
      const content = body?.choices?.[0]?.message?.content;
      if (!content || typeof content !== "string") {
        uso.marcarError();
        return { fallback: buildFallback(texto, "El generador de contenido no devolvió resultado. Se ha usado el texto original.") };
      }

      const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(cleaned);
      } catch (e) {
        console.error("JSON inválido del modelo:", cleaned);
        uso.marcarError();
        return { fallback: buildFallback(texto, "El generador de contenido devolvió un formato inesperado. Se ha usado el texto original.") };
      }
      return { parsed };
    };

    const salida = await generarJson<Salida>({
      funcion: "format-novedad",
      sistema: SYSTEM_PROMPT,
      mensajes: [{ role: "user", content: buildUserPrompt(tipoFinal, idiomaFinal, tonoFinal, texto) }],
      esquema: esquemaNovedad(tipoFinal),
      maxTokens: 4000,
      openai: llamarOpenAI,
      desdeClaude: (r) => ({ parsed: r.datos as Record<string, unknown> }),
      registro: { disparador: `usuario:${auth.userId}` },
    });
    if ("fallback" in salida) {
      return new Response(JSON.stringify(salida.fallback), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const parsed = salida.parsed;

    // Capitalizar la primera letra de cada tag, igual que el nodo "Parseo JSON" de n8n.
    if (Array.isArray(parsed.tags)) {
      parsed.tags = (parsed.tags as unknown[]).map(capFirst);
    }

    return new Response(JSON.stringify(parsed), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: unknown) {
    console.error("Error en format-novedad:", error);
    uso.marcarError();
    const message =
      error instanceof Error && error.name === "AbortError"
        ? "Timeout: el generador de contenido tardó demasiado en responder. Se ha usado el texto original."
        : error instanceof Error
          ? error.message
          : "Error desconocido";

    return new Response(JSON.stringify(buildFallback(texto, message)), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } finally {
    // Sin `cliente`: esta funcion no tiene ninguno de service role en el
    // handler (los dos de `autenticar` son locales a esa funcion y no se
    // devuelven), asi que registrarUso crea el suyo con SUPABASE_URL y
    // SUPABASE_SERVICE_ROLE_KEY, que si estan a nivel de modulo. Nunca lanza.
    await registrarUso(uso, {
      disparador: `usuario:${auth.userId}`,
      duracionMs: Date.now() - inicioMs,
    });
  }
}));
