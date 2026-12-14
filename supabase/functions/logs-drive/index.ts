// logs-drive: los logs semanales en Google Drive › LOGS › año › mes › semana,
// y su consulta desde Super Admin › Auditoría › Logs en Drive. La lógica y su
// explicación están en manejador.ts; la tarea de los lunes, en la migración
// 20261231100000_logs_drive.sql.
// Secretos: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN (los de
// las facturas), OCR_TRABAJOS_SECRET (el de pg_cron) y, opcional,
// LOGS_DRIVE_CARPETA_ID para guardarlos en otra carpeta.
// verify_jwt = false (pg_net no lleva JWT): la autenticación es el secreto o el super admin.
import { createClient as createClientBase } from "https://esm.sh/@supabase/supabase-js@2";
import { clienteConAuditoria, conAuditoriaDePeticion } from "../_shared/audit-client.ts";
import { exigirSuperAdmin } from "../_shared/autorizacion.ts";
import { ClienteDrive } from "../_shared/google-drive.ts";
import { compararTiempoConstante } from "../_shared/tiempo-constante.ts";
import { CORS, crearManejador } from "./manejador.ts";

const createClient = clienteConAuditoria(createClientBase, "logs-drive");
const URL_SB = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SECRETO = Deno.env.get("OCR_TRABAJOS_SECRET");

const sb = createClient(URL_SB, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } });

const manejador = crearManejador({
  autorizar: async (req) => {
    if (req.headers.has("x-ocr-secret")) {
      const ok = !!SECRETO && compararTiempoConstante(req.headers.get("x-ocr-secret") ?? "", SECRETO);
      if (ok) return { ok: true, userId: "servidor", email: null };
      return {
        ok: false,
        status: 401,
        response: new Response(JSON.stringify({ ok: false, error: "unauthorized" }), { status: 401, headers: { ...CORS, "Content-Type": "application/json" } }),
      };
    }
    return exigirSuperAdmin(req, { crearCliente: createClient, corsHeaders: CORS });
  },
  drive: new ClienteDrive({
    config: {
      clientId: Deno.env.get("GOOGLE_CLIENT_ID"),
      clientSecret: Deno.env.get("GOOGLE_CLIENT_SECRET"),
      refreshToken: Deno.env.get("GOOGLE_REFRESH_TOKEN"),
    },
  }),
  rpc: async (nombre, args) => {
    const { data, error } = await sb.rpc(nombre, args);
    if (error) throw new Error(`${nombre}: ${error.message}`);
    return data;
  },
  carpetaLogs: Deno.env.get("LOGS_DRIVE_CARPETA_ID"),
  // Producción (casatomas-prod): en la demo la carpeta se llama «LOGS (demo)».
  produccion: URL_SB.includes("haqmmdfdzzatdnrrcgez"),
});

Deno.serve(conAuditoriaDePeticion("logs-drive", createClientBase, manejador));
