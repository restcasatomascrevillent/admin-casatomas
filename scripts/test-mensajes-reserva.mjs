// Respuestas de clientes en el panel (20270101100000_mensajes_reserva) contra un Postgres en memoria
// (PGlite). Nunca toca Supabase.
//
//   npm run test:mensajes-reserva:db
//
// Demuestra:
//   · cada reserva (las que ya había y las nuevas) tiene un token_respuesta aleatorio y único, y añadirlo NO
//     dispara los triggers de reservas (auditoría);
//   · la migración se aplica dos veces sin error;
//   · direccion/estado solo admiten combinaciones válidas; resend_email_id no se repite (webhook repetido);
//   · con permiso de Reservas se lee; sin él no se ve nada; anon no lee;
//   · desde el navegador solo se tocan leido y reserva_id, solo de entrantes y con permiso de edición;
//     no se puede insertar, cambiar el texto ni borrar;
//   · mensajes_reserva_asignar: solo con permiso de edición, solo «sin asignar», a una reserva que existe;
//   · Telegram admite el evento 'respuesta'; el rollback lo quita todo y se puede volver a aplicar.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20270101100000_mensajes_reserva.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270101100000_mensajes_reserva_ROLLBACK.sql", "utf8");

let comprobaciones = 0;
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create table public.permisos_prueba (leer boolean not null, escribir boolean not null);
  insert into public.permisos_prueba values (true, true);
  grant select on public.permisos_prueba to authenticated;
  create function public.can_read_section(s text) returns boolean language sql stable as $$ select leer from public.permisos_prueba $$;
  create function public.can_write_section(s text) returns boolean language sql stable as $$ select escribir from public.permisos_prueba $$;
  create table public.reservas (id uuid primary key default gen_random_uuid(), nombre text, estado text default 'confirmada');
  grant select on public.reservas to authenticated;
  create table public.auditoria_prueba (n int);
  create function public.auditar() returns trigger language plpgsql as $$ begin insert into public.auditoria_prueba values (1); return new; end $$;
  create trigger auditar after update on public.reservas for each row execute function public.auditar();
  insert into public.reservas (id, nombre) values ('11111111-1111-4111-8111-111111111111', 'Laura'), ('22222222-2222-4222-8222-222222222222', 'Pepe');
  create table public.avisos_telegram_reservas (id bigint generated always as identity primary key, reserva_id uuid not null,
    evento text not null check (evento in ('nueva', 'aceptada', 'confirmada', 'cancelada')), quien text, estado text);
`);
await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente
const R = "11111111-1111-4111-8111-111111111111";
const R2 = "22222222-2222-4222-8222-222222222222";
const valor = async (sql, p = []) => Object.values((await db.query(sql, p)).rows[0] ?? {})[0];
const permisos = (leer, escribir) => db.exec(`update public.permisos_prueba set leer = ${leer}, escribir = ${escribir}`);

// Token
await db.exec(`insert into public.reservas (nombre) values ('Nueva')`);
igual(await valor(`select count(distinct token_respuesta)::int from public.reservas where token_respuesta ~ '^[0-9a-f]{32}$'`), 3, "las 3 reservas tienen token distinto de 32 hex");
igual(await valor(`select count(*)::int from public.auditoria_prueba`), 0, "añadir el token no dispara los triggers de reservas");
await falla(db.exec(`update public.reservas set token_respuesta = (select token_respuesta from public.reservas where id = '${R}') where id = '${R2}'`), /duplicate|unique/i, "token único");

// service_role (las funciones)
await db.exec(`set role service_role`);
await db.exec(`
  insert into public.mensajes_reserva (reserva_id, direccion, estado, de, asunto, texto, resend_email_id, message_id)
  values ('${R}', 'entrante', 'recibido', 'laura@x.es', 'Re: Tu reserva', 'Perfecto', 'in_1', '<a@x.es>'),
         (null, 'entrante', 'recibido', 'raro@x.es', 'Hola', '¿Hay mesa?', 'in_2', '<b@x.es>'),
         ('${R}', 'saliente', 'enviado', null, 'Re: Tu reserva', 'Gracias', 're_1', null);
`);
await falla(db.exec(`insert into public.mensajes_reserva (direccion, estado, resend_email_id) values ('entrante', 'recibido', 'in_1')`), /duplicate|unique/i, "un webhook repetido no duplica");
await falla(db.exec(`insert into public.mensajes_reserva (direccion, estado) values ('entrante', 'enviado')`), /check/i, "entrante no puede ser 'enviado'");
await falla(db.exec(`insert into public.mensajes_reserva (direccion, estado) values ('saliente', 'recibido')`), /check/i, "saliente no puede ser 'recibido'");
await db.exec(`reset role`);

// Personal con permiso de lectura y edición
await db.exec(`set role authenticated`);
igual(await valor(`select count(*)::int from public.mensajes_reserva`), 3, "con permiso lee todo (también lo sin asignar)");
await db.exec(`update public.mensajes_reserva set leido = true where resend_email_id = 'in_1'`);
igual(await valor(`select leido from public.mensajes_reserva where resend_email_id = 'in_1'`), true, "marca una respuesta como leída");
await db.exec(`update public.mensajes_reserva set leido = true where resend_email_id = 're_1'`);
igual(await valor(`select leido from public.mensajes_reserva where resend_email_id = 're_1'`), false, "un saliente no se toca (RLS)");
await falla(db.exec(`update public.mensajes_reserva set texto = 'otro'`), /permission denied/i, "no cambia el texto");
await falla(db.exec(`insert into public.mensajes_reserva (direccion, estado) values ('entrante', 'recibido')`), /permission denied/i, "no inventa mensajes");
await falla(db.exec(`delete from public.mensajes_reserva`), /permission denied/i, "no borra");
igual(await valor(`select public.mensajes_reserva_asignar((select id from public.mensajes_reserva where resend_email_id = 'in_2'), '${R2}')`), true, "asigna un sin asignar");
igual(await valor(`select public.mensajes_reserva_asignar((select id from public.mensajes_reserva where resend_email_id = 'in_2'), '${R}')`), false, "uno ya asignado no se mueve");
await falla(db.query(`select public.mensajes_reserva_asignar((select id from public.mensajes_reserva where resend_email_id = 'in_1'), gen_random_uuid())`), /no existe/, "reserva inexistente");
await db.exec(`reset role`);
igual(await valor(`select reserva_id::text from public.mensajes_reserva where resend_email_id = 'in_2'`), R2, "quedó en la reserva elegida");

// Solo lectura: lee, no marca ni asigna
await permisos(true, false);
await db.exec(`update public.mensajes_reserva set leido = false, reserva_id = null where resend_email_id = 'in_2'`);
await db.exec(`set role authenticated`);
await db.exec(`update public.mensajes_reserva set leido = true`);
await falla(db.query(`select public.mensajes_reserva_asignar((select id from public.mensajes_reserva where resend_email_id = 'in_2'), '${R2}')`), /sin permiso/, "sin edición no asigna");
await db.exec(`reset role`);
igual(await valor(`select count(*)::int from public.mensajes_reserva where leido and resend_email_id = 'in_2'`), 0, "sin edición no marca");

// Sin permiso: nada
await permisos(false, false);
await db.exec(`set role authenticated`);
igual(await valor(`select count(*)::int from public.mensajes_reserva`), 0, "sin permiso de Reservas no ve nada");
await db.exec(`reset role`);
await db.exec(`set role anon`);
await falla(db.exec(`select * from public.mensajes_reserva`), /permission denied/i, "anon no lee");
await falla(db.query(`select public.mensajes_reserva_asignar(gen_random_uuid(), gen_random_uuid())`), /permission denied/i, "anon no asigna");
await db.exec(`reset role`);

// Telegram y borrado de la reserva
await db.exec(`insert into public.avisos_telegram_reservas (reserva_id, evento, quien) values ('${R}', 'respuesta', 'cliente')`);
igual(await valor(`select count(*)::int from public.avisos_telegram_reservas where evento = 'respuesta'`), 1, "Telegram admite 'respuesta'");
await db.exec(`delete from public.reservas where id = '${R}'`);
igual(await valor(`select count(*)::int from public.mensajes_reserva where reserva_id is null`), 3, "al borrar la reserva sus mensajes quedan sin asignar (no se pierden)");

// Rollback
await db.exec(ROLLBACK);
igual(await valor(`select to_regclass('public.mensajes_reserva')::text`), null, "rollback: sin tabla");
igual(await valor(`select count(*)::int from information_schema.columns where table_name = 'reservas' and column_name = 'token_respuesta'`), 0, "rollback: sin token");
await falla(db.exec(`insert into public.avisos_telegram_reservas (reserva_id, evento) values ('${R2}', 'respuesta')`), /check/i, "rollback: Telegram vuelve a sus 4 eventos");
await db.exec(MIGRACION);
igual(await valor(`select to_regclass('public.mensajes_reserva')::text`), "mensajes_reserva", "se puede volver a aplicar");

await db.close();
console.log(`OK mensajes_reserva: ${comprobaciones} comprobaciones`);
