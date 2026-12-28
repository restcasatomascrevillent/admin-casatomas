// Lectura nocturna de facturas (20270107100000_facturas_lectura_nocturna) contra un Postgres en memoria (PGlite).
// Nunca toca Supabase.
//
//   npm run test:lectura-nocturna:db
//
// Demuestra:
//   · lo subido queda «programado» y nadie lo lee hasta que arranca la tanda (03:00 de Madrid, o forzada);
//   · la tanda va de UNO EN UNO: el siguiente entra cuando el anterior deja de estar en marcha;
//   · un fallo de la tanda vuelve a la cola hasta 3 veces (con espera) y al cuarto pasa a «revisando» y se llama a
//     Claude; si Claude dice que tiene arreglo se intenta una vez más (releyendo entero si lo pide) y, si vuelve a
//     fallar o no tiene arreglo, queda «fallido» con el diagnóstico;
//   · si Claude no contesta dos veces, queda «fallido»; sin ficheros no se reintenta;
//   · un documento leído al momento (sin tanda) falla como siempre;
//   · ya no se crean tickets automáticos; Tareas programadas enseña la tarea y la última tanda;
//   · es idempotente, respeta los permisos y el rollback lo deja como estaba.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const PREVIA = await readFile("supabase/migrations/20261213010000_guardado_facturas_rapido.sql", "utf8");
const TAREAS = await readFile("supabase/migrations/20270105100000_tareas_programadas_estado.sql", "utf8");
const MIGRACION = await readFile("supabase/migrations/20270107100000_facturas_lectura_nocturna.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270107100000_facturas_lectura_nocturna_ROLLBACK.sql", "utf8");

let comprobaciones = 0;
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };
const falla = async (p, re, msg) => { await assert.rejects(p, re, msg); comprobaciones++; };

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  create table public.super_prueba (es boolean); insert into public.super_prueba values (true);
  create function auth.uid() returns uuid language sql stable as $$ select '00000000-0000-0000-0000-0000000000aa'::uuid $$;
  create function public.is_super_admin(u uuid) returns boolean language sql stable security definer as
    $$ select es from public.super_prueba limit 1 $$;
  create schema storage;
  create table storage.objects (bucket_id text, name text);
  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
  create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, return_message text,
    start_time timestamptz, end_time timestamptz);
  create function cron.schedule(p_nombre text, p_cuando text, p_orden text) returns bigint language sql as
    $$ insert into cron.job (jobname, schedule, command) values (p_nombre, p_cuando, p_orden) returning jobid $$;
  create function cron.unschedule(p_id bigint) returns boolean language sql as
    $$ delete from cron.job where jobid = p_id returning true $$;
  create function cron.alter_job(p_id bigint, schedule text default null) returns void language sql as $$ select 1 $$;
  create schema vault;
  create table vault.decrypted_secrets (name text, decrypted_secret text);
  insert into vault.decrypted_secrets values ('ocr_trabajos_secret', 'secreto');
  create schema net;
  create table public.llamadas (que text, id text);
  create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language plpgsql as
    $$ begin insert into public.llamadas values (body ->> 'modo', body ->> 'trabajo_id'); return 1; end $$;
  create function public.url_funcion_edge(f text) returns text language sql as $$ select 'https://x/functions/v1/' || f $$;
  create function public.actualizar_updated_at() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

  create table public.ocr_trabajos (
    id uuid primary key, creado_por uuid, nombre_original text default 'doc.pdf', origen text default 'pdf', num_paginas int default 1,
    estado text not null default 'pendiente'
      constraint ocr_trabajos_estado check (estado in ('pendiente','pagina1','paginas','consolidando','completado','duplicado','fallido','cancelado')),
    error text, terminado_at timestamptz, lease_hasta timestamptz, limite_at timestamptz default now() + interval '15 minutes',
    created_at timestamptz default now(), updated_at timestamptz default now(), consolidar_despachado_at timestamptz,
    intentos_consolidacion int not null default 0, resultado jsonb, original_path text, factura_id bigint,
    contexto_p1 jsonb, ronda_relectura smallint not null default 0);
  create trigger trigger_ocr_trabajos_updated before update on public.ocr_trabajos
    for each row execute function public.actualizar_updated_at();
  create table public.ocr_trabajo_paginas (
    id serial primary key, trabajo_id uuid not null references public.ocr_trabajos(id), numero int not null,
    estado text not null default 'pendiente', intentos int default 0, error text, lease_hasta timestamptz, despachada_at timestamptz,
    no_antes_de timestamptz, storage_path text);
  create table public.facturas (id bigserial primary key, proveedor_id bigint, fecha date, total numeric, alertas_validacion jsonb);
  create table public.peticiones (
    id serial primary key, titulo text, estado text not null default 'nueva', origen text, clave_origen text unique,
    descripcion text not null default '');
  create table public.productos_factura (id serial primary key, factura_id bigint not null, nombre text);
  create function public.ocr_despachar(p uuid) returns integer language plpgsql as
    $$ begin insert into public.llamadas values ('despachar', p::text); return 1; end $$;
  create function public.ocr_despachar_cola() returns integer language sql as $$ select 0 $$;
  create function public.ocr_fallo_pagina(p int, e text) returns void language sql as $$ select 1 $$;
  -- Los disparadores de tickets que había (20261212420000): la migración los quita.
  create function public.ocr_trabajos_ticket_fallo() returns trigger language plpgsql as $$
    begin
      if new.estado = 'fallido' and old.estado is distinct from 'fallido' then
        insert into public.peticiones (titulo, origen, clave_origen) values ('Lectura fallida', 'ocr', 'ocr:' || new.id) on conflict do nothing;
      end if;
      return null;
    end $$;
  create trigger trg_ocr_trabajos_ticket_fallo after update of estado on public.ocr_trabajos
    for each row execute function public.ocr_trabajos_ticket_fallo();
  create function public.facturas_ticket_revision() returns trigger language plpgsql as $$
    begin insert into public.peticiones (titulo, origen, clave_origen) values ('Revisar factura', 'documento', 'doc:' || new.id); return null; end $$;
  create trigger trg_facturas_ticket_revision after insert or update of proveedor_id, fecha, total, alertas_validacion on public.facturas
    for each row execute function public.facturas_ticket_revision();
`);
await db.exec(PREVIA);
await db.exec(TAREAS);
const REANUDAR_ANTES = (await db.query(`select pg_get_functiondef('public.reanudar_trabajos_ocr()'::regprocedure) d`)).rows[0].d;
await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente

const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const valor = async (sql, p = []) => Object.values((await db.query(sql, p)).rows[0])[0];
const fila = async (n) =>
  (await db.query(
    `select estado, fallos_nocturnos as fallos, nocturna_dia is not null as tanda, error, revision_ia, releer_todo from public.ocr_trabajos where id = $1`,
    [id(n)],
  )).rows[0];
const estado = async (n) => (await fila(n)).estado;
const llamadas = async () => (await db.query(`select que, id from public.llamadas order by ctid`)).rows.map((r) => `${r.que}:${Number(r.id.slice(-4))}`);
const limpiar = () => db.exec(`delete from public.llamadas`);
const reiniciar = () =>
  db.exec(`delete from public.llamadas; delete from public.ocr_trabajo_paginas; delete from public.ocr_trabajos; delete from storage.objects; delete from public.peticiones;`);
/** Sube un documento: trabajo + una página por pieza + sus ficheros. `minutos`: hace cuánto se subió. */
const subir = async (n, { estado: e = "programado", piezas = 1, minutos = 0, ficheros = true } = {}) => {
  await db.query(`insert into public.ocr_trabajos (id, estado, created_at) values ($1, $2, now() - make_interval(mins => $3))`, [id(n), e, minutos]);
  for (let i = 1; i <= piezas; i += 1) {
    await db.query(`insert into public.ocr_trabajo_paginas (trabajo_id, numero, storage_path) values ($1, $2, $3)`, [id(n), i, `p/${n}/${i}`]);
    if (ficheros) await db.query(`insert into storage.objects values ('facturas-originales', $1)`, [`p/${n}/${i}`]);
  }
};
const acabar = (n, e, error = null) =>
  db.query(`update public.ocr_trabajos set estado = $2, error = $3, terminado_at = now() where id = $1`, [id(n), e, error]);
/** Hace que la espera del reintento ya haya pasado. */
const pasarEspera = () => db.exec(`update public.ocr_trabajos set no_antes_de = now() - interval '1 second' where no_antes_de is not null`);
const avanzar = () => db.query(`select public.ocr_nocturna_avanzar()`);

// 1. Estructura ──────────────────────────────────────────────────────────────
igual(await valor(`select public.ocr_lectura_modo()`), "nocturna", "por defecto, lectura nocturna");
igual(await valor(`select count(*)::int from cron.job where jobname = 'facturas-lectura-nocturna'`), 1, "una sola tarea en pg_cron tras aplicar dos veces");
igual(await valor(`select schedule from cron.job where jobname = 'facturas-lectura-nocturna'`), "0 1,2 * * *", "01:00 y 02:00 UTC = 03:00 de Madrid");
igual(await valor(`select count(*)::int from pg_trigger where tgname in ('trg_ocr_trabajos_ticket_fallo', 'trg_facturas_ticket_revision')`), 0, "sin disparadores de tickets automáticos");
igual(
  (await valor(`select pg_get_functiondef('public.reanudar_trabajos_ocr()'::regprocedure)`)).split("ocr_nocturna_avanzar").length - 1,
  1, "reanudar_trabajos_ocr empuja la cola de la noche (una sola vez)");

// 2. Lo subido espera ────────────────────────────────────────────────────────
await subir(1, { minutos: 30 });
await subir(2, { minutos: 20, piezas: 2 });
await subir(3, { minutos: 10 });
await avanzar();
await db.query(`select public.reanudar_trabajos_ocr()`).catch(() => null);
const horaMadrid = Number(await valor(`select extract(hour from (now() at time zone 'Europe/Madrid'))::int`));
if (horaMadrid < 3 || horaMadrid > 5) {
  igual([await estado(1), await estado(2), await estado(3)], ["programado", "programado", "programado"], "sin tanda, nada se lee");
  igual(await llamadas(), [], "y no se llama a nadie");
  igual(await valor(`select public.ocr_nocturna_iniciar()`), "fuera de hora", "fuera de 03:00–05:59 la tarea no hace nada");
}

// 3. La tanda, de uno en uno ─────────────────────────────────────────────────
await reiniciar();
await subir(1, { minutos: 30 });
await subir(2, { minutos: 20, piezas: 2 });
await subir(3, { minutos: 10 });
igual(await valor(`select public.ocr_nocturna_iniciar(true)`), "3 documentos", "la tanda coge los 3");
igual([await estado(1), await estado(2), await estado(3)], ["pagina1", "programado", "programado"], "solo entra el primero");
igual(await llamadas(), ["despachar:1"], "se despacha el primero");
await avanzar();
igual(await estado(2), "programado", "con uno en marcha, el segundo espera");
await limpiar();
await acabar(1, "completado");
igual([await estado(1), await estado(2), await estado(3)], ["completado", "pagina1", "programado"], "al terminar el primero entra el segundo, sin esperar al cron");
igual(await llamadas(), ["despachar:2"], "se despacha el segundo");

// 4. Tres reintentos ─────────────────────────────────────────────────────────
await limpiar();
await db.query(`update public.ocr_trabajo_paginas set estado = 'completada' where trabajo_id = $1 and numero = 1`, [id(2)]);
await db.query(`update public.ocr_trabajo_paginas set estado = 'fallida', intentos = 3 where trabajo_id = $1 and numero = 2`, [id(2)]);
await acabar(2, "fallido", "canceling statement due to statement timeout");
let f = await fila(2);
igual([f.estado, f.fallos, f.error], ["programado", 1, "canceling statement due to statement timeout"], "el primer fallo vuelve a la cola");
igual(await valor(`select no_antes_de > now() from public.ocr_trabajos where id = $1`, [id(2)]), true, "con espera antes de reintentar");
igual(await estado(3), "pagina1", "mientras espera, entra el tercero");
igual(await valor(`select count(*)::int from public.peticiones`), 0, "sin tickets");
await acabar(3, "duplicado");
igual(await estado(2), "programado", "el reintento respeta su espera");
await pasarEspera();
await avanzar();
igual(await estado(2), "paginas", "reintento 1: la página 1 ya estaba leída y no se repite");
igual(
  (await db.query(`select numero, estado, intentos from public.ocr_trabajo_paginas where trabajo_id = $1 order by numero`, [id(2)])).rows,
  [{ numero: 1, estado: "completada", intentos: 0 }, { numero: 2, estado: "pendiente", intentos: 0 }],
  "solo vuelve a la cola la página que falló");
// Límite de 15 minutos: lo cierra reanudar_trabajos_ocr y también cuenta como fallo de la tanda.
await db.query(`update public.ocr_trabajos set limite_at = now() - interval '1 minute' where id = $1`, [id(2)]);
await db.query(`select public.reanudar_trabajos_ocr()`);
f = await fila(2);
igual([f.estado, f.fallos, f.error], ["programado", 2, "tiempo agotado (15 min) sin terminar"], "el límite de 15 minutos también se reintenta");
await pasarEspera(); await avanzar();
await acabar(2, "fallido", "otro fallo");
igual([(await fila(2)).estado, (await fila(2)).fallos], ["programado", 3], "tercer fallo: queda el tercer reintento");

// 5. Claude ──────────────────────────────────────────────────────────────────
await pasarEspera(); await avanzar();
await limpiar();
await acabar(2, "fallido", "fallo final");
f = await fila(2);
igual([f.estado, f.fallos, f.error], ["revisando", 4, "fallo final"], "fallados los 3 reintentos, lo revisa Claude");
igual(await llamadas(), ["revisar:2"], "se llama a la función que pregunta a Claude");
await avanzar();
igual(await llamadas(), ["revisar:2"], "no se repite la llamada antes de 4 minutos");
igual(
  await valor(`select public.ocr_nocturna_aplicar_revision($1, $2)`, [id(2), { solucionable: true, accion: "releer", causa: "lectura", explicacion: "La página 2 salió cortada." }]),
  "programado", "Claude dice que tiene arreglo: vuelve a la cola");
f = await fila(2);
igual([f.estado, f.revision_ia.accion, typeof f.revision_ia.revisado_en], ["pagina1", "releer", "string"], "y entra ya, releyéndose entero");
igual(
  (await db.query(`select estado from public.ocr_trabajo_paginas where trabajo_id = $1 order by numero`, [id(2)])).rows.map((r) => r.estado),
  ["pendiente", "pendiente"], "releer: todas las páginas vuelven a la cola");
igual((await fila(2)).releer_todo, false, "la orden de releer se gasta");
await acabar(2, "fallido", "sigue sin salir");
f = await fila(2);
igual([f.estado, f.fallos, f.error], ["fallido", 5, "sigue sin salir"], "si falla tras Claude, fallo definitivo");
igual(await valor(`select public.ocr_nocturna_aplicar_revision($1, '{}')`, [id(2)]), null, "un diagnóstico tardío no cambia nada");
igual(await valor(`select count(*)::int from public.peticiones`), 0, "ni siquiera el fallo definitivo crea ticket");

// Sin arreglo.
await reiniciar();
await subir(4);
await db.query(`select public.ocr_nocturna_iniciar(true)`);
for (let i = 0; i < 4; i += 1) { await acabar(4, "fallido", "PDF dañado"); await pasarEspera(); await avanzar(); }
igual(await estado(4), "revisando", "cuatro fallos: revisando");
igual(
  await valor(`select public.ocr_nocturna_aplicar_revision($1, $2)`, [id(4), { solucionable: false, accion: "ninguna", causa: "fichero", explicacion: "El PDF está dañado." }]),
  "fallido", "Claude dice que no tiene arreglo");
f = await fila(4);
igual([f.estado, f.error, f.revision_ia.explicacion], ["fallido", "PDF dañado", "El PDF está dañado."], "queda fallido con el motivo y la explicación");

// Claude no contesta.
await reiniciar();
await subir(5);
await db.query(`select public.ocr_nocturna_iniciar(true)`);
for (let i = 0; i < 4; i += 1) { await acabar(5, "fallido", "x"); await pasarEspera(); await avanzar(); }
await db.exec(`update public.ocr_trabajos set revision_pedida_at = now() - interval '5 minutes'`);
await limpiar(); await avanzar();
igual(await llamadas(), ["revisar:5"], "sin respuesta en 4 minutos: segunda llamada");
await db.exec(`update public.ocr_trabajos set revision_pedida_at = now() - interval '5 minutes'`);
await avanzar();
f = await fila(5);
igual([f.estado, f.revision_ia.causa], ["fallido", "sin_revision"], "sin respuesta dos veces: fallido");

// 6. Casos límite ────────────────────────────────────────────────────────────
await reiniciar();
await subir(6, { ficheros: false, minutos: 5 });
await subir(7);
await db.query(`select public.ocr_nocturna_iniciar(true)`);
igual([await estado(6), await estado(7)], ["fallido", "pagina1"], "sin ficheros no se intenta y pasa al siguiente");
await db.exec(`delete from storage.objects`);
await acabar(7, "fallido", "se borraron");
igual([(await fila(7)).estado, (await fila(7)).fallos], ["fallido", 1], "si los ficheros desaparecen, no se reintenta");
// Leído al momento (sin tanda): falla como siempre.
await reiniciar();
await subir(8, { estado: "pagina1" });
await acabar(8, "fallido", "fallo de día");
f = await fila(8);
igual([f.estado, f.fallos, f.tanda], ["fallido", 0, false], "un documento sin tanda falla como antes");
// Interruptor.
await db.exec(`update public.facturas_lectura_config set nocturna = false`);
igual(await valor(`select public.ocr_lectura_modo()`), "inmediata", "con el interruptor apagado se lee al momento");
await db.exec(`update public.facturas_lectura_config set nocturna = true`);
// Con otro documento en marcha (leído al momento), la tanda espera.
await reiniciar();
await subir(9, { estado: "consolidando" });
await subir(10);
await db.query(`select public.ocr_nocturna_iniciar(true)`);
igual(await estado(10), "programado", "con un documento guardándose, la tanda espera");
await acabar(9, "completado");
igual(await estado(10), "pagina1", "y entra en cuanto termina");
// reanudar_trabajos_ocr empuja la cola.
await reiniciar();
await subir(11);
await db.exec(`update public.ocr_trabajos set nocturna_dia = current_date`);
await db.query(`select public.reanudar_trabajos_ocr()`);
igual(await estado(11), "pagina1", "el cron de cada minuto da paso a la tanda");
// Los tickets de documentos ya no se crean.
await db.exec(`insert into public.facturas (total) values (10)`);
igual(await valor(`select count(*)::int from public.peticiones`), 0, "un documento nuevo no crea ticket");

// 7. Tareas programadas ──────────────────────────────────────────────────────
await reiniciar();
await subir(20); await subir(21); await subir(22);
await db.query(`select public.ocr_nocturna_iniciar(true)`);
await acabar(20, "completado");
await acabar(21, "fallido", "uno");
await subir(23);
let r = await valor(`select public.tareas_programadas_estado()`);
igual(r.tareas["facturas-lectura-nocturna"].existe, true, "la tarea sale en Tareas programadas");
igual(Object.keys(r.tareas).length, 4, "junto a las otras tres");
igual(
  [r.lectura_facturas.nocturna, r.lectura_facturas.esperando, r.lectura_facturas.tanda.total, r.lectura_facturas.tanda.leidas,
    r.lectura_facturas.tanda.fallidas, r.lectura_facturas.tanda.en_cola, r.lectura_facturas.tanda.reintentos],
  [true, 1, 3, 1, 0, 2, 1], "resumen de la tanda: 1 leída, 2 en cola (una reintentando) y 1 esperando a la noche");
igual(await valor(`select public.ocr_nocturna_leer_ahora()`), { ok: true, documentos: 1 }, "el super admin lanza la tanda a mano");
igual(await valor(`select nocturna_dia is not null from public.ocr_trabajos where id = $1`, [id(23)]), true, "y el documento que esperaba entra en ella");

// 8. Permisos ────────────────────────────────────────────────────────────────
await db.exec(`update public.super_prueba set es = false`);
await falla(db.query(`select public.ocr_nocturna_leer_ahora()`), /Solo el super admin/, "solo el super admin lanza la tanda");
await db.exec(`update public.super_prueba set es = true`);
const puede = (rol, fn) => valor(`select has_function_privilege($1, $2, 'execute')`, [rol, fn]);
for (const fn of ["public.ocr_nocturna_avanzar()", "public.ocr_nocturna_iniciar(boolean)", "public.ocr_nocturna_aplicar_revision(uuid, jsonb)", "public.ocr_lectura_modo()"]) {
  igual([await puede("anon", fn), await puede("authenticated", fn), await puede("service_role", fn)], [false, false, true], `${fn}: solo el servidor`);
}
igual([await puede("anon", "public.ocr_nocturna_leer_ahora()"), await puede("authenticated", "public.ocr_nocturna_leer_ahora()")], [false, true], "leer ahora: el panel (y dentro, super admin)");
igual(await valor(`select has_table_privilege('authenticated', 'public.facturas_lectura_config', 'select')`), false, "el interruptor no se toca desde la API");

// 9. Rollback ────────────────────────────────────────────────────────────────
await reiniciar();
await subir(30);
await subir(31, { estado: "revisando" });
await db.exec(ROLLBACK);
igual([await valor(`select estado from public.ocr_trabajos where id = $1`, [id(30)]), await valor(`select estado from public.ocr_trabajos where id = $1`, [id(31)])],
  ["pendiente", "fallido"], "rollback: lo que esperaba se lee ya y lo que se revisaba queda fallido");
igual(await valor(`select pg_get_functiondef('public.reanudar_trabajos_ocr()'::regprocedure)`), REANUDAR_ANTES, "reanudar_trabajos_ocr queda como estaba");
igual(await valor(`select count(*)::int from pg_trigger where tgname in ('trg_ocr_trabajos_ticket_fallo', 'trg_facturas_ticket_revision')`), 2, "vuelven los tickets automáticos");
igual(await valor(`select count(*)::int from information_schema.columns where table_name = 'ocr_trabajos' and column_name in ('nocturna_dia', 'revision_ia')`), 0, "sin columnas nuevas");
igual(await valor(`select count(*)::int from cron.job where jobname = 'facturas-lectura-nocturna'`), 0, "sin tarea en pg_cron");
await falla(db.query(`insert into public.ocr_trabajos (id, estado) values ($1, 'programado')`, [id(99)]), /ocr_trabajos_estado/, "el estado «programado» deja de existir");
await db.exec(TAREAS);
await db.exec(MIGRACION);
igual(await valor(`select public.ocr_lectura_modo()`), "nocturna", "se puede volver a aplicar");
await db.close();

console.log(`facturas_lectura_nocturna: ${comprobaciones} comprobaciones OK`);
