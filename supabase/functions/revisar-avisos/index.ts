// revisar-avisos: revisión de avisos de Facturas, cada madrugada.
// Qué hace y por qué: revision.ts y manejador.ts; la tarea de pg_cron, en la
// migración 20270109100000_avisos_revision_nocturna.sql.
//
// Secretos: ANTHROPIC_API_KEY (o ANTHROPIC_API_KEY_OCR: es el proceso «ocr»),
// OCR_TRABAJOS_SECRET (el de pg_cron) y GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET /
// GOOGLE_REFRESH_TOKEN (los originales viven en Drive). Siempre revisa Claude
// (Opus 5.5 por defecto; IA_MODELO_REVISAR_AVISOS e IA_ESFUERZO_REVISAR_AVISOS
// lo cambian): sin Claude no hay revisión y el caso se reintenta.
// verify_jwt = false (pg_net no lleva JWT): la autenticación es el secreto.
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
import { ClienteDrive } from "../_shared/google-drive.ts";
import { acumuladorClaude, bloqueImagen, bloquePdf, bloqueTexto, generarJson } from "../_shared/ia/cliente.ts";
import { envDeDeno, variableProveedor } from "../_shared/ia/config.ts";
import { registrarUso } from "../_shared/registrar-uso-ia.ts";
import { compararTiempoConstante } from "../_shared/tiempo-constante.ts";
import { idDriveDeUrl } from "../facturas-original/original.ts";
import { STORAGE_BUCKET } from "../procesar-factura/archivo.ts";
import { encodeBase64 } from "../procesar-factura/base64.ts";
import { crearManejador } from "./manejador.ts";
import { ESQUEMA_VEREDICTO } from "./revision.ts";

const FUNCION = "revisar-avisos";
const createClient = clienteConAuditoria(createClientBase, FUNCION);
const URL_SB = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SECRETO = Deno.env.get("OCR_TRABAJOS_SECRET");

const sb = createClient(URL_SB, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } });

declare const EdgeRuntime: { waitUntil?: (p: Promise<unknown>) => void } | undefined;

Deno.serve(conAuditoriaDePeticion(FUNCION, createClientBase, (req) => {
  const usoClaude = acumuladorClaude(FUNCION, "vision");
  const inicio = Date.now();
  const drive = new ClienteDrive({
    config: {
      clientId: Deno.env.get("GOOGLE_CLIENT_ID"),
      clientSecret: Deno.env.get("GOOGLE_CLIENT_SECRET"),
      refreshToken: Deno.env.get("GOOGLE_REFRESH_TOKEN"),
    },
  });

  const rpc = async (nombre: string, args: Record<string, unknown>) => {
    const { data, error } = await sb.rpc(nombre, args);
    if (error) throw new Error(`${nombre}: ${error.message}`);
    return data;
  };

  const manejador = crearManejador({
    autorizado: (r) => !!SECRETO && compararTiempoConstante(r.headers.get("x-ocr-secret") ?? "", SECRETO),
    lote: (dia, limite) => rpc("avisos_revision_lote", { p_dia: dia, p_limite: limite }),
    original: {
      deStorage: async (path) => {
        const { data: blob, error } = await sb.storage.from(STORAGE_BUCKET).download(path);
        if (error || !blob) throw new Error(`descarga ${path}: ${error?.message ?? "vacía"}`);
        return { bytes: new Uint8Array(await blob.arrayBuffer()), tipo: blob.type || null };
      },
      deDrive: async (url) => {
        const id = idDriveDeUrl(url);
        if (!id) return null;
        if (!drive.configurado) throw new Error("Google Drive no está configurado en el servidor");
        return await drive.descargar(id);
      },
      base64: encodeBase64,
    },
    preguntar: ({ sistema, mensaje, piezas, casoId }) =>
      generarJson<{ datos: unknown; modelo?: string }>({
        funcion: FUNCION,
        sistema,
        mensajes: [{
          role: "user",
          content: [
            bloqueTexto(mensaje),
            ...piezas.map((p) => p.mime === "application/pdf" ? bloquePdf({ base64: p.base64 }) : bloqueImagen({ base64: p.base64, mediaType: p.mime })),
          ],
        }],
        esquema: ESQUEMA_VEREDICTO,
        maxTokens: 16000,
        // Sin Claude no hay revisión: el caso vuelve a la cola (hasta 3 intentos).
        openai: () => Promise.reject(new Error("Claude no está disponible para revisar el documento")),
        desdeClaude: (r) => ({ datos: r.datos, modelo: r.modelo }),
        registro: { disparador: `aviso:${casoId}`, cliente: sb, operacion: "vision", acumulador: usoClaude },
        deps: { env: (n) => (n === variableProveedor(FUNCION) ? "anthropic" : envDeDeno(n)) },
      }),
    aplicar: (casoId, resultado) => rpc("avisos_revision_aplicar", { p_caso_id: casoId, p_resultado: resultado }),
    fallo: async (casoId, error) => {
      await rpc("avisos_revision_fallo", { p_caso_id: casoId, p_error: error });
    },
    cerrar: async (dia, error) => {
      await rpc("avisos_revision_cerrar", { p_dia: dia, p_error: error });
    },
    enSegundoPlano: async (tarea) => {
      const completa = tarea.finally(() =>
        registrarUso([usoClaude], { disparador: "cron", duracionMs: Date.now() - inicio, cliente: sb })
          .catch((e) => console.error("[revisar-avisos] ia_uso:", (e as Error)?.message ?? e))
      );
      const runtime = typeof EdgeRuntime !== "undefined" ? EdgeRuntime : undefined;
      if (runtime && typeof runtime.waitUntil === "function") runtime.waitUntil(completa);
      else await completa;
    },
  });
  return manejador(req);
}));
