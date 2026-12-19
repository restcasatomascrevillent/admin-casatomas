// Super Admin › Tickets › Tareas programadas (20270105100000_tareas_programadas_estado) contra un Postgres en memoria
// (PGlite) con un esquema «cron» de mentira (PGlite no trae pg_cron). Nunca toca Supabase.
//
//   npm run test:tareas-programadas:db
//
// Demuestra:
//   · sin pg_cron ni tablas de Logs/IA se aplica y devuelve las tareas como «no existe»;
//   · con pg_cron: activa, horario, última ejecución, ejecuciones y fallos de 7 días y último fallo de cada tarea;
//   · lee el último día de la revisión del chat IA y la tanda diaria de los logs;
//   · solo el super admin: los demás reciben un error;
//   · es idempotente y el rollback la quita.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20270105100000_tareas_programadas_estado.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270105100000_tareas_programadas_estado_ROLLBACK.sql", "utf8");

let comprobaciones = 0;
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const BASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth; grant usage on schema auth to anon, authenticated, service_role;
  create table public.super_prueba (es boolean);
  insert into public.super_prueba values (true);
  create function auth.uid() returns uuid language sql stable as $$ select '00000000-0000-0000-0000-0000000000aa'::uuid $$;
  create function public.is_super_admin(u uuid) returns boolean language sql stable security definer as
    $$ select es from public.super_prueba limit 1 $$;
`;
const CRON = `
  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
  create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, return_message text,
    start_time timestamptz, end_time timestamptz);
`;
const LOGS_E_IA = `
  create table public.web_logs_estado (id boolean primary key default true, ultimo_proceso_ok timestamptz,
    ultimo_proceso_fin timestamptz, ultimo_error text, linear_tanda_ultimo_dia date);
  insert into public.web_logs_estado values (true, '2026-12-19 09:55+00', '2026-12-19 09:55:20+00', null, '2026-12-19');
  create table public.web_logs_config (id boolean primary key default true, linear_tanda_hora smallint);
  insert into public.web_logs_config values (true, 7);
  create table public.chat_ia_revision_dias (dia date primary key, total int, revisadas int, ultimo_intento timestamptz,
    terminado_en timestamptz, error text);
  insert into public.chat_ia_revision_dias values
    ('2026-12-17', 5, 5, '2026-12-18 06:00+00', '2026-12-18 06:01+00', null),
    ('2026-12-18', 8, 6, '2026-12-19 06:00+00', null, 'tiempo agotado');
`;

// 1. Sin pg_cron ni tablas ──────────────────────────────────────────────────
{
  const db = new PGlite();
  await db.exec(BASE);
  await db.exec(MIGRACION);
  const r = (await db.query(`select public.tareas_programadas_estado() as j`)).rows[0].j;
  igual(r.cron, false, "sin pg_cron");
  igual(r.tareas["chat-ia-revision-diaria"], { existe: false }, "la revisión IA no existe");
  igual(r.tareas["logs-drive-semanal"], { existe: false }, "logs a Drive no existe");
  igual(r.tareas["procesar-logs-web"], { existe: false }, "logs diarios no existe");
  igual(r.revision_ia, null, "sin revisión IA");
  igual(r.logs_diarios, null, "sin logs");
  await db.close();
}

// 2. Con pg_cron y tablas ────────────────────────────────────────────────────
const db = new PGlite();
await db.exec(BASE);
await db.exec(CRON);
await db.exec(LOGS_E_IA);
await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente
await db.exec(`
  insert into cron.job (jobname, schedule, active) values
    ('chat-ia-revision-diaria', '*/10 * * * *', true),
    ('logs-drive-semanal', '5 * * * 0,1', false),
    ('otra-tarea', '* * * * *', true);
  insert into cron.job_run_details (jobid, status, return_message, start_time, end_time) values
    (1, 'succeeded', '1 row', now() - interval '20 minutes', now() - interval '20 minutes'),
    (1, 'failed', 'ERROR: algo falló', now() - interval '10 minutes', now() - interval '10 minutes'),
    (1, 'succeeded', '1 row', now() - interval '9 days', now() - interval '9 days'),
    (3, 'failed', 'no sale', now(), now());
`);
const r = (await db.query(`select public.tareas_programadas_estado() as j`)).rows[0].j;
const ia = r.tareas["chat-ia-revision-diaria"];
igual(r.cron, true, "con pg_cron");
igual([ia.existe, ia.activa, ia.horario], [true, true, "*/10 * * * *"], "revisión IA activa cada 10 min");
igual([ia.ejecuciones_7d, ia.fallos_7d], [2, 1], "2 ejecuciones y 1 fallo en 7 días");
igual([ia.ultima.estado, ia.ultima.mensaje], ["failed", "ERROR: algo falló"], "la última es el fallo");
igual(ia.ultimo_fallo.mensaje, "ERROR: algo falló", "último fallo");
const drive = r.tareas["logs-drive-semanal"];
igual([drive.existe, drive.activa, drive.ultima, drive.ejecuciones_7d, drive.ultimo_fallo], [true, false, null, 0, null], "Drive en pausa y sin ejecuciones");
igual(r.tareas["procesar-logs-web"], { existe: false }, "logs diarios sin tarea");
igual(Object.keys(r.tareas).sort(), ["chat-ia-revision-diaria", "logs-drive-semanal", "procesar-logs-web"], "no enseña otras tareas");
igual([r.revision_ia.dia, r.revision_ia.total, r.revision_ia.revisadas, r.revision_ia.error], ["2026-12-18", 8, 6, "tiempo agotado"], "último día de la revisión IA");
igual([r.logs_diarios.tanda_hora, r.logs_diarios.tanda_ultimo_dia, r.logs_diarios.ultimo_error], [7, "2026-12-19", null], "tanda diaria de los logs");

// 3. Permisos ────────────────────────────────────────────────────────────────
await db.exec(`update public.super_prueba set es = false`);
await falla(db.query(`select public.tareas_programadas_estado()`), /Solo el super admin/, "un usuario normal no la ve");
await db.exec(`update public.super_prueba set es = true`);
igual(
  (await db.query(`select has_function_privilege('anon', 'public.tareas_programadas_estado()', 'execute') as p`)).rows[0].p,
  false, "anon no la puede llamar");
igual(
  (await db.query(`select has_function_privilege('authenticated', 'public.tareas_programadas_estado()', 'execute') as p`)).rows[0].p,
  true, "el panel la puede llamar (y la función comprueba el super admin)");

// 4. Rollback ────────────────────────────────────────────────────────────────
await db.exec(ROLLBACK);
igual((await db.query(`select to_regprocedure('public.tareas_programadas_estado()') is null as q`)).rows[0].q, true, "rollback la quita");
await db.exec(MIGRACION);
igual((await db.query(`select to_regprocedure('public.tareas_programadas_estado()') is null as q`)).rows[0].q, false, "se puede volver a aplicar");
await db.close();

console.log(`tareas_programadas_estado: ${comprobaciones} comprobaciones OK`);
