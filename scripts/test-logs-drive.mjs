// Logs semanales en Drive (20261231100000_logs_drive) contra un Postgres en memoria (PGlite) con un
// esquema «cron» de mentira (PGlite no trae pg_cron). Nunca toca Supabase.
//
//   npm run test:logs-drive:db
//
// Demuestra:
//   · sin pg_cron la migración se aplica, no programa nada y «tareas» sale vacía;
//   · con pg_cron programa «logs-drive-semanal» una sola vez (idempotente);
//   · la ventana es de lunes a lunes en hora de Madrid (también con cambio de hora) y solo acepta lunes;
//   · cada fuente saca sus filas en JSON, ordenadas por fecha e id, por lotes sin huecos ni repetidas,
//     y web/admin se reparten todos los eventos;
//   · contar coincide con lo que sale por lotes;
//   · disparar solo actúa el lunes de 00:00 a 00:59 de Madrid (o forzado) y sin Vault no llama a nada;
//   · solo service_role puede usarlas; el rollback lo quita todo y se puede volver a aplicar.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20261231100000_logs_drive.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20261231100000_logs_drive_ROLLBACK.sql", "utf8");

let comprobaciones = 0;
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };
const ROLES = `create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;`;
const TABLAS = `
  create table public.audit_log (id uuid primary key default gen_random_uuid(), created_at timestamptz not null, accion text);
  create table public.web_eventos (id bigint generated always as identity primary key, ocurrido_en timestamptz not null, proyecto text not null, tipo text);
`;

// 1. Sin pg_cron ─────────────────────────────────────────────────────────────
{
  const db = new PGlite();
  await db.exec(ROLES);
  await db.exec(TABLAS);
  await db.exec(MIGRACION);
  const r = (await db.query(`select public.logs_drive_lote('tareas', '2026-12-07', 0, 10) as j`)).rows[0].j;
  igual(r, { filas: 0, texto: "" }, "sin pg_cron, tareas vacía");
  igual((await db.query(`select public.logs_drive_contar('tareas', '2026-12-07') as n`)).rows[0].n, 0, "sin pg_cron, 0 tareas");
  igual((await db.query(`select public.logs_drive_disparar('2026-12-07') as r`)).rows[0].r, "sin_vault", "sin Vault no llama");
  await db.close();
}

// 2. Con un pg_cron de mentira ───────────────────────────────────────────────
const db = new PGlite();
await db.exec(ROLES);
await db.exec(TABLAS);
await db.exec(`
  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
  create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, start_time timestamptz, end_time timestamptz);
  create function cron.schedule(p_nombre text, p_cuando text, p_orden text) returns bigint language sql as
    $$ insert into cron.job (jobname, schedule, command) values (p_nombre, p_cuando, p_orden) returning jobid $$;
  create function cron.unschedule(p_id bigint) returns boolean language sql as
    $$ delete from cron.job where jobid = p_id returning true $$;
`);
await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente
const valor = async (sql, p = []) => Object.values((await db.query(sql, p)).rows[0])[0];

igual(await valor(`select count(*)::int from cron.job where jobname = 'logs-drive-semanal'`), 1, "la tarea queda programada una vez");
igual(await valor(`select schedule from cron.job where jobname = 'logs-drive-semanal'`), "5 * * * 0,1", "domingo y lunes (UTC), minuto 5");

// Ventana de Madrid: invierno (+1) y la semana del cambio de hora de marzo (+1 → +2).
igual(await valor(`select desde::text from public.logs_drive_ventana('2026-12-07')`), "2026-12-06 23:00:00+00", "inicio lunes 00:00 Madrid (invierno)");
igual(await valor(`select hasta::text from public.logs_drive_ventana('2026-12-07')`), "2026-12-13 23:00:00+00", "fin lunes siguiente 00:00 Madrid");
igual(await valor(`select hasta::text from public.logs_drive_ventana('2027-03-22')`), "2027-03-28 22:00:00+00", "la semana del cambio de hora acaba a las 00:00 de verano");
await falla(db.query(`select public.logs_drive_lote('web', '2026-12-08')`), /lunes/, "solo semanas que empiezan en lunes");
await falla(db.query(`select public.logs_drive_lote('otra', '2026-12-07')`), /fuente desconocida/, "fuente desconocida");
await falla(db.query(`select public.logs_drive_lote('web', '2026-12-07', -1, 10)`), /lote no válido/, "lote no válido");

// Datos: 7 eventos de la web dentro (uno justo en el límite de inicio), uno antes y uno justo en el fin (fuera);
// 3 del resto de proyectos; 2 de auditoría con la misma hora (desempata el id); 4 tareas.
await db.exec(`
  insert into public.web_eventos (ocurrido_en, proyecto, tipo)
    select timestamptz '2026-12-06 23:00:00+00' + (g || ' hours')::interval, 'casa-tomas-story', 'visita_' || g from generate_series(0, 6) g;
  insert into public.web_eventos (ocurrido_en, proyecto, tipo) values
    ('2026-12-06 22:59:59+00', 'casa-tomas-story', 'antes'),
    ('2026-12-13 23:00:00+00', 'casa-tomas-story', 'despues'),
    ('2026-12-08 10:00:00+00', 'supabase', 'error_servidor'),
    ('2026-12-09 10:00:00+00', 'admin-casatomas', 'error_panel'),
    ('2026-12-07 10:00:00+00', 'supabase', 'error_temprano');
  insert into public.audit_log (id, created_at, accion) values
    ('00000000-0000-0000-0000-000000000002', '2026-12-10 12:00:00+00', 'segunda'),
    ('00000000-0000-0000-0000-000000000001', '2026-12-10 12:00:00+00', 'primera'),
    ('00000000-0000-0000-0000-000000000003', '2026-11-30 12:00:00+00', 'otra_semana');
  insert into cron.job_run_details (jobid, status, start_time) values
    (1, 'succeeded', '2026-12-06 23:00:00+00'), (1, 'failed', '2026-12-12 05:00:00+00'),
    (99, 'succeeded', '2026-12-08 05:00:00+00'), (1, 'succeeded', '2026-12-05 05:00:00+00');
`);
const lineas = async (fuente, lote) => {
  const salida = [];
  for (let desde = 0; ; desde += lote) {
    const j = await valor(`select public.logs_drive_lote($1, '2026-12-07', $2, $3)`, [fuente, desde, lote]);
    if (j.filas === 0) break;
    const ls = j.texto.split("\n");
    igual(ls.length, j.filas, `${fuente}: filas = líneas del lote`);
    salida.push(...ls.map((l) => JSON.parse(l)));
    if (j.filas < lote) break;
  }
  return salida;
};
const web = await lineas("web", 3);
igual(web.map((e) => e.tipo), ["visita_0", "visita_1", "visita_2", "visita_3", "visita_4", "visita_5", "visita_6"], "web: solo la semana, en orden, por lotes sin huecos");
igual(await valor(`select public.logs_drive_contar('web', '2026-12-07')`), 7, "contar web");
const admin = await lineas("admin", 2);
igual(admin.map((e) => e.tipo), ["error_temprano", "error_servidor", "error_panel"], "admin: el resto de proyectos, en orden");
igual(await valor(`select public.logs_drive_contar('admin', '2026-12-07')`), 3, "contar admin");
igual((await lineas("auditoria", 10)).map((a) => a.accion), ["primera", "segunda"], "auditoría: misma hora, desempata el id");
const tareas = await lineas("tareas", 10);
igual(tareas.map((t) => [t.status, t.jobname]), [["succeeded", null], ["succeeded", null], ["failed", null]], "tareas: de la semana, con jobname");
await db.exec(`insert into cron.job (jobid, jobname) values (99, 'avisos-telegram')`);
igual((await lineas("tareas", 10))[1].jobname, "avisos-telegram", "tareas: jobname de cron.job");
igual(await valor(`select public.logs_drive_contar('tareas', '2026-12-07')`), 3, "contar tareas");

// Disparar: fuera de hora no toca; con semana o forzado llega a Vault (que aquí no hay).
const hoy = await valor(`select (extract(isodow from now() at time zone 'Europe/Madrid') = 1 and extract(hour from now() at time zone 'Europe/Madrid') = 0)`);
if (!hoy) igual(await valor(`select public.logs_drive_disparar()`), "no_toca", "fuera del lunes 00:xx no hace nada");
igual(await valor(`select public.logs_drive_disparar(null, true)`), "sin_vault", "forzado sin Vault");
igual(await valor(`select public.logs_drive_disparar('2026-12-07')`), "sin_vault", "con semana sin Vault");
await falla(db.query(`select public.logs_drive_disparar('2026-12-09')`), /lunes/, "disparar valida el lunes");

// Permisos: solo service_role.
for (const rol of ["anon", "authenticated"]) {
  await db.exec(`set role ${rol}`);
  await falla(db.query(`select public.logs_drive_lote('web', '2026-12-07')`), /permission denied/, `${rol} no lee lotes`);
  await falla(db.query(`select public.logs_drive_contar('web', '2026-12-07')`), /permission denied/, `${rol} no cuenta`);
  await falla(db.query(`select public.logs_drive_disparar('2026-12-07')`), /permission denied/, `${rol} no dispara`);
  await db.exec(`reset role`);
}
await db.exec(`grant select on public.web_eventos to service_role; set role service_role`);
igual(await valor(`select public.logs_drive_contar('web', '2026-12-07')`), 7, "service_role sí");
await db.exec(`reset role`);

// Rollback y vuelta a aplicar.
await db.exec(ROLLBACK);
igual(await valor(`select count(*)::int from cron.job where jobname = 'logs-drive-semanal'`), 0, "rollback quita la tarea");
igual(await valor(`select count(*)::int from pg_proc where proname like 'logs_drive%'`), 0, "rollback quita las funciones");
await db.exec(MIGRACION);
igual(await valor(`select count(*)::int from cron.job where jobname = 'logs-drive-semanal'`), 1, "se vuelve a aplicar");
await db.close();

console.log(`logs-drive: ${comprobaciones} comprobaciones OK`);
