// «Enlace automático de los vinos de las facturas con la carta» (migración 20261229100000), contra un
// Postgres en memoria (PGlite). Nunca toca Supabase.
//
//   npm run test:vinos-enlace-automatico:db
//
// Parte de la migración real 20261222140000_vinos_precio_compra (con vinos_coste_carta_datos de stub:
// el cruce de Márgenes tiene sus propias pruebas) y de las funciones reales _norm_agente,
// vinos_coste_nombre_base, envase_texto y margenes_guardar_vino.
// Cubre: las palabras de un vino (sin añada, formato ni palabras vacías); la regla «nuevo» (mismas
// palabras, solo sobra la uva, otro formato no, parecido no basta, ambiguo no, exacto gana a «por la
// uva», solo vinos comprados en Casa Tomás, solo vinos de la carta); la regla «añada» (compra más
// reciente del mismo vino, también si el enlace era a mano); los descartes (quitar o cambiar a mano no
// se deshace solo); la simulación; el disparador (líneas de un vino sin enlace apuntan); el cron (enlaza
// y recalcula en la misma vuelta); permisos; idempotencia y rollback.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const leer = (f) => readFile(f, "utf8");
const MIG = await leer("supabase/migrations/20261229100000_vinos_enlace_automatico.sql");
const RB = await leer("supabase/rollbacks/20261229100000_vinos_enlace_automatico_ROLLBACK.sql");
const M_PRECIO = await leer("supabase/migrations/20261222140000_vinos_precio_compra.sql");
const M_COSTE = await leer("supabase/migrations/20261207150000_coste_carta_vinos.sql");
const M_VOL = await leer("supabase/migrations/20261106400000_facturas_volumenes.sql");
const M_CHAT = await leer("supabase/migrations/20261116100000_chatbot_margenes_alertas.sql");
const M_ANALISIS = await leer("supabase/migrations/20261115200000_analisis_margenes_carta.sql");

function funcion(texto, nombre) {
  const i = texto.indexOf(`create or replace function public.${nombre}`);
  assert.ok(i >= 0, `No encuentro ${nombre}`);
  const j = texto.indexOf("\n$$;", i);
  return texto.slice(i, j + 4);
}

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };

const db = new PGlite({ extensions: { pg_trgm } });
const q = (sql, p) => db.query(sql, p);
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create schema extensions;
  create extension pg_trgm with schema extensions;
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create function public.can_write_section(p text) returns boolean language sql stable as $$ select true $$;
  create function public.margenes_exigir_edicion() returns void language plpgsql as $$
  begin
    if coalesce(nullif(current_setting('test.editar', true), ''), 'si') <> 'si' then raise exception 'Sin permiso' using errcode = '42501'; end if;
  end $$;

  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
  create function cron.schedule(n text, s text, c text) returns bigint language sql as
    $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid $$;
  create function cron.unschedule(n text) returns boolean language sql as
    $$ delete from cron.job where jobname = n returning true $$;

  create table public.categorias_producto (id bigint primary key, nombre text);
  create table public.productos_catalogo (id bigint primary key, nombre text not null, categoria_id bigint,
    envase_cantidad numeric, envase_unidad text);
  create table public."Vinos" (id text primary key, nombre text, precio_eur double precision,
    activado boolean default true, restaurante boolean default true);
  create table public.vino_producto (vino_id text primary key references public."Vinos"(id) on delete cascade,
    producto_id bigint not null references public.productos_catalogo(id) on delete cascade,
    origen text not null default 'manual' check (origen in ('estimado', 'manual')),
    nota text, updated_at timestamptz not null default now(), updated_by uuid);
  create table public.margenes_carta_revision (tipo text not null, articulo_id text not null, revisado boolean default false,
    sin_mapear_motivo text, updated_at timestamptz, updated_by uuid, primary key (tipo, articulo_id));
  create table public.facturas (id bigint primary key, fecha date, total numeric, local text, tipo text default 'factura',
    facturado_en_id bigint);
  create table public.productos_factura (id bigserial primary key,
    factura_id bigint references public.facturas(id) on delete cascade, producto_id bigint, nombre text,
    cantidad numeric, unidad text, precio_unitario numeric, total numeric, importe_neto numeric, iva_pct numeric,
    contenido_cantidad numeric, contenido_unidad text);

  create table public._stub_llamadas (n int);
  create function public.vinos_coste_carta_datos(p_hoy date default null, p_meses integer default null, p_margenes jsonb default null)
  returns jsonb language plpgsql as $$
  begin
    insert into public._stub_llamadas values (1);
    return jsonb_build_object('config', jsonb_build_object('iva_pct', 10), 'vinos', '[]'::jsonb);
  end $$;
`);
await db.exec(funcion(M_CHAT, "_norm_agente"));
await db.exec(funcion(M_COSTE, "vinos_coste_nombre_base"));
await db.exec(funcion(M_VOL, "envase_texto"));
await db.exec(funcion(M_ANALISIS, "margenes_guardar_vino"));
await db.exec(M_PRECIO);

// ─── Datos ──────────────────────────────────────────────────────────────────
await db.exec(`
  insert into public.categorias_producto values (1, 'Vino tinto'), (2, 'Vino blanco'), (3, 'Cava y champán'), (9, 'Panadería');
  insert into public."Vinos" (id, nombre, precio_eur, activado, restaurante) values
    ('lagar',     'Lagar de Cervera 2024', 29, true, true),          -- producto con la uva de más
    ('ardanza',   'Viña Ardanza Reserva 2017', 45, true, true),      -- exacto (sin añada ni formato)
    ('ardanza_m', 'Viña Ardanza Reserva Magnum', 95, true, true),    -- magnum: el 75 cl no vale
    ('pago',      'Pago de Carraovejas 2021', 60, true, true),       -- solo hay «El Anejón»: no
    ('muga',      'Muga Crianza', 30, true, true),                   -- el mismo vino dos veces en el catálogo: el último comprado
    ('vinasol',   'Viña Sol', 18, true, true),                       -- dos uvas distintas: ambiguo
    ('oculto',    'Viña Pedrosa Crianza', 30, false, true),          -- desactivado: no
    ('tienda',    'Habla del Silencio', 25, true, false),            -- solo tienda: no
    ('touza',     'Marqués de Riscal Reserva', 32, true, true),      -- solo comprado en Touza: no
    ('pan',       'Pan de Cea', 3, true, true),                      -- producto que no es vino: no
    ('enlazado',  'Ramón Bilbao Crianza', 24, true, true),           -- añada nueva
    ('manual',    'Pazo Señoráns 2023', 35, true, true),             -- añada nueva sobre enlace a mano
    ('viejo',     'Mar de Frades', 30, true, true),                  -- producto más viejo con las mismas palabras: no cambia
    ('terras',    'Terras Gauda', 26, true, true),                   -- por la uva, pero el producto es exacto de otro
    ('terras_alb','Terras Gauda Albariño', 28, true, true),
    ('quitado',   'Martín Códax', 20, true, true);
  insert into public.productos_catalogo (id, nombre, categoria_id, envase_cantidad, envase_unidad) values
    (10, 'Lagar de Cervera Albariño 75 cl', 2, null, null),
    (20, 'VIÑA ARDANZA RESERVA 2017 0,75L', 1, 0.75, 'l'),
    (30, 'Pago de Carraovejas El Anejón 75cl', 1, null, null),
    (40, 'Muga Crianza 75 cl', 1, null, null),
    (41, 'Muga Crianza Selección Especial 75 cl', 1, null, null),
    (42, 'Muga Crianza 2019 75 cl', 1, null, null),
    (43, 'Muga Crianza 2020', 1, null, null),
    (50, 'Viña Pedrosa Crianza 75 cl', 1, null, null),
    (60, 'Habla del Silencio 75 cl', 1, null, null),
    (70, 'Marqués de Riscal Reserva 75 cl', 1, null, null),
    (80, 'Pan de Cea', 9, null, null),
    (90, 'Ramón Bilbao Crianza 2020 75 cl', 1, null, null),
    (91, 'Ramón Bilbao Crianza 2021 75 cl', 1, null, null),
    (95, 'Pazo Señoráns 2022 75 cl', 2, null, null),
    (96, 'PAZO SEÑORANS 2023', 2, null, null),
    (97, 'Mar de Frades 2023 75 cl', 2, null, null),
    (98, 'Mar de Frades 2022 75 cl', 2, null, null),
    (100, 'Terras Gauda Albariño 75 cl', 2, null, null),
    (120, 'Viña Sol Parellada 75 cl', 2, null, null),
    (121, 'Viña Sol Garnacha 75 cl', 1, null, null),
    (110, 'Martín Códax Albariño 75 cl', 2, null, null),
    (111, 'Martín Códax Albariño Magnum', 2, null, null);
  insert into public.facturas (id, fecha, total, local) values
    (1, current_date - 100, 500, null), (2, current_date - 10, 500, null), (3, current_date - 5, 300, 'touza'),
    (4, current_date - 1, 200, null);
  insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, total) values
    (1, 10, 'LAGAR CERVERA ALB', 6, 70), (1, 20, 'ARDANZA RVA', 6, 150), (1, 30, 'CARRAOVEJAS ANEJON', 6, 400),
    (1, 40, 'MUGA CZA', 6, 70), (1, 41, 'MUGA CZA SEL', 6, 100), (2, 42, 'MUGA CZA 19', 6, 75),
    (1, 50, 'PEDROSA', 6, 60), (1, 60, 'HABLA', 6, 60), (3, 70, 'RISCAL RVA', 6, 70), (1, 80, 'PAN', 10, 5),
    (1, 90, 'RAMON BILBAO 20', 6, 50), (2, 91, 'RAMON BILBAO 21', 6, 52), (1, 95, 'SEÑORANS 22', 6, 90), (2, 96, 'SEÑORANS 23', 6, 95),
    (2, 97, 'MAR DE FRADES 23', 6, 80), (1, 98, 'MAR DE FRADES 22', 6, 75),
    (1, 100, 'TERRAS GAUDA', 6, 40), (1, 120, 'VIÑA SOL P', 6, 30), (1, 121, 'VIÑA SOL G', 6, 30), (1, 110, 'MARTIN CODAX', 6, 50);
  insert into public.vino_producto (vino_id, producto_id, origen) values ('enlazado', 90, 'estimado'), ('manual', 95, 'manual'),
    ('viejo', 97, 'manual');
  insert into public.margenes_carta_revision (tipo, articulo_id, sin_mapear_motivo) values ('vino', 'lagar', 'No hay compras de este vino en las facturas');
`);

const enlaces = async () => Object.fromEntries((await q(`select vino_id, producto_id::int p from public.vino_producto order by 1`)).rows.map((r) => [r.vino_id, r.p]));
const cola = async () => (await q(`select count(*)::int n from public.vinos_precio_compra_cola`)).rows[0].n;

// ─── 1. Palabras ────────────────────────────────────────────────────────────
{
  const p = async (t) => (await q(`select public.vinos_enlace_palabras($1) w`, [t])).rows[0].w;
  // La migración aún no está: se aplica (dos veces: reaplicable).
  await db.exec(MIG);
  await db.exec(MIG);
  igual(await p("VIÑA ARDANZA RESERVA 2017 0,75L"), ["ardanza", "reserva", "vina"], "sin añada ni formato 0,75 L");
  igual(await p("Viña Ardanza Reserva 2017"), ["ardanza", "reserva", "vina"], "la carta da las mismas palabras");
  igual(await p("Lagar de Cervera Albariño 75 cl"), ["albarino", "cervera", "lagar"], "sin «de» ni 75 cl");
  igual(await p("Muga Crianza Magnum 150cl caja 6 botellas"), ["crianza", "muga"], "sin magnum, cl, caja ni botellas");
  igual(await p("Pago de Carraovejas El Anejón"), ["anejon", "carraovejas", "pago"], "«el» fuera, «anejón» se queda");
}

// ─── 2. Simulación: no cambia nada y dice lo que haría ──────────────────────
const ESPERADO = {
  lagar: 10, ardanza: 20, muga: 42, enlazado: 91, manual: 96, terras_alb: 100, quitado: 110, viejo: 97,
};
{
  const antes = await enlaces();
  const sim = (await q(`select public.vinos_enlace_automatico(true) r`)).rows[0].r;
  igual(sim.simulado, true, "simulación marcada");
  igual(await enlaces(), antes, "simular no cambia enlaces");
  const porVino = Object.fromEntries(sim.detalle.map((d) => [d.vino_id, d]));
  igual(Object.keys(porVino).sort(), ["ardanza", "enlazado", "lagar", "manual", "muga", "quitado", "terras_alb"], "propone justo estos");
  igual([porVino.lagar.regla, porVino.lagar.producto_id], ["nuevo", 10], "Lagar: sobra solo la uva → nuevo");
  igual([porVino.enlazado.regla, porVino.enlazado.producto_id, porVino.enlazado.anterior], ["anada", 91, "Ramón Bilbao Crianza 2020 75 cl"], "Ramón Bilbao: añada nueva");
  igual([porVino.manual.regla, porVino.manual.producto_id], ["anada", 96], "Pazo Señoráns: añada nueva aunque el enlace fuera a mano");
  igual(porVino.muga.producto_id, 42, "Muga: de los dos productos iguales, el comprado más tarde");
  igual(porVino.terras_alb.producto_id, 100, "Terras Gauda Albariño: exacto");
}

// ─── 3. Aplicar ─────────────────────────────────────────────────────────────
{
  await q(`delete from public.vinos_precio_compra_cola`);
  const r = (await q(`select public.vinos_enlace_automatico() r`)).rows[0].r;
  igual(r.enlaces, 7, "siete enlaces");
  const e = await enlaces();
  for (const [v, p] of Object.entries(ESPERADO)) igual(e[v], p, `${v} → ${p}`);
  for (const v of ["ardanza_m", "pago", "vinasol", "oculto", "tienda", "touza", "pan", "terras"]) igual(e[v], undefined, `${v}: sin enlace`);
  const filas = Object.fromEntries((await q(`select * from public.vino_producto`)).rows.map((x) => [x.vino_id, x]));
  igual(filas.lagar.origen, "estimado", "origen estimado (sin confirmar)");
  ok(/^Enlazado solo al llegar en las facturas \(compra del \d\d\/\d\d\/\d{4}\)\.$/.test(filas.lagar.nota), `nota de nuevo: ${filas.lagar.nota}`);
  ok(filas.manual.nota.includes("Antes: Pazo Señoráns 2022 75 cl"), "nota de añada dice el anterior");
  igual(filas.manual.origen, "estimado", "el cambio de añada queda como estimado");
  igual((await q(`select sin_mapear_motivo from public.margenes_carta_revision where articulo_id = 'lagar'`)).rows[0].sin_mapear_motivo, null, "quita el «sin enlazar porque…»");
  ok(await cola() >= 1, "los enlaces apuntan para recalcular el precio");
  igual((await q(`select public.vinos_enlace_automatico() r`)).rows[0].r.enlaces, 0, "segunda pasada: nada más (idempotente)");
}

// ─── 4. Descartes: lo que se quita o cambia a mano no vuelve solo ───────────
{
  await q(`select public.margenes_guardar_vino('quitado', null)`);
  igual((await enlaces()).quitado, undefined, "quitar a mano");
  igual((await q(`select public.vinos_enlace_automatico() r`)).rows[0].r.enlaces, 0, "no lo vuelve a enlazar");
  await q(`select public.margenes_guardar_vino('enlazado', 90)`);
  igual((await enlaces()).enlazado, 90, "volver a la añada anterior a mano");
  igual((await q(`select public.vinos_enlace_automatico() r`)).rows[0].r.enlaces, 0, "no lo vuelve a cambiar a la nueva");
  await q(`select public.margenes_guardar_vino('quitado', 110)`);
  igual((await q(`select count(*)::int n from public.vino_producto_descartes where vino_id = 'quitado' and producto_id = 110`)).rows[0].n, 0, "elegir a mano la pareja borra su descarte");
  igual((await q(`select origen from public.vino_producto where vino_id = 'quitado'`)).rows[0].origen, "manual", "y queda a mano");
  await db.exec(`begin; select set_config('test.editar', 'no', true);`);
  await assert.rejects(q(`select public.margenes_guardar_vino('quitado', null)`), /Sin permiso/, "sin permiso no se guarda");
  comprobaciones++;
  await db.exec("rollback");
}

// ─── 5. Disparador y cron: llega una factura con un vino nuevo ──────────────
{
  await db.exec(`
    insert into public."Vinos" (id, nombre, precio_eur) values ('nuevo', 'Ossian 2020', 70);
    insert into public.productos_catalogo (id, nombre, categoria_id) values (200, 'Ossian 2021 75 cl', 2), (201, 'Pan rústico', 9);
  `);
  await q(`delete from public.vinos_precio_compra_cola`);
  await q(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, total) values (4, 201, 'PAN', 2, 3)`);
  igual(await cola(), 0, "línea de pan: no apunta");
  await q(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, total) values (4, null, 'OSSIAN 21', 6, 300)`);
  igual(await cola(), 0, "línea sin producto aún: no apunta");
  await q(`update public.productos_factura set producto_id = 200 where nombre = 'OSSIAN 21'`);
  igual(await cola(), 1, "se le asigna un producto de vino sin enlace: apunta");
  await q(`update public.productos_factura set total = 310 where nombre = 'PAN'`);
  igual(await cola(), 1, "cambiar el pan: no apunta");
  await q(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, total) values (4, 200, 'OSSIAN 21', 1, 50)`);
  igual(await cola(), 2, "alta de línea de un vino sin enlace: apunta");
  await q(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, total) values (4, 10, 'LAGAR', 1, 12)`);
  igual(await cola(), 3, "línea de un vino enlazado: sigue apuntando");

  igual((await q(`select public.vinos_precio_compra_refrescar_pendiente() r`)).rows[0].r.motivo, "esperando", "espera a que acabe la carga");
  await q(`delete from public._stub_llamadas`);
  const r = (await q(`select public.vinos_precio_compra_refrescar_pendiente('0 seconds') r`)).rows[0].r;
  igual([r.hecho, r.enlaces], [true, 1], "enlaza Ossian y recalcula");
  igual((await enlaces()).nuevo, 200, "Ossian enlazado con su producto");
  igual((await q(`select count(*)::int n from public._stub_llamadas`)).rows[0].n, 1, "recalcula los precios una vez");
  igual(await cola(), 0, "la cola queda vacía (sin otra vuelta por los enlaces)");

  // Si el enlace falla, los precios se recalculan igual.
  await db.exec(`alter function public.vinos_enlace_automatico_propuestas() rename to _propuestas_ok;
    create function public.vinos_enlace_automatico_propuestas() returns table (regla text, vino_id text, vino text, producto_id bigint,
      producto text, anterior_id bigint, anterior text, ultima_compra date) language plpgsql as $$ begin raise exception 'roto'; end $$;`);
  await q(`insert into public.vinos_precio_compra_cola default values`);
  const r2 = (await q(`select public.vinos_precio_compra_refrescar_pendiente('0 seconds') r`)).rows[0].r;
  igual([r2.hecho, r2.enlaces.error], [true, "roto"], "si enlazar falla, recalcula igual y lo dice");
  await db.exec(`drop function public.vinos_enlace_automatico_propuestas(); alter function public._propuestas_ok() rename to vinos_enlace_automatico_propuestas;`);

  const job = (await q(`select command from cron.job where jobname = 'vinos-precio-compra-diario'`)).rows[0].command;
  ok(/vinos_enlace_automatico\(\); select public\.vinos_precio_compra_refrescar\(\)/.test(job), "cron diario: enlaza y recalcula");
  igual((await q(`select count(*)::int n from cron.job where jobname like 'vinos-precio-compra%'`)).rows[0].n, 2, "sin crons duplicados");
}

// ─── 6. Permisos ────────────────────────────────────────────────────────────
for (const rol of ["authenticated", "anon"]) {
  for (const sql of [`select public.vinos_enlace_automatico(true)`, `select * from public.vinos_enlace_automatico_propuestas()`, `select * from public.vino_producto_descartes`]) {
    await db.exec(`begin; set local role ${rol};`);
    await assert.rejects(q(sql), /permission denied/, `${rol}: ${sql}`);
    comprobaciones++;
    await db.exec("rollback");
  }
}

// ─── 7. Rollback y reaplicar ────────────────────────────────────────────────
{
  const antes = await enlaces();
  await db.exec(RB);
  igual(await enlaces(), antes, "rollback: los enlaces se quedan");
  igual((await q(`select to_regprocedure('public.vinos_enlace_automatico(boolean)') is null n`)).rows[0].n, true, "rollback: sin la función");
  igual((await q(`select count(*)::int n from public.vino_producto_descartes`)).rows[0].n, 1, "rollback: los descartes se guardan");
  const job = (await q(`select command from cron.job where jobname = 'vinos-precio-compra-diario'`)).rows[0].command;
  ok(!/enlace/.test(job), "rollback: el cron diario vuelve a solo recalcular");
  await q(`delete from public.vinos_precio_compra_cola`);
  await q(`update public.productos_factura set producto_id = 201 where producto_id = 200`);
  await q(`update public.productos_factura set producto_id = 200 where nombre = 'OSSIAN 21'`);
  igual(await cola(), 2, "rollback: Ossian ya está enlazado, así que sus líneas apuntan como antes");
  await q(`insert into public.productos_catalogo (id, nombre, categoria_id) values (300, 'Vino suelto sin enlace', 1)`);
  await q(`delete from public.vinos_precio_compra_cola`);
  await q(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, total) values (4, 300, 'X', 1, 5)`);
  igual(await cola(), 0, "rollback: un vino sin enlace ya no apunta");
  await q(`select public.margenes_guardar_vino('lagar', null)`);
  igual((await q(`select count(*)::int n from public.vino_producto_descartes where vino_id = 'lagar'`)).rows[0].n, 0, "rollback: margenes_guardar_vino ya no apunta descartes");
  await db.exec(MIG);
  igual((await q(`select public.vinos_enlace_automatico(true) r`)).rows[0].r.detalle.map((d) => d.vino_id), ["lagar"], "reaplicar: propone Lagar (quitado sin descarte durante el rollback) y no Ramón Bilbao (descarte guardado)");
}

console.log(`OK · enlace automático de vinos: ${comprobaciones} comprobaciones`);
await db.close();
