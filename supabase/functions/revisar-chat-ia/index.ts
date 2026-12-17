// revisar-chat-ia: revisión diaria de las respuestas del chat IA de Facturas.
// Qué hace y por qué: revision.ts y manejador.ts; la tarea de cada mañana, en
// la migración 20270102100000_chat_ia_revision_diaria.sql.
//
// Secretos: OPENAI_API_KEY_CHAT (la del chat de Facturas: repetir consultas que
// necesiten embeddings y la IA revisora), OCR_TRABAJOS_SECRET (el de pg_cron) y,
// opcional, REVISAR_CHAT_IA_MODELO. El modelo también se cambia en Super Admin ›
// Servicios › Modelos (ia_modelo_funcion «revisar-chat-ia»). Con
// IA_PROVEEDOR_REVISAR_CHAT_IA=anthropic revisa Claude (Opus 5.5 por defecto).
// verify_jwt = false (pg_net no lleva JWT): la autenticación es el secreto o
// un usuario con «Editar» en Facturas.
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
import { exigirPermiso } from "../_shared/autorizacion.ts";
import { claveOpenAI } from "../_shared/clave-openai.ts";
import { acumuladorClaude, generarJson } from "../_shared/ia/cliente.ts";
import { configModeloFuncion } from "../_shared/modelo-funcion.ts";
import { AcumuladorUso, registrarUso } from "../_shared/registrar-uso-ia.ts";
import { compararTiempoConstante } from "../_shared/tiempo-constante.ts";
import { repetirConsultas } from "../chat-facturas/bucle.ts";
import { parametrosModelo, systemPrompt } from "../chat-facturas/herramientas.ts";
import { CORS, crearManejador } from "./manejador.ts";
import { ESQUEMA_VEREDICTO, leerValoracion, sistemaRevisor } from "./revision.ts";

const FUNCION = "revisar-chat-ia";
const createClient = clienteConAuditoria(createClientBase, FUNCION);
const URL_SB = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SECRETO = Deno.env.get("OCR_TRABAJOS_SECRET");
const CLAVE = claveOpenAI("chat") ?? "";
/** Más capaz que el del chat (gpt-4.1-mini): revisar cifras pide cuidado. */
const MODELO = (Deno.env.get("REVISAR_CHAT_IA_MODELO") ?? "").trim() || "gpt-4.1";
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";

const sb = createClient(URL_SB, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } });

Deno.serve(conAuditoriaDePeticion(FUNCION, createClientBase, async (req) => {
  let disparador: string | null = null;
  const elegido = await configModeloFuncion(FUNCION, MODELO, { cliente: sb });
  const modelo = elegido.modelo;
  const usoRevisor = new AcumuladorUso(FUNCION, modelo, "chat");
  const usoClaude = acumuladorClaude(FUNCION, "chat");
  // Las consultas repetidas: embeddings (respaldo semántico) y el chat no se usa (no hay redacción).
  const usoEmbed = new AcumuladorUso(FUNCION, "text-embedding-3-small", "embedding");
  const usoChatConsultas = new AcumuladorUso(FUNCION, modelo, "chat");
  const inicio = Date.now();

  const llamarOpenAI = async (sistema: string, mensaje: string): Promise<unknown> => {
    if (!CLAVE) throw new Error("Falta OPENAI_API_KEY_CHAT");
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${CLAVE}` },
      body: JSON.stringify({
        model: modelo,
        ...parametrosModelo(modelo, 1200),
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: sistema }, { role: "user", content: mensaje }],
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      usoRevisor.sumar(null);
      throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const body = await res.json();
    usoRevisor.sumar(body?.usage);
    const contenido = body?.choices?.[0]?.message?.content;
    if (typeof contenido !== "string" || !contenido.trim()) throw new Error("OpenAI no devolvió contenido");
    try {
      return JSON.parse(contenido.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, ""));
    } catch {
      throw new Error(`JSON inválido del revisor: ${contenido.slice(0, 200)}`);
    }
  };

  const manejador = crearManejador({
    autorizar: async (r) => {
      if (r.headers.has("x-ocr-secret")) {
        if (SECRETO && compararTiempoConstante(r.headers.get("x-ocr-secret") ?? "", SECRETO)) {
          disparador = "cron";
          return { ok: true, userId: "servidor", email: null };
        }
        return {
          ok: false,
          status: 401,
          response: new Response(JSON.stringify({ ok: false, error: "unauthorized" }), { status: 401, headers: { ...CORS, "Content-Type": "application/json" } }),
        };
      }
      const u = await exigirPermiso(r, "facturas", "edit", { crearCliente: createClient, corsHeaders: CORS });
      if (u.ok) disparador = `usuario:${u.userId}`;
      return u;
    },
    pendientes: async (dia, limite) => {
      const { data, error } = await sb.rpc("chat_ia_revision_pendientes", { p_dia: dia, p_limite: limite });
      if (error) throw new Error(`chat_ia_revision_pendientes: ${error.message}`);
      return data;
    },
    repetir: (pregunta, herramientas) =>
      repetirConsultas({ supabase: sb, claveOpenAI: CLAVE, pregunta, herramientas, usoChat: usoChatConsultas, usoEmbed }),
    valorar: async ({ diaPregunta, mensaje }) => {
      const sistema = sistemaRevisor(systemPrompt(diaPregunta));
      let modeloUsado = modelo;
      const raw = await generarJson({
        funcion: FUNCION,
        sistema,
        mensajes: [{ role: "user", content: mensaje }],
        esquema: ESQUEMA_VEREDICTO,
        maxTokens: 6000,
        openai: () => llamarOpenAI(sistema, mensaje),
        desdeClaude: (r) => {
          modeloUsado = r.modelo;
          return r.datos;
        },
        registro: { acumulador: usoClaude },
      });
      return { valoracion: leerValoracion(raw), modelo: modeloUsado };
    },
    guardar: async (fila) => {
      const { error } = await sb.from("chat_ia_revisiones").upsert(fila, { onConflict: "mensaje_id", ignoreDuplicates: true });
      if (error) throw new Error(`chat_ia_revisiones: ${error.message}`);
    },
    leerDia: async (dia) => {
      const { data, error } = await sb.from("chat_ia_revision_dias").select("dia, total, revisadas, terminado_en, error").eq("dia", dia).maybeSingle();
      if (error) throw new Error(`chat_ia_revision_dias: ${error.message}`);
      return data;
    },
    guardarDia: async (fila) => {
      const { error } = await sb.from("chat_ia_revision_dias").upsert(fila, { onConflict: "dia" });
      if (error) throw new Error(`chat_ia_revision_dias: ${error.message}`);
    },
  });

  try {
    return await manejador(req);
  } finally {
    await registrarUso([usoRevisor, usoClaude, usoEmbed, usoChatConsultas], {
      disparador,
      duracionMs: Date.now() - inicio,
      cliente: sb,
    });
  }
}));
