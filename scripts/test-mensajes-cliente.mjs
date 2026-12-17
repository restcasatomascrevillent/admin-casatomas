// Correo al cliente desde la reserva (20270101100000_mensajes_cliente_reserva) contra un Postgres en
// memoria (PGlite). Nunca toca Supabase.
//
//   npm run test:mensajes-cliente:db
//
// Demuestra:
//   · la migración se aplica dos veces sin error (idempotente);
//   · direccion/estado solo admiten combinaciones válidas y resend_id no se repite;
//   · con permiso de Reservas se lee; sin él, no se ve nada;
//   · el personal solo puede tocar leido_at, y solo de respuestas (entrante), con permiso de edición;
//   · desde el navegador (authenticated/anon) no se puede insertar ni borrar: solo las funciones (service_role);
//   · al borrar la reserva se borra su conversación; el rollback lo quita todo y se puede volver a aplicar.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20270101100000_mensajes_cliente_reserva.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270101100000_mensajes_cliente_reserva_ROLLBACK.sql", "utf8");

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
  create table public.reservas (id uuid primary key default gen_random_uuid(), nombre text);
  insert into public.reservas (id, nombre) values ('11111111-1111-4111-8111-111111111111', 'Laura');
`);
await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente
const R = "11111111-1111-4111-8111-111111111111";
const valor = async (sql, p = []) => Object.values((await db.query(sql, p)).rows[0] ?? {})[0];
const permisos = (leer, escribir) => db.exec(`update public.permisos_prueba set leer = ${leer}, escribir = ${escribir}`);

// Como service_role (las funciones)
await db.exec(`set role service_role`);
await db.exec(`
  insert into public.mensajes_cliente_reserva (reserva_id, direccion, estado, asunto, texto, resend_id)
  values ('${R}', 'saliente', 'enviado', 'Sobre tu reserva', 'Hola Laura', 're_1'),
         ('${R}', 'entrante', 'recibido', 'Re: Sobre tu reserva', 'Perfecto', 'in_1');
`);
await falla(db.exec(`insert into public.mensajes_cliente_reserva (reserva_id, direccion, estado, resend_id) values ('${R}', 'entrante', 'recibido', 'in_1')`), /duplicate|unique/i, "resend_id único");
await falla(db.exec(`insert into public.mensajes_cliente_reserva (reserva_id, direccion, estado) values ('${R}', 'entrante', 'enviado')`), /check/i, "una respuesta no puede estar 'enviado'");
await falla(db.exec(`insert into public.mensajes_cliente_reserva (reserva_id, direccion, estado) values ('${R}', 'saliente', 'recibido')`), /check/i, "un envío no puede estar 'recibido'");
await falla(db.exec(`insert into public.mensajes_cliente_reserva (reserva_id, direccion, estado) values ('${R}', 'otra', 'enviado')`), /check/i, "dirección desconocida");
await db.exec(`reset role`);

// Personal con permiso de lectura y edición
await db.exec(`set role authenticated`);
igual(await valor(`select count(*)::int from public.mensajes_cliente_reserva`), 2, "con permiso ve la conversación");
await db.exec(`update public.mensajes_cliente_reserva set leido_at = now() where resend_id = 'in_1'`);
igual(await valor(`select (leido_at is not null) from public.mensajes_cliente_reserva where resend_id = 'in_1'`), true, "marca la respuesta como leída");
await db.exec(`update public.mensajes_cliente_reserva set leido_at = now() where resend_id = 're_1'`);
igual(await valor(`select (leido_at is null) from public.mensajes_cliente_reserva where resend_id = 're_1'`), true, "un envío no se marca (RLS solo deja las respuestas)");
await falla(db.exec(`update public.mensajes_cliente_reserva set texto = 'cambiado'`), /permission denied/i, "no puede cambiar el texto");
await falla(db.exec(`insert into public.mensajes_cliente_reserva (reserva_id, direccion, estado) values ('${R}', 'entrante', 'recibido')`), /permission denied/i, "no puede inventarse un mensaje");
await falla(db.exec(`delete from public.mensajes_cliente_reserva`), /permission denied/i, "no puede borrar");
await db.exec(`reset role`);

// Sin permiso de edición: lee, pero no marca
await permisos(true, false);
await db.exec(`update public.mensajes_cliente_reserva set leido_at = null`);
await db.exec(`set role authenticated`);
await db.exec(`update public.mensajes_cliente_reserva set leido_at = now()`);
await db.exec(`reset role`);
igual(await valor(`select count(*)::int from public.mensajes_cliente_reserva where leido_at is not null`), 0, "sin permiso de edición no marca nada");

// Sin permiso de lectura: no ve nada
await permisos(false, false);
await db.exec(`set role authenticated`);
igual(await valor(`select count(*)::int from public.mensajes_cliente_reserva`), 0, "sin permiso de Reservas no ve nada");
await db.exec(`reset role`);
await db.exec(`set role anon`);
await falla(db.exec(`select * from public.mensajes_cliente_reserva`), /permission denied/i, "anon no lee");
await db.exec(`reset role`);

// Borrar la reserva borra su conversación
await db.exec(`delete from public.reservas where id = '${R}'`);
igual(await valor(`select count(*)::int from public.mensajes_cliente_reserva`), 0, "cascada al borrar la reserva");

// Rollback y volver a aplicar
await db.exec(ROLLBACK);
igual(await valor(`select to_regclass('public.mensajes_cliente_reserva')::text`), null, "el rollback quita la tabla");
await db.exec(MIGRACION);
igual(await valor(`select to_regclass('public.mensajes_cliente_reserva')::text`), "mensajes_cliente_reserva", "se puede volver a aplicar");

await db.close();
console.log(`OK mensajes_cliente_reserva: ${comprobaciones} comprobaciones`);
