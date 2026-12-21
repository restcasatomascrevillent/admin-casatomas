import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { claveOpenAI } from "../_shared/clave-openai.ts";
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { AcumuladorUso, registrarUso } from "../_shared/registrar-uso-ia.ts";
import { configModeloFuncion } from "../_shared/modelo-funcion.ts";
import { datosIncidencia, modeloChat, motivoDeError, parametrosModelo, sinDuplicar, type MotivoIncidencia } from "./herramientas.ts";
import { procesarPresupuesto } from "./adjuntar.ts";
import { procesarConocimiento } from "./conocimiento.ts";
import { filasDeExcel } from "./excel.ts";
import { MODELO_CONFIRMAR } from "./hoja.ts";
import { acumuladorClaude } from "../_shared/ia/cliente.ts";
import { crearPasoClaude } from "../_shared/ia/pasoChatClaude.ts";
import { crearViaJsonClaude, envConfirmar } from "./viaClaude.ts";
import { tipoDePresupuesto } from "./presupuesto.ts";

/** ¿El adjunto es una hoja de cálculo (Excel/CSV)? Solo decide en qué acumulador de Claude va el gasto. */
function esHojaDeCalculo(a: { nombre?: unknown; mime?: unknown }): boolean {
  const t = tipoDePresupuesto(typeof a?.mime === "string" ? a.mime : "", typeof a?.nombre === "string" ? a.nombre : "");
  return t === "excel" || t === "csv";
}
import { type EstadoUso, ejecutarConversacion, MAX_MENSAJES_HISTORIAL, type Traza, type TurnoHistorial } from "./bucle.ts";
import { contextoDeAdjuntos, trazaParaPanel } from "./hilo.ts";
import { clienteConAuditoria, conAuditoriaDePeticion, registrarHerramientaChat } from "../_shared/audit-client.ts";
const createClient = clienteConAuditoria(createClientBase, "chat-facturas");

// ============================================================================
//  chat-facturas  ·  Asistente de gestion de compras del restaurante
// ----------------------------------------------------------------------------
//  Bucle de function-calling de OpenAI sobre las RPC de Postgres.
//  Mantiene el MISMO contrato que espera useChatFacturas.ts:
//    IN : { mensaje, session_id }
//    OUT: { success, respuesta, adjuntos?, modelo, traza }
//  traza (11/11/2026): { herramientas: [{ nombre, argumentos, resultado,
//  error?, resumen? }] }. El panel la guarda con la respuesta (adjunto
//  "contexto", para el hilo) y con el 👍/👎 (tabla chat_feedback).
//  incidencia (17/11/2026): si la peticion acaba en error, tiempo agotado,
//  herramienta caida o sin respuesta, OUT lleva { incidencia: <motivo> } (el
//  panel enseña «Reintentar») y queda una fila en fallos_internos (tipo
//  chat_error: pregunta recortada, duracion, motivo y herramientas; SIN usuario).
//  sin_datos: true cuando todas las consultas volvieron vacias (un «no hay»):
//  el panel pregunta de un toque si deberia haber datos (👎 con motivo).
//  adjuntos (20261008120000, contrato con la UI): [{ tipo: 'serie_precio',
//  datos: <serie_precios_agente> }] cuando el modelo llama a grafico_precio;
//  se omite si no hay. El modelo solo ve el resumen (separarAdjunto).
//
//  Historial: se lee de chat_facturas_conversaciones / chat_facturas_mensajes
//  (vistas sobre `conversaciones` / `mensajes_chat`). Hasta el arreglo de
//  `useChatFacturas.guardarMensaje` esas tablas estaban vacias desde marzo de
//  2026, asi que el modelo nunca tuvo memoria real pese a este codigo.
//
//  DEPENDENCIA DE DESPLIEGUE: las herramientas (prompt, TOOLS y su traduccion
//  a RPC) viven en herramientas.ts y llaman a ranking_agente,
//  filtrar_documentos_agente, detalle_documento_agente,
//  buscar_productos_texto_agente y consulta_flexible_agente. Requiere la
//  migracion 20261005100000_chatbot_facturas_ranking_sin_total APLICADA
//  (ademas de 20260919100000 y 20260920000000). Desplegarla antes deja el
//  chat roto.
//
//  Todas las salvaguardas de cifras de este fichero comparten una misma idea:
//  ante la duda, el modelo tiene que recibir un aviso explicito, no un silencio.
//  Un silencio se rellena con una cifra inventada que parece correcta.
//   · Fechas malformadas -> error visible, nunca un periodo distinto (B-9).
//   · Resultados al tope  -> marca de truncado, para que 8 facturas no se
//     presenten como "el total" (A-4).
//   · Cero documentos     -> "no hay datos", nunca "no se gasto nada" (A-5).
// ============================================================================

/** La IA de Facturas: «Editar» en Facturas (06/11/2026). Exportado para los tests. */
export const SECCION_IA_FACTURAS = { seccion: "facturas", permiso: "edit" } as const;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const OPENAI_KEY = claveOpenAI("chat");
// Modelo configurable con el secreto CHAT_FACTURAS_MODELO (07/11/2026; por
// defecto gpt-4.1-mini). Los de razonamiento (gpt-5*) llevan otros parametros:
// parametrosModelo en herramientas.ts. Desde el 07/11/2026 manda la tabla
// ia_modelo_funcion (Super Admin › Servicios › Modelos, _shared/modelo-funcion.ts):
// si su fila no tiene modelo, se usa este (secreto o por defecto), como antes.
const MODELO = modeloChat(Deno.env.get("CHAT_FACTURAS_MODELO"));
// Historial: los ultimos MAX_MENSAJES_HISTORIAL mensajes (bucle.ts los recorta
// tambien por tamaño). Antes 10 aqui, mismo valor que el contextWindowLength de n8n.
// Bucle, topes de coste/tiempo y ejecucion de herramientas: bucle.ts
// (compartido con la evaluacion de modelos de ia-modelos-openai, 07/11/2026).

// ─── Handler ─────────────────────────────────────────────────────────────────
serve(conAuditoriaDePeticion("chat-facturas", createClientBase, async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  // ── Auth: usuario real CON permiso de EDICION en la seccion `facturas` ──
  // La anon key es un JWT valido y viaja en el bundle publico del panel, asi
  // que `verify_jwt` no basta. Mismo patron que `procesar-factura`.
  // Desde el 06/11/2026 (dueño) la IA de Facturas es solo para quien tiene
  // «Editar»: con solo «Ver» se consulta Analisis y Compras, sin IA.
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Unauthorized" }, 401);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: { user }, error: authError } = await supabase.auth.getUser(
    authHeader.replace("Bearer ", ""),
  );
  if (authError || !user) return json({ error: "Unauthorized" }, 401);

  const { data: permitido, error: permError } = await supabase.rpc("has_section_permission", {
    _user_id: user.id,
    _section: SECCION_IA_FACTURAS.seccion,
    _permission: SECCION_IA_FACTURAS.permiso,
  });
  if (permError) {
    console.error("[chat-facturas] Error comprobando permisos:", permError.message);
    return json({ success: false, respuesta: "No se han podido verificar tus permisos.", error: permError.message }, 500);
  }
  if (!permitido) {
    return json({ success: false, respuesta: "La IA de Facturas exige el permiso «Editar» en Facturas.", error: "forbidden" }, 403);
  }

  // Dos peticiones identicas pegadas (usuario+sesion+mensaje) comparten UNA
  // ejecucion y UN registro en ia_uso (ver sinDuplicar en herramientas.ts).
  const ejecutar = async (): Promise<Response> => {
    // ── Contabilidad de consumo (migracion 20260928193000) ──
    // Se declaran ANTES del try para que el `finally` los vea. Una peticion que
    // acaba en error tambien ha gastado tokens: OpenAI ya los facturo.
    const elegido = await configModeloFuncion("chat-facturas", MODELO, { cliente: supabase });
    const modelo = elegido.modelo;
    const usoChat = new AcumuladorUso("chat-facturas", modelo, "chat");
    // Si el modelo elegido falla por ser el modelo (retirado, sin acceso), se
    // reintenta UNA vez con el de respaldo; su gasto va en otro acumulador.
    const usosChat: AcumuladorUso[] = [usoChat];
    const usoEmbed = new AcumuladorUso("chat-facturas", "text-embedding-3-small", "embedding");
    const estadoUso: EstadoUso = {
      usosChat,
      usoEmbed,
      nuevoAcumuladorChat: (m) => new AcumuladorUso("chat-facturas", m, "chat"),
    };
    // Confirmación de parejas de una tarifa (hoja.ts, modelo fijo y rápido).
    const usoConfirmar = new AcumuladorUso("chat-facturas", MODELO_CONFIRMAR, "chat");
    // IA_PROVEEDOR_CHAT_FACTURAS=anthropic: lectura del presupuesto, columnas y confirmación
    // con Claude (viaClaude.ts). Si el interruptor no está, no hay via y todo va por OpenAI.
    const usoClaudeLectura = acumuladorClaude("chat-facturas", "vision");
    const usoClaudeColumnas = acumuladorClaude("chat-facturas", "chat");
    const usoClaudeConfirmar = acumuladorClaude("chat-facturas", "chat", envConfirmar());
    const inicioMs = Date.now();
    let preguntaActual = "";
    const trazaActual: Traza = { llamadas: [], herramientas: [] };
    // Deja rastro de la peticion fallida (nunca lanza: registrar no puede romper la respuesta).
    const registrarIncidencia = async (motivo: MotivoIncidencia, detalle?: string | null, modeloUsado?: string | null) => {
      try {
        const { error } = await supabase.rpc("fallo_interno_registrar", {
          p_tipo: "chat_error",
          p_datos: datosIncidencia({
            motivo, pregunta: preguntaActual, duracionMs: Date.now() - inicioMs, modelo: modeloUsado ?? modelo, detalle,
            herramientas: trazaActual.herramientas,
          }),
          p_usuario_id: null,
          p_clave: null,
        });
        if (error) console.warn("[chat-facturas] incidencia sin registrar:", error.message);
      } catch (e) {
        console.warn("[chat-facturas] incidencia sin registrar:", e instanceof Error ? e.message : e);
      }
    };

    try {
      const cuerpo = await req.json();
      const { mensaje, session_id, presupuesto: adjuntoPresupuesto } = cuerpo ?? {};

      // ── Base de conocimiento (Facturas › Conocimiento, 17/12/2026) ──
      // Guardar una tarifa, un documento o una nota. Sin modelo de chat: la tarifa se lee y se casa como un
      // presupuesto adjunto (conocimiento.ts) y queda guardada para comparar entre tarifas.
      if (cuerpo?.conocimiento && typeof cuerpo.conocimiento === "object") {
        preguntaActual = `[conocimiento:${String(cuerpo.conocimiento.accion ?? "")}]`;
        const adjunto = cuerpo.conocimiento.archivo;
        const r = await procesarConocimiento({
          supabase,
          peticion: cuerpo.conocimiento,
          usuarioId: user.id,
          clave: OPENAI_KEY,
          modelo,
          // Un documento se transcribe entero: más salida que un presupuesto.
          parametros: parametrosModelo(modelo, cuerpo.conocimiento.accion === "documento" ? 16_000 : 6_000),
          filasDeExcel,
          alUsarChat: (u) => usoChat.sumar(u as never),
          alUsarEmbed: (u) => usoEmbed.sumar(u as never),
          alUsarConfirmar: (u) => usoConfirmar.sumar(u as never),
          ia: crearViaJsonClaude({
            acumulador: adjunto && esHojaDeCalculo(adjunto) ? usoClaudeColumnas : usoClaudeLectura,
          }),
          iaConfirmar: crearViaJsonClaude({ acumulador: usoClaudeConfirmar, env: envConfirmar() }),
        });
        return json({ ...r, modelo }, 200);
      }

      if (!mensaje || !String(mensaje).trim()) {
        return json({ success: false, respuesta: "No he recibido ninguna pregunta." }, 200);
      }
      if (typeof mensaje !== "string" || mensaje.length > 16000) return json({ success: false, respuesta: "La pregunta debe tener como máximo 16000 caracteres." }, 400);
      preguntaActual = mensaje;
      // El contenido de la consulta queda en auditoría, no en logs técnicos.

      // ── Presupuesto de proveedor adjunto (16/11/2026) ──
      // Turno aparte, sin modelo de chat: lee el documento, lo casa con el
      // catalogo, lo guarda en chat_presupuestos (NO es una factura) y contesta
      // SIEMPRE con la pregunta del descuento. La comparacion llega en el
      // siguiente mensaje, con la herramienta comparar_presupuesto.
      if (adjuntoPresupuesto && typeof adjuntoPresupuesto === "object") {
        if (typeof session_id !== "string" || !session_id) return json({ success: false, respuesta: "Falta la conversación." }, 400);
        const r = await procesarPresupuesto({
          supabase,
          adjunto: adjuntoPresupuesto,
          sessionId: session_id,
          usuarioId: user.id,
          clave: OPENAI_KEY,
          modelo,
          parametros: parametrosModelo(modelo, 6_000),
          filasDeExcel,
          alUsarChat: (u) => usoChat.sumar(u as never),
          alUsarEmbed: (u) => usoEmbed.sumar(u as never),
          alUsarConfirmar: (u) => usoConfirmar.sumar(u as never),
          // PDF/foto: lectura del documento ("vision"); hojas de cálculo: solo columnasConIA ("chat").
          ia: crearViaJsonClaude({
            acumulador: esHojaDeCalculo(adjuntoPresupuesto) ? usoClaudeColumnas : usoClaudeLectura,
          }),
          iaConfirmar: crearViaJsonClaude({ acumulador: usoClaudeConfirmar, env: envConfirmar() }),
        });
        return json({ ...r, modelo, traza: { herramientas: [] } }, 200);
      }

      // Presupuesto adjunto mas reciente de esta conversacion (si lo hay).
      let presupuestoAdjunto: { id: string; proveedor: string | null; archivo: string | null; lineas: number } | null = null;
      if (typeof session_id === "string" && session_id) {
        const { data: pres } = await supabase
          .from("chat_presupuestos")
          .select("id, proveedor, nombre_archivo, lineas, lineas_sin_compra")
          .eq("session_id", session_id)
          .order("creado_en", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (pres?.id) {
          presupuestoAdjunto = {
            id: pres.id,
            proveedor: pres.proveedor ?? null,
            archivo: pres.nombre_archivo ?? null,
            lineas: (Array.isArray(pres.lineas) ? pres.lineas.length : 0) + (Number(pres.lineas_sin_compra) || 0),
          };
        }
      }

      // ── Historial de la conversacion ──
      // Las respuestas traen en `adjuntos` el contexto de herramientas que
      // guardo el panel (tipo "contexto": nombre, argumentos y proveedores/
      // productos del resultado): bucle.ts lo reconstruye como tool_calls para
      // que un seguimiento («Y de vaca») sepa de que proveedor se hablaba.
      const historial: TurnoHistorial[] = [];
      if (session_id) {
        const { data: conv, error: convErr } = await supabase
          .from("chat_facturas_conversaciones")
          .select("id")
          .eq("session_id", session_id)
          .maybeSingle();
        if (convErr) console.error("[chat-facturas] Error leyendo conversacion:", convErr.message);

        if (conv?.id) {
          const { data: previos, error: msgErr } = await supabase
            .from("chat_facturas_mensajes")
            .select("rol, contenido, adjuntos, created_at")
            .eq("conversacion_id", conv.id)
            .order("created_at", { ascending: false })
            .limit(MAX_MENSAJES_HISTORIAL + 1); // +1: la pregunta actual ya esta guardada
          if (msgErr) console.error("[chat-facturas] Error leyendo historial:", msgErr.message);

          for (const m of (previos ?? []).reverse()) {
            if (!m.contenido) continue;
            const herramientas = m.rol === "user" ? [] : contextoDeAdjuntos(m.adjuntos);
            historial.push({
              role: m.rol === "user" ? "user" : "assistant",
              content: m.contenido,
              ...(herramientas.length > 0 ? { herramientas } : {}),
            });
          }
        }
      }

      // Pista de la pregunta + bucle de function-calling (bucle.ts).
      // Traza de las herramientas: vuelve al panel para guardarla con la
      // respuesta (hilo) y con el 👍/👎 (chat_feedback).
      const traza = trazaActual;
      const { respuesta, adjuntos, modelo: modeloUsado, huboFalloDeHerramienta, sinRespuesta, sinDatos, ayuda } = await ejecutarConversacion({
        supabase,
        claveOpenAI: OPENAI_KEY,
        mensaje,
        historial,
        modelo,
        respaldo: elegido.respaldo,
        // IA_PROVEEDOR_CHAT_FACTURAS=anthropic: las rondas las contesta Claude (Opus 5.5 por defecto)
        // con el mismo bucle y las mismas herramientas. Margen de 8.000 tokens para su razonamiento.
        ia: (() => {
          const paso = crearPasoClaude("chat-facturas", { margenRazonamiento: 8000 });
          return paso ? { paso, acumulador: acumuladorClaude("chat-facturas", "chat") } : null;
        })(),
        uso: estadoUso,
        alEjecutarHerramienta: registrarHerramientaChat,
        traza,
        presupuesto: presupuestoAdjunto,
        // Una clave por conversacion: sus rondas y preguntas comparten prefijo.
        claveCache: typeof session_id === "string" && session_id ? `chat-facturas:${session_id}`.slice(0, 64) : undefined,
      });

      // Peticion que «funciono» pero no sirvio: sin respuesta redactada o con una consulta caida.
      const incidencia: MotivoIncidencia | null = sinRespuesta ? "sin_respuesta" : huboFalloDeHerramienta ? "herramienta_fallida" : null;
      if (incidencia) await registrarIncidencia(incidencia, null, modeloUsado);

      return json({
        success: true,
        respuesta,
        ...(incidencia ? { incidencia } : {}),
        ...(sinDatos && !incidencia ? { sin_datos: true } : {}),
        ...(adjuntos.length > 0 ? { adjuntos } : {}),
        ...(ayuda.sugerencias || ayuda.datos_hasta ? { ayuda } : {}),
        modelo: modeloUsado,
        traza: trazaParaPanel(traza),
      }, 200);
    } catch (error) {
      console.error("[chat-facturas] Error:", error);
      // El acumulador que estaba en uso (tras volver de Claude a OpenAI no es el último de la lista).
      (estadoUso.activo ?? usosChat[usosChat.length - 1]).marcarError();
      usoEmbed.marcarError();
      const msg = error instanceof Error ? error.message : "Error desconocido";

      // Mensaje util para el usuario segun el tipo de fallo, en vez de un
      // "hubo un error" generico que no dice si reintentar o avisar a alguien.
      const motivo = motivoDeError(msg);
      await registrarIncidencia(motivo, msg);
      let visible = "No he podido responder esta vez por un problema del servicio. Tus facturas están bien. Pulsa «Reintentar».";
      if (msg.includes("aborted") || msg.toLowerCase().includes("timeout")) {
        visible = "La consulta ha tardado demasiado y se ha cancelado. Pulsa «Reintentar» o prueba con una pregunta mas concreta (un producto, un proveedor o un mes).";
      } else if (msg.includes("OpenAI chat 429") || msg.includes("OpenAI embeddings 429")) {
        visible = "El servicio de IA esta saturado ahora mismo. Espera unos segundos y pulsa «Reintentar».";
      } else if (msg.includes("OpenAI chat 401") || msg.includes("OpenAI embeddings 401")) {
        visible = "El asistente no esta bien configurado (clave de OpenAI no valida). Avisa al administrador.";
      } else if (msg.startsWith("OpenAI")) {
        visible = "El servicio de IA no ha respondido. Pulsa «Reintentar» en un momento.";
      }

      return json({ success: false, respuesta: visible, error: msg, incidencia: motivo }, 200);
    } finally {
      // Pasa por aqui TODO: exito, error y las salidas tempranas del try. Nunca
      // lanza (ver _shared/registrar-uso-ia.ts), asi que no puede convertir una
      // respuesta buena en un 500. Se reutiliza el cliente de service role que
      // ya existe en lugar de crear otro.
      await registrarUso([...usosChat, usoEmbed, usoConfirmar, usoClaudeLectura, usoClaudeColumnas, usoClaudeConfirmar], {
        disparador: `usuario:${user.id}`,
        duracionMs: Date.now() - inicioMs,
        cliente: supabase,
      });
    }
  };

  const peticion = await req.clone().json().catch(() => null);
  const texto = String(peticion?.mensaje ?? "").trim();
  if (!texto) return await ejecutar();
  const guardada = await sinDuplicar(`${user.id}|${peticion?.session_id ?? ""}|${peticion?.tipo_interaccion ?? "consulta"}|${texto}`, async () => {
    const r = await ejecutar();
    return { status: r.status, cuerpo: await r.text() };
  });
  return new Response(guardada.cuerpo, {
    status: guardada.status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}));

