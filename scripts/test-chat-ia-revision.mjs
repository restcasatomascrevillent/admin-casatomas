// Revisión diaria del chat IA (20270102100000_chat_ia_revision_diaria) contra un Postgres en memoria (PGlite) con un
// esquema «cron» de mentira (PGlite no trae pg_cron). Nunca toca Supabase.
//
//   npm run test:chat-ia-revision:db
//
// Demuestra:
//   · sin pg_cron se aplica y no programa nada; con pg_cron programa «chat-ia-revision-diaria» una vez (idempotente);
//   · pendientes: solo las respuestas del día de Madrid (bordes incluidos), cada una con su pregunta, el hilo anterior,
//     el 👎, la repregunta y el adjunto de herramientas; las ya revisadas no vuelven; el lote respeta el límite;
//   · disparar: antes de las 07:00 no toca, un día terminado no se repite, sin Vault no llama;
//   · permisos: pendientes y disparar solo service_role; quien lee Facturas ve las revisiones, quien edita solo
//     cambia la decisión (y el trigger apunta quién y cuándo); nadie del panel inserta;
//   · el rollback lo quita todo y se puede volver a aplicar.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20270102100000_chat_ia_revision_diaria.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270102100000_chat_ia_revision_diaria_ROLLBACK.sql", "utf8");

let comprobaciones = 0;
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const BASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth; grant usage on schema auth to anon, authenticated, service_role;
  create table public.permisos_prueba (seccion text primary key, leer boolean, escribir boolean);
  insert into public.permisos_prueba values ('facturas', true, true);
  grant select on public.permisos_prueba to authenticated;
  create function auth.uid() returns uuid language sql stable as $$ select '00000000-0000-0000-0000-0000000000aa'::uuid $$;
  create function public.can_read_section(s text) returns boolean language sql stable as
    $$ select coalesce((select leer from public.permisos_prueba where seccion = s), false) $$;
  create function public.can_write_section(s text) returns boolean language sql stable as
    $$ select coalesce((select escribir from public.permisos_prueba where seccion = s), false) $$;
  create table public.mensajes_chat (
    id uuid primary key, conversacion_id uuid, session_id text not null default 's', role text not null,
    content text not null, adjuntos jsonb, created_at timestamptz);
  create table public.chat_feedback (id bigint generated always as identity primary key, mensaje_id uuid,
    valoracion smallint, comentario text);
`;
const CRON = `
  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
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
  const r = (await db.query(`select public.chat_ia_revision_pendientes('2026-12-16') as j`)).rows[0].j;
  igual(r, { total: 0, pendientes: 0, lote: [] }, "sin mensajes, nada pendiente");
  await db.close();
}

// 2. Con un pg_cron de mentira ───────────────────────────────────────────────
const db = new PGlite();
await db.exec(BASE);
await db.exec(CRON);
await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente
const valor = async (sql, p = []) => Object.values((await db.query(sql, p)).rows[0])[0];

igual(await valor(`select count(*)::int from cron.job where jobname = 'chat-ia-revision-diaria'`), 1, "tarea programada una vez");
igual(await valor(`select schedule from cron.job where jobname = 'chat-ia-revision-diaria'`), "*/10 * * * *", "cada 10 minutos");

// Conversación A (16/12 Madrid = UTC+1): saludo, pregunta 1 → respuesta 1 (👎), repregunta a los 60 s → respuesta 2.
// Respuesta de A justo antes de medianoche de Madrid (dentro) y otra justo a medianoche (fuera, es del 17).
// Conversación B: una pregunta el 15 a las 23:59 Madrid y su respuesta el 16 a las 00:00:30 (entra).
// Un mensaje de asistente sin pregunta antes (bienvenida) no cuenta.
const A = "aaaaaaaa-0000-0000-0000-000000000000";
const B = "bbbbbbbb-0000-0000-0000-000000000000";
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
await db.exec(`
  insert into public.mensajes_chat (id, conversacion_id, role, content, adjuntos, created_at) values
    ('${id(1)}', '${A}', 'assistant', 'Hola, ¿en qué te ayudo?', null, '2026-12-16 08:00:00+00'),
    ('${id(2)}', '${A}', 'user', '¿Cuánto gasté en Makro en noviembre?', null, '2026-12-16 09:00:00+00'),
    ('${id(3)}', '${A}', 'assistant', 'No hay compras de Makro.', '[{"tipo":"contexto","datos":{"modelo":"m","herramientas":[{"nombre":"ficha_proveedor","argumentos":{"proveedor":"makro"},"resultado":"completada"}]}}]', '2026-12-16 09:00:20+00'),
    ('${id(4)}', '${A}', 'user', 'Makro noviembre 2026 gasto total', null, '2026-12-16 09:01:20+00'),
    ('${id(5)}', '${A}', 'assistant', '1.234,56 € sin IVA.', null, '2026-12-16 09:01:40+00'),
    ('${id(6)}', '${A}', 'user', '¿Y en octubre?', null, '2026-12-16 22:59:00+00'),
    ('${id(7)}', '${A}', 'assistant', '980 €.', null, '2026-12-16 22:59:59+00'),
    ('${id(8)}', '${A}', 'user', '¿Y en septiembre?', null, '2026-12-16 22:59:59.5+00'),
    ('${id(9)}', '${A}', 'assistant', '700 €.', null, '2026-12-16 23:00:00+00'),
    ('${id(10)}', '${B}', 'user', 'última factura de pescado', null, '2026-12-15 22:59:00+00'),
    ('${id(11)}', '${B}', 'assistant', 'La de Garre del 14/12.', null, '2026-12-15 23:00:30+00');
  insert into public.chat_feedback (mensaje_id, valoracion, comentario) values ('${id(3)}', -1, 'sí que hay');
`);
const p = await valor(`select public.chat_ia_revision_pendientes('2026-12-16')`);
igual(p.total, 4, "4 respuestas del 16 (Madrid)");
igual(p.pendientes, 4, "las 4 sin revisar");
igual(p.lote.map((x) => x.mensaje_id), [id(11), id(3), id(5), id(7)], "en orden de hora, sin la bienvenida ni la del 17");
const r3 = p.lote[1];
igual(r3.pregunta, "¿Cuánto gasté en Makro en noviembre?", "con su pregunta");
igual(r3.pregunta_id, id(2), "y el id de la pregunta");
igual(r3.feedback, [{ valoracion: -1, comentario: "sí que hay" }], "con el 👎");
igual(r3.siguiente, { contenido: "Makro noviembre 2026 gasto total", segundos: 60 }, "con la repregunta y los segundos");
igual(r3.adjuntos[0].datos.herramientas[0].nombre, "ficha_proveedor", "con la traza de herramientas");
igual(r3.historial, [{ rol: "assistant", contenido: "Hola, ¿en qué te ayudo?" }], "el hilo anterior a la pregunta");
igual(p.lote[2].historial.map((h) => h.rol), ["assistant", "user", "assistant"], "el hilo de la segunda respuesta");
igual(p.lote[0].feedback, null, "sin valoración, null");
igual((await valor(`select public.chat_ia_revision_pendientes('2026-12-16', 2)`)).lote.length, 2, "el lote respeta el límite");

await db.exec(`insert into public.chat_ia_revisiones (mensaje_id, dia, pregunta, respuesta, veredicto)
               values ('${id(3)}', '2026-12-16', 'q', 'r', 'incorrecta')`);
const p2 = await valor(`select public.chat_ia_revision_pendientes('2026-12-16')`);
igual([p2.total, p2.pendientes, p2.lote.length], [4, 3, 3], "la revisada ya no vuelve");
igual((await valor(`select public.chat_ia_revision_pendientes('2026-12-17')`)).lote.map((x) => x.mensaje_id), [id(9)], "la de medianoche es del 17");

// Disparar.
const antesDeLas7 = await valor(`select extract(hour from now() at time zone 'Europe/Madrid') < 7`);
if (antesDeLas7) igual(await valor(`select public.chat_ia_revision_disparar()`), "no_toca", "antes de las 07:00 no toca");
igual(await valor(`select public.chat_ia_revision_disparar('2026-12-16')`), "sin_vault", "sin Vault no llama");
await db.exec(`insert into public.chat_ia_revision_dias (dia, total, revisadas, terminado_en) values ('2026-12-16', 4, 4, now())`);
igual(await valor(`select public.chat_ia_revision_disparar('2026-12-16')`), "hecho", "un día terminado no se repite");
igual(await valor(`select public.chat_ia_revision_disparar('2026-12-16', true)`), "sin_vault", "forzado sí lo intenta");
await db.exec(`update public.chat_ia_revision_dias set terminado_en = null, ultimo_intento = now() - interval '2 minutes'`);
igual(await valor(`select public.chat_ia_revision_disparar('2026-12-16')`), "en_curso", "no se pisa con una revisión en marcha");

// Permisos.
for (const rol of ["anon", "authenticated"]) {
  await db.exec(`set role ${rol}`);
  await falla(db.query(`select public.chat_ia_revision_pendientes('2026-12-16')`), /permission denied/, `${rol} no lee pendientes`);
  await falla(db.query(`select public.chat_ia_revision_disparar('2026-12-16')`), /permission denied/, `${rol} no dispara`);
  await db.exec(`reset role`);
}
await db.exec(`set role anon`);
await falla(db.query(`select * from public.chat_ia_revisiones`), /permission denied/, "anon no ve revisiones");
await db.exec(`reset role; set role authenticated`);
igual(await valor(`select count(*)::int from public.chat_ia_revisiones`), 1, "quien lee Facturas ve las revisiones");
igual(await valor(`select count(*)::int from public.chat_ia_revision_dias`), 1, "y los días");
await db.exec(`update public.chat_ia_revisiones set decision = 'confirmado'`);
igual(await valor(`select decidido_por::text from public.chat_ia_revisiones`), "00000000-0000-0000-0000-0000000000aa", "el trigger apunta quién decide");
igual(await valor(`select decidido_at is not null from public.chat_ia_revisiones`), true, "y cuándo");
await falla(db.query(`update public.chat_ia_revisiones set veredicto = 'correcta'`), /permission denied/, "no cambia el veredicto");
await falla(db.query(`insert into public.chat_ia_revisiones (mensaje_id, dia, pregunta, respuesta, veredicto) values ('${id(5)}', '2026-12-16', 'q', 'r', 'correcta')`), /permission denied/, "no inserta");
await db.exec(`update public.chat_ia_revisiones set decision = 'pendiente'`);
igual(await valor(`select decidido_por is null and decidido_at is null from public.chat_ia_revisiones`), true, "volver a pendiente borra quién y cuándo");
await db.exec(`reset role; update public.permisos_prueba set leer = false, escribir = false; set role authenticated`);
igual(await valor(`select count(*)::int from public.chat_ia_revisiones`), 0, "sin permiso de Facturas no ve nada");
await db.exec(`update public.chat_ia_revisiones set decision = 'descartado'`);
await db.exec(`reset role`);
igual(await valor(`select decision from public.chat_ia_revisiones`), "pendiente", "sin permiso no cambia la decisión");
await falla(db.query(`insert into public.chat_ia_revisiones (mensaje_id, dia, pregunta, respuesta, veredicto) values ('${id(7)}', '2026-12-16', 'q', 'r', 'buena')`), /check/, "veredicto desconocido");

// Rollback y vuelta a aplicar.
await db.exec(ROLLBACK);
igual(await valor(`select count(*)::int from cron.job where jobname = 'chat-ia-revision-diaria'`), 0, "rollback quita la tarea");
igual(await valor(`select count(*)::int from pg_proc where proname like 'chat_ia_revision%'`), 0, "rollback quita las funciones");
igual(await valor(`select to_regclass('public.chat_ia_revisiones') is null`), true, "rollback quita la tabla");
await db.exec(MIGRACION);
igual(await valor(`select count(*)::int from cron.job where jobname = 'chat-ia-revision-diaria'`), 1, "se vuelve a aplicar");
await db.close();

console.log(`chat_ia_revision_diaria: ${comprobaciones} comprobaciones OK`);
