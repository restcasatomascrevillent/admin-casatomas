// Auditoría › Control › tareas programadas (20270106100000_tareas_programadas_dias) contra un Postgres en memoria
// (PGlite) con un esquema «cron» de mentira (PGlite no trae pg_cron). Nunca toca Supabase.
//
//   npm run test:tareas-programadas-dias:db
//
// Demuestra:
//   · sin pg_cron se aplica, no programa nada y el calendario sale vacío;
//   · con pg_cron programa «tareas-programadas-resumen» una sola vez y al aplicarse resume el historial que haya;
//   · un resumen por tarea y día de Madrid: ejecuciones, fallos, primera y última, cómo acabó la última, último
//     fallo y duración media; una ejecución a las 23:30 UTC cuenta en el día siguiente de Madrid;
//   · si el historial de un día ya se ha borrado en parte, el resumen no baja;
//   · el calendario pone hoy al día, filtra por fechas, añade la revisión del chat IA y rechaza rangos raros;
//   · solo el super admin lo lee; nadie toca la tabla desde la API; es idempotente y el rollback lo quita todo.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20270106100000_tareas_programadas_dias.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270106100000_tareas_programadas_dias_ROLLBACK.sql", "utf8");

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
  create function cron.schedule(p_nombre text, p_cuando text, p_orden text) returns bigint language sql as
    $$ insert into cron.job (jobname, schedule, command) values (p_nombre, p_cuando, p_orden) returning jobid $$;
  create function cron.unschedule(p_id bigint) returns boolean language sql as
    $$ delete from cron.job where jobid = p_id returning true $$;
`;

// 1. Sin pg_cron ─────────────────────────────────────────────────────────────
{
  const db = new PGlite();
  await db.exec(BASE);
  await db.exec(MIGRACION);
  const r = (await db.query(`select public.tareas_programadas_calendario(current_date - 5, current_date) as j`)).rows[0].j;
  igual(r, { dias: [], revision_ia: [] }, "sin pg_cron, calendario vacío");
  igual((await db.query(`select public.tareas_programadas_resumir(3) as n`)).rows[0].n, 0, "sin pg_cron no resume nada");
  await db.close();
}

// 2. Con pg_cron ─────────────────────────────────────────────────────────────
const db = new PGlite();
await db.exec(`set timezone = 'UTC'`);
await db.exec(BASE);
await db.exec(CRON);
// Historial previo: se resume al aplicar la migración. Horas fijas respecto a hoy (Madrid).
await db.exec(`
  create table public.hoy as select (now() at time zone 'Europe/Madrid')::date as d;
  insert into cron.job (jobname, schedule) values ('facturas-alertas', '15 6 * * *'), ('procesar-logs-web', '*/5 * * * *');
  insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
  select 1, 'succeeded', '1 row', t, t + interval '4 seconds'
    from (select ((d - 2)::timestamp + interval '6 hours 15 minutes') at time zone 'Europe/Madrid' as t from public.hoy) x;
  insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
  select 2, case when g = 3 then 'failed' else 'succeeded' end, case when g = 3 then 'ERROR: tiempo agotado' else '1 row' end,
         t + (g || ' minutes')::interval, t + (g || ' minutes')::interval + interval '2 seconds'
    from (select ((d - 2)::timestamp + interval '10 hours') at time zone 'Europe/Madrid' as t from public.hoy) x, generate_series(1, 5) g;
  -- 23:30 UTC de anteayer = 00:30 de ayer en Madrid (invierno) → cuenta ayer.
  insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
  select 2, 'succeeded', '1 row', ((d - 1)::timestamp + interval '30 minutes') at time zone 'Europe/Madrid',
         ((d - 1)::timestamp + interval '31 minutes') at time zone 'Europe/Madrid' from public.hoy;
`);
await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente
const valor = async (sql, p = []) => Object.values((await db.query(sql, p)).rows[0])[0];
const fila = async (tarea, atras) =>
  (await db.query(`select t.* from public.tareas_programadas_dias t, public.hoy h where t.tarea = $1 and t.dia = h.d - $2::int`, [tarea, atras])).rows[0];

igual(await valor(`select count(*)::int from cron.job where jobname = 'tareas-programadas-resumen'`), 1, "la tarea de resumen, una vez");
igual(await valor(`select schedule from cron.job where jobname = 'tareas-programadas-resumen'`), "53 * * * *", "cada hora, minuto 53");

let a = await fila("facturas-alertas", 2);
igual([a.ejecuciones, a.fallos, a.ultimo_estado, a.ultimo_mensaje, a.horario, Number(a.segundos_media)], [1, 0, "succeeded", "1 row", "15 6 * * *", 4], "alertas: una ejecución correcta de 4 s");
let l = await fila("procesar-logs-web", 2);
igual([l.ejecuciones, l.fallos, l.ultimo_estado, l.ultimo_fallo, Number(l.segundos_media)], [5, 1, "succeeded", "ERROR: tiempo agotado", 2], "logs: 5 ejecuciones, 1 fallo, la última bien");
igual(l.primera < l.ultima && l.ultimo_fallo_en > l.primera && l.ultimo_fallo_en < l.ultima, true, "primera, fallo y última en orden");
igual((await fila("procesar-logs-web", 1)).ejecuciones, 1, "00:30 de Madrid cuenta en su día de Madrid");

// El historial se borra en parte: el resumen no baja.
await db.exec(`delete from cron.job_run_details where jobid = 2 and status = 'failed'`);
await db.exec(`select public.tareas_programadas_resumir(8)`);
l = await fila("procesar-logs-web", 2);
igual([l.ejecuciones, l.fallos, l.ultimo_fallo], [5, 1, "ERROR: tiempo agotado"], "con historial borrado, se conserva lo que constaba");

// El calendario pone hoy al día y añade la revisión del chat IA.
await db.exec(`
  insert into cron.job_run_details (jobid, status, return_message, start_time, end_time) values (1, 'failed', 'ERROR: hoy no', now(), now());
  create table public.chat_ia_revision_dias (dia date primary key, total int, revisadas int, ultimo_intento timestamptz,
    terminado_en timestamptz, error text);
  insert into public.chat_ia_revision_dias select d - 1, 8, 8, now(), now(), null from public.hoy;
`);
const cal = (await db.query(`select public.tareas_programadas_calendario(h.d - 1, h.d) as j from public.hoy h`)).rows[0].j;
igual(cal.dias.map((d) => d.tarea).sort(), ["facturas-alertas", "procesar-logs-web"], "solo los días pedidos (ayer y hoy)");
const hoyAlertas = cal.dias.find((d) => d.tarea === "facturas-alertas");
igual([hoyAlertas.ejecuciones, hoyAlertas.fallos, hoyAlertas.ultimo_estado, hoyAlertas.ultimo_fallo], [1, 1, "failed", "ERROR: hoy no"], "la ejecución de ahora mismo ya sale");
igual("actualizado_en" in hoyAlertas, false, "sin columnas internas");
igual([cal.revision_ia.length, cal.revision_ia[0].total, cal.revision_ia[0].revisadas, cal.revision_ia[0].terminado], [1, 8, 8, true], "lo que hizo la revisión del chat IA hoy");
igual(cal.revision_ia[0].dia, await valor(`select d::text from public.hoy`), "en el día en que trabajó");
await falla(db.query(`select public.tareas_programadas_calendario('2026-12-31', '2026-12-01')`), /rango no válido/, "rango al revés");
await falla(db.query(`select public.tareas_programadas_calendario('2026-01-01', '2026-12-01')`), /rango no válido/, "rango demasiado largo");
await falla(db.query(`select public.tareas_programadas_resumir(99)`), /días no válidos/, "días no válidos");

// 3. Permisos ────────────────────────────────────────────────────────────────
await db.exec(`update public.super_prueba set es = false`);
await falla(db.query(`select public.tareas_programadas_calendario(current_date, current_date)`), /Solo el super admin/, "un usuario normal no lo ve");
await db.exec(`update public.super_prueba set es = true`);
const priv = async (rol, que, tipo = "function") =>
  valor(tipo === "function" ? `select has_function_privilege('${rol}', '${que}', 'execute')` : `select has_table_privilege('${rol}', '${que}', 'select')`);
igual(await priv("anon", "public.tareas_programadas_calendario(date,date)"), false, "anon no llama al calendario");
igual(await priv("authenticated", "public.tareas_programadas_calendario(date,date)"), true, "el panel sí (y la función comprueba el super admin)");
igual(await priv("authenticated", "public.tareas_programadas_resumir(int)"), false, "el panel no puede resumir a mano");
igual(await priv("authenticated", "public.tareas_programadas_dias", "table"), false, "la tabla no se lee desde la API");
igual(await valor(`select relrowsecurity from pg_class where relname = 'tareas_programadas_dias'`), true, "RLS activada");

// 4. Rollback ────────────────────────────────────────────────────────────────
await db.exec(ROLLBACK);
igual(await valor(`select to_regclass('public.tareas_programadas_dias') is null`), true, "rollback quita la tabla");
igual(await valor(`select count(*)::int from cron.job where jobname = 'tareas-programadas-resumen'`), 0, "y la tarea");
igual(await valor(`select count(*)::int from cron.job`), 2, "sin tocar las demás tareas");
await db.exec(MIGRACION);
igual(await valor(`select to_regprocedure('public.tareas_programadas_calendario(date,date)') is null`), false, "se puede volver a aplicar");
await db.close();

console.log(`tareas_programadas_dias: ${comprobaciones} comprobaciones OK`);
