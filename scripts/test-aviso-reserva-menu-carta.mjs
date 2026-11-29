// «Reserva nueva» de la campana dice si es de menú o de carta (Pablo, 25/11/2026), contra un Postgres en memoria
// (PGlite). Nunca toca Supabase.
//
//   npm run test:aviso-reserva-menu-carta:db
//
// Aplica las migraciones reales de antes (20261122160000, 20261205100200, 20261212720000 y 20261213050000) y luego
// 20261225100000 dos veces (idempotente). Demuestra: menú cerrado, menú del día y carta (martes a jueves en la comida)
// salen en el texto; sin dato (sábado, o de noche) el texto es el de antes; «Reserva cancelada» no cambia; y el
// rollback devuelve el texto de antes.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const leer = (r) => readFile(r, "utf8");
const AVISOS = await leer("supabase/migrations/20261122160000_avisos_reservas_nuevas_canceladas.sql");
const CANCELADA_POR = await leer("supabase/migrations/20261205100200_reservas_cancelada_por.sql");
const VERDES = await leer("supabase/migrations/20261212720000_avisos_reserva_confirmada_cliente.sql");
const SIN_VERDE = await leer("supabase/migrations/20261213050000_avisos_sin_reserva_confirmada.sql");
const MIGRACION = await leer("supabase/migrations/20261225100000_aviso_reserva_menu_carta.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261225100000_aviso_reserva_menu_carta_ROLLBACK.sql");

let comprobaciones = 0;
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable
    as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
  create function auth.role() returns text language sql stable
    as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role' $$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  create table public.reservas (
    id uuid primary key, nombre text, fecha date default '2026-11-28', hora time default '14:00', numero_comensales int default 4,
    estado varchar default 'pendiente', canal text default 'web',
    menu_cerrado boolean not null default false, menu_del_dia boolean not null default false,
    constraint reservas_estado_check check (estado in ('pendiente','verificada','confirmada','cancelada','completada','no_show')));
  grant select, insert, update on public.reservas to authenticated, service_role;
  create table public.notificaciones_dashboard (id serial primary key, tipo text, titulo text, mensaje text,
    referencia_id uuid, referencia_tipo text, prioridad text, leida boolean not null default false);
`);
for (const m of [AVISOS, CANCELADA_POR, VERDES, SIN_VERDE]) await db.exec(m);

const id = (n) => `e0000000-0000-0000-0000-00000000000${n}`;
const mensaje = async (n, tipo = "reserva_nueva") =>
  (await db.query(`select mensaje from public.notificaciones_dashboard where tipo = $1 and referencia_id = $2`, [tipo, id(n)])).rows.map((r) => r.mensaje);
const nueva = (n, cols = {}) => {
  const k = Object.keys(cols);
  return db.exec(`insert into public.reservas (id, nombre${k.map((c) => ", " + c).join("")}) values ('${id(n)}', 'Ana'${k.map((c) => ", " + cols[c]).join("")})`);
};

// Antes: un martes a mediodía sin menú sale sin etiqueta.
await nueva(1, { fecha: "'2026-12-01'" });
igual(await mensaje(1), ["Ana · 01/12 14:00 · 4 pers. · web"], "antes: sin etiqueta");

await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente

await nueva(2, { fecha: "'2026-12-01'", menu_del_dia: "true" });
igual(await mensaje(2), ["Ana · 01/12 14:00 · 4 pers. · menú del día · web"], "menú del día");
await nueva(3, { fecha: "'2026-12-02'" });
igual(await mensaje(3), ["Ana · 02/12 14:00 · 4 pers. · carta · web"], "miércoles a mediodía sin menú → carta");
await nueva(4, { fecha: "'2026-12-05'", menu_cerrado: "true" });
igual(await mensaje(4), ["Ana · 05/12 14:00 · 4 pers. · menú cerrado · web"], "menú cerrado, cualquier día");
await nueva(5, { fecha: "'2026-12-05'" });
igual(await mensaje(5), ["Ana · 05/12 14:00 · 4 pers. · web"], "sábado sin menú: no dice nada");
await nueva(6, { fecha: "'2026-12-01'", hora: "'21:00'" });
igual(await mensaje(6), ["Ana · 01/12 21:00 · 4 pers. · web"], "martes de noche sin menú: no dice nada");
await nueva(7, { fecha: "'2026-12-01'", hora: "'17:00'" });
igual(await mensaje(7), ["Ana · 01/12 17:00 · 4 pers. · web"], "a las 17:00 ya no es la comida");
await nueva(8, { fecha: "'2026-12-01'", canal: "'telefono'", menu_del_dia: "true" });
igual(await mensaje(8), ["Ana · 01/12 14:00 · 4 pers. · menú del día · teléfono"], "por teléfono también");

// Cancelada: el texto no cambia.
await db.exec(`update public.reservas set estado = 'cancelada' where id = '${id(2)}'`);
igual(await mensaje(2, "reserva_cancelada"), ["Ana · 01/12 14:00 · 4 pers. · web"], "«Reserva cancelada» no lleva menú ni carta");

// Rollback.
await db.exec(ROLLBACK);
await db.exec(ROLLBACK);
await nueva(9, { fecha: "'2026-12-01'", menu_del_dia: "true" });
igual(await mensaje(9), ["Ana · 01/12 14:00 · 4 pers. · web"], "tras el rollback, como antes");

console.log(`✔ «Reserva nueva» con menú/carta: ${comprobaciones} comprobaciones`);
