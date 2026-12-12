// Limpieza del historial de pg_cron (20261228100000_limpieza_historial_cron, CAS-42) contra un Postgres
// en memoria (PGlite) con un esquema «cron» de mentira (PGlite no trae pg_cron). Nunca toca Supabase.
//
//   npm run test:limpieza-historial-cron:db
//
// Demuestra:
//   · sin pg_cron la migración se aplica y la función no hace nada;
//   · con pg_cron programa «cron-historial-limpieza» una sola vez (idempotente);
//   · borra solo lo de hace más de 7 días, por lotes, con el tope por llamada, y deja lo reciente
//     y las ejecuciones aún en marcha recientes;
//   · rechaza parámetros absurdos y solo service_role puede llamarla;
//   · el rollback quita la tarea y la función, y la migración se puede aplicar otra vez.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20261228100000_limpieza_historial_cron.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20261228100000_limpieza_historial_cron_ROLLBACK.sql", "utf8");

let comprobaciones = 0;
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };
const ROLES = `create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;`;

// 1. Sin pg_cron ─────────────────────────────────────────────────────────────
{
  const db = new PGlite();
  await db.exec(ROLES);
  await db.exec(MIGRACION);
  igual((await db.query(`select public.cron_historial_limpiar() as n`)).rows[0].n, 0, "sin pg_cron no borra nada");
  await db.close();
}

// 2. Con un pg_cron de mentira ───────────────────────────────────────────────
const db = new PGlite();
await db.exec(ROLES);
await db.exec(`
  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
  create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text,
    return_message text, start_time timestamptz, end_time timestamptz);
  create function cron.schedule(p_nombre text, p_cuando text, p_orden text) returns bigint language sql as
    $$ insert into cron.job (jobname, schedule, command) values (p_nombre, p_cuando, p_orden) returning jobid $$;
  create function cron.unschedule(p_id bigint) returns boolean language sql as
    $$ delete from cron.job where jobid = p_id returning true $$;
`);
await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente
const valor = async (sql) => Object.values((await db.query(sql)).rows[0])[0];

igual(await valor(`select count(*)::int from cron.job where jobname = 'cron-historial-limpieza'`), 1, "la tarea queda programada una vez");
igual(await valor(`select schedule from cron.job where jobname = 'cron-historial-limpieza'`), "23 * * * *", "cada hora en el minuto 23");
igual(await valor(`select command from cron.job where jobname = 'cron-historial-limpieza'`).then((c) => c.trim()),
  "select public.cron_historial_limpiar();", "llama a la función con sus valores por defecto");

// 25 viejas (10 días), 5 justo dentro (6 días), 3 recientes y 1 en marcha sin end_time.
await db.exec(`
  insert into cron.job_run_details (jobid, status, start_time, end_time)
    select 1, 'succeeded', now() - interval '10 days', now() - interval '10 days' from generate_series(1, 25);
  insert into cron.job_run_details (jobid, status, start_time, end_time)
    select 1, 'failed', now() - interval '6 days', now() - interval '6 days' from generate_series(1, 5);
  insert into cron.job_run_details (jobid, status, start_time, end_time)
    select 2, 'succeeded', now() - interval '1 hour', now() - interval '1 hour' from generate_series(1, 3);
  insert into cron.job_run_details (jobid, status, start_time) values (2, 'running', now());
`);

igual(await valor(`select public.cron_historial_limpiar(7, 4, 3)`), 12, "respeta el tope por llamada (3 lotes de 4)");
igual(await valor(`select count(*)::int from cron.job_run_details`), 22, "quedan 13 viejas + 9 recientes");
igual(await valor(`select public.cron_historial_limpiar()`), 13, "con los valores por defecto borra el resto de lo viejo");
igual(await valor(`select count(*)::int from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days'`), 0,
  "no queda nada de hace más de 7 días");
igual(await valor(`select count(*)::int from cron.job_run_details`), 9, "lo de los últimos 7 días y lo que está en marcha se queda");
igual(await valor(`select public.cron_historial_limpiar(5)`), 5, "con 5 días se lleva también las de hace 6");
igual(await valor(`select public.cron_historial_limpiar()`), 0, "sin nada viejo no borra nada");

await falla(db.query(`select public.cron_historial_limpiar(0)`), /parámetros no válidos/, "0 días se rechaza");
await falla(db.query(`select public.cron_historial_limpiar(7, 0)`), /parámetros no válidos/, "lote 0 se rechaza");
for (const rol of ["anon", "authenticated"]) {
  await db.exec(`set role ${rol}`);
  await falla(db.query(`select public.cron_historial_limpiar()`), /permission denied/, `${rol} no puede llamarla`);
  await db.exec(`reset role`);
}
await db.exec(`set role service_role`);
igual(await valor(`select public.cron_historial_limpiar()`), 0, "service_role sí puede");
await db.exec(`reset role`);

// 3. Rollback y vuelta a aplicar ─────────────────────────────────────────────
await db.exec(ROLLBACK);
igual(await valor(`select count(*)::int from cron.job where jobname = 'cron-historial-limpieza'`), 0, "el rollback quita la tarea");
igual(await valor(`select to_regprocedure('public.cron_historial_limpiar(int, int, int)') is null`), true, "y la función");
await db.exec(ROLLBACK); // idempotente
await db.exec(MIGRACION);
igual(await valor(`select count(*)::int from cron.job where jobname = 'cron-historial-limpieza'`), 1, "se puede volver a aplicar");

await db.close();
console.log(`✅ limpieza del historial de pg_cron: ${comprobaciones} comprobaciones`);
