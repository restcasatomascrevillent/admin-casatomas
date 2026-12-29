// Subidas de precio exactas y siempre visibles (migración 20270107110000), contra un Postgres en
// memoria (PGlite). Nunca toca Supabase. Tres partes: la unidad por el historial («ud» → «kg»), la
// subida que no se salta compras leídas con otra unidad y la campana sin mínimo para las subidas.
//
//   node scripts/test-avisos-subidas-exactas.mjs
//
// facturas_alertas_candidatas real es enorme y necesita medio esquema: aquí se sustituye por una
// función mínima que lleva COPIADO el texto exacto de la regla de subida de las migraciones reales
// (el test comprueba que ese texto sigue en ellas), porque la migración la parchea sobre su
// definición. Cubre: el caso de la navaja (28/12/2026), que una subida de verdad sigue avisando,
// que un formato distinto (caja frente a unidad) no la tapa, con y sin la regla de rebote de
// 20261226100000, saltos de línea CRLF, aplicarla dos veces, que falla sin tocar nada si falta el
// texto esperado, y el rollback.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20270107110000_avisos_subidas_exactas.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270107110000_avisos_subidas_exactas_ROLLBACK.sql", "utf8");
const ALERTAS = await readFile("supabase/migrations/20261130200000_decidir_hoy_recalculo.sql", "utf8");
const GENERAR = await readFile("supabase/migrations/20261213030000_alertas_recalculo_acotado.sql", "utf8");
const REBOTE = await readFile("supabase/migrations/20261226100100_avisos_facturas_solo_reales.sql", "utf8");

let comprobaciones = 0;
const igual = (v, e, m) => { assert.deepEqual(v, e, m); comprobaciones++; };
const ok = (v, m) => { assert.ok(v, m); comprobaciones++; };

// El texto real al que se engancha la migración.
const TOPE = "       and u.precio <= r.ref * 2\n  ),";
ok(ALERTAS.includes(TOPE), "candidatas real: tope ×2 al final de la regla de subida");
ok(ALERTAS.includes("round((u.precio / r.ref - 1) * 100, 1) as var"), "candidatas real: alias u y r en la subida");
ok(ALERTAS.includes("p.fecha as fecha_ref"), "candidatas real: r.fecha_ref");
ok(REBOTE.includes("and cx.precio >= u.precio * 0.98)"), "rebote real: final de su condición");

// La regla de rebote tal como queda en la base tras 20261226100000.
const LINEAS_REBOTE = [
  "       -- 20261226100000: rebote. Si en los 90 días anteriores ya se pagó este precio o más, no es una subida nueva.",
  "       and not exists (select 1 from compras cx",
  "                        where cx.proveedor_id = u.proveedor_id and cx.nom_n = u.nom_n and cx.med = u.med and cx.loc = u.loc",
  "                          and cx.factura_id <> u.factura_id and cx.fecha <= u.fecha and cx.fecha >= u.fecha - v_ref_d",
  "                          and cx.precio >= u.precio * 0.98)",
];
for (const l of LINEAS_REBOTE.slice(1)) ok(REBOTE.includes(l.trim()), `rebote real: «${l.trim().slice(0, 40)}…»`);

// El mínimo de la campana, tal como está en facturas_generar_alertas.
const MINIMO = `   where a.tipo in ('facturas_precio_sube', 'facturas_precio_baja')
     and coalesce((a.datos ->> 'impacto_mes')::numeric, 0) < v_min
     and not (a.datos ? 'campana');`;
ok(GENERAR.includes(MINIMO), "generar_alertas real: mínimo de la campana para subidas y bajadas");
const cuerpoGenerar = (minimo = MINIMO) => `
create or replace function public.facturas_generar_alertas(p_hoy date default current_date)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $f$
declare v_min numeric := 10; v_res jsonb;
begin
  create temp table _alertas_hoy on commit drop as select * from public.alertas_prueba;
  update _alertas_hoy a
     set datos = a.datos || jsonb_build_object('campana', false)
${minimo}
  update _alertas_hoy a set datos = a.datos || jsonb_build_object('campana', true) where not (a.datos ? 'campana');
  select jsonb_object_agg(a.clave, a.datos -> 'campana') into v_res from _alertas_hoy a;
  drop table _alertas_hoy;
  return v_res;
end $f$;`;

const cuerpo = ({ rebote = true, crlf = false, tope = true } = {}) => {
  const nl = crlf ? "\r\n" : "\n";
  return `
create or replace function public.facturas_alertas_candidatas(p_hoy date default current_date)
returns table(nom text, med_o text, var_o numeric) language plpgsql stable set search_path to 'public' as $f$
declare v_hoy date := p_hoy; v_sub_pct numeric := 10; v_ref_d int := 90;
begin
  return query
  with ultima as (
    select c.* from (select c.*, row_number() over (partition by proveedor_id, nom_n, med, loc order by fecha desc, factura_id desc) as rn from compras c) c
     where c.rn = 1
  ),
  previa as (
    select x.* from (select c.*, row_number() over (partition by proveedor_id, nom_n, med, loc order by fecha desc, factura_id desc) as rn from compras c) x
     where x.rn = 2
  ),
  ref_sube as (
    select u.proveedor_id, u.nom_n, u.med, u.loc, p.precio as ref, p.fecha as fecha_ref
      from ultima u join previa p on p.proveedor_id = u.proveedor_id and p.nom_n = u.nom_n and p.med = u.med and p.loc = u.loc
     where p.fecha >= u.fecha - v_ref_d
  ),
  sube as (
    select u.*, r.ref, round((u.precio / r.ref - 1) * 100, 1) as var
      from ultima u
      join ref_sube r on r.proveedor_id = u.proveedor_id and r.nom_n = u.nom_n and r.med = u.med and r.loc = u.loc
     where r.ref > 0
       and u.precio > r.ref * (1 + v_sub_pct / 100)${nl}${tope ? "       and u.precio <= r.ref * 2" : "       and u.precio <= r.ref * 3"}${rebote ? nl + LINEAS_REBOTE.join(nl) : ""}${nl}  ),
  fin as (select s.nom_n, s.med, s.var from sube s)
  select f.nom_n, f.med, f.var from fin f order by 1, 2;
end $f$;`;
};

async function nuevaBase(opciones) {
  const db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role;");
  await db.exec(`
    create table public.facturas (id bigint primary key, proveedor_id bigint, fecha date);
    create table public.productos_factura (
      id bigint generated always as identity primary key, factura_id bigint not null references public.facturas(id),
      producto_id bigint, nombre text, cantidad numeric, unidad text default 'ud', precio_unitario numeric, total numeric);
    create table public.productos_factura_unidades_respaldo (
      respaldo_id bigint generated always as identity primary key, producto_id bigint not null, factura_id bigint not null,
      unidad_antes text, unidad_despues text not null, migracion text not null default '20261005160000',
      copiado_at timestamptz not null default now(), revertida_at timestamptz);
    create table public.alertas_prueba (clave text, tipo text, datos jsonb);
    insert into public.alertas_prueba values
      ('sube_pequena', 'facturas_precio_sube', '{"impacto_mes": 0.4}'),
      ('sube_grande',  'facturas_precio_sube', '{"impacto_mes": 40}'),
      ('sube_agrupada','facturas_precio_sube', '{"impacto_mes": 0.4, "campana": false, "agrupada": true}'),
      ('baja_pequena', 'facturas_precio_baja', '{"impacto_mes": 0.4}'),
      ('baja_grande',  'facturas_precio_baja', '{"impacto_mes": 40}');
    ${cuerpoGenerar(opciones?.minimo)}
    -- Navaja de Enchenta (prov 218, producto 104): casi siempre al kilo; noviembre se leyó como «ud».
    insert into public.facturas values (2353, 218, '2026-09-25'), (2295, 218, '2026-09-11'), (2263, 218, '2026-09-04'),
      (5194, 218, '2026-11-13'), (5420, 218, '2026-11-30'), (5514, 218, '2026-12-18'), (7000, 7, '2026-12-01'), (7001, 7, '2026-12-02');
    insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, unidad, precio_unitario, total) values
      (2263, 104, 'NAVAJA', 3, 'kg', 22, 66), (2263, 104, 'NAVAJA', 2, 'kg', 23, 46), (2295, 104, 'NAVAJA', 2, 'kg', 22, 44),
      (2295, 104, 'NAVAJA', 1, 'kg', 21, 21), (2353, 104, 'NAVAJA', 1, 'kg', 20, 20), (2353, 104, 'NAVAJA', 2, 'kg', 20, 40),
      (2263, 104, 'NAVAJA', 1, 'kg', 24, 24), (2295, 104, 'NAVAJA', 1, 'kg', 25, 25), (2353, 104, 'NAVAJA', 1, 'kg', 20.5, 20.5),
      (5194, 104, 'NAVAJA', 2, 'ud', 21, 42), (5194, 104, 'NAVAJA', 2, 'ud', 26.5, 53),
      (5194, 104, 'NAVAJA', 1, 'ud', 0, 0),                      -- regalo: sin precio no se toca
      (5194, 104, 'NAVAJA CAJA', 1, 'ud', 240, 240),             -- otro formato (10 veces el kilo): no se toca
      (5194, null, 'SIN PRODUCTO', 2, 'ud', 21, 42),             -- sin producto: no se toca
      -- Limón (prov 7, producto 9): unas veces kilo y otras unidad, sin mayoría clara: no se toca.
      (7000, 9, 'LIMON', 5, 'kg', 1.5, 7.5), (7000, 9, 'LIMON', 5, 'kg', 1.5, 7.5), (7000, 9, 'LIMON', 5, 'kg', 1.6, 8),
      (7001, 9, 'LIMON', 5, 'ud', 1.5, 7.5), (7001, 9, 'LIMON', 5, 'ud', 1.5, 7.5);
    create table public.compras (proveedor_id int, nom_n text, med text, loc text default 'casa_tomas',
                                 factura_id int, fecha date, precio numeric);
    ${cuerpo(opciones)}
    insert into public.compras (proveedor_id, nom_n, med, factura_id, fecha, precio) values
      -- Navaja (Enchenta): noviembre leído como «ud»; la del 18/12 no ha subido frente al 30/11.
      (218, 'navaja', 'kg', 2353, date '2026-09-25', 20.125),
      (218, 'navaja', 'ud', 5194, date '2026-11-13', 23.75),
      (218, 'navaja', 'ud', 5258, date '2026-11-20', 26.50),
      (218, 'navaja', 'ud', 5420, date '2026-11-30', 28.60),
      (218, 'navaja', 'kg', 5514, date '2026-12-18', 28.1667),
      -- Rape: subida de verdad, todo en kg.
      (218, 'rape', 'kg', 1, date '2026-12-01', 17.00),
      (218, 'rape', 'kg', 2, date '2026-12-18', 19.00),
      -- Gamba: entre medias se leyó como «ud» a 100 €, pero ahora está a 140: sigue siendo subida.
      (9, 'gamba', 'kg', 3, date '2026-11-01', 120.00),
      (9, 'gamba', 'ud', 4, date '2026-11-20', 100.00),
      (9, 'gamba', 'kg', 5, date '2026-12-14', 140.00),
      -- Limón: el kilo sube; la caja (otro formato, 10 veces más cara) no lo tapa.
      (7, 'limon', 'kg',   6, date '2026-11-01', 1.50),
      (7, 'limon', 'caja', 7, date '2026-11-20', 20.00),
      (7, 'limon', 'kg',   8, date '2026-12-14', 2.00),
      -- Pulpo: la compra en otra unidad es ANTERIOR a la referencia: no cuenta.
      (5, 'pulpo', 'ud', 9,  date '2026-10-01', 30.00),
      (5, 'pulpo', 'kg', 10, date '2026-11-01', 20.00),
      (5, 'pulpo', 'kg', 11, date '2026-12-14', 28.00);`);
  return db;
}
const subidas = async (db) => (await db.query(`select nom, med_o, var_o::float8 as v from public.facturas_alertas_candidatas(date '2026-12-28')`)).rows.map((r) => `${r.nom}/${r.med_o} ${r.v}`);
const definicion = async (db) => (await db.query(`select pg_get_functiondef('public.facturas_alertas_candidatas(date)'::regprocedure) as d`)).rows[0].d;

const ANTES = ["gamba/kg 16.7", "limon/kg 33.3", "navaja/kg 40", "pulpo/kg 40", "rape/kg 11.8"];
const DESPUES = ["gamba/kg 16.7", "limon/kg 33.3", "pulpo/kg 40", "rape/kg 11.8"];

// ─── 1. Con la regla de rebote (20261226100000 aplicada) ────────────────────
for (const crlf of [false, true]) {
  const db = await nuevaBase({ crlf });
  igual(await subidas(db), ANTES, `antes${crlf ? " (CRLF)" : ""}: la navaja avisa «+40 %» frente a septiembre`);
  await db.exec(MIGRACION);
  igual(await subidas(db), DESPUES, `después${crlf ? " (CRLF)" : ""}: la navaja en kg ya no avisa; lo demás, igual`);
  const d = await definicion(db);
  ok(d.includes("20261226100000: rebote"), "conserva la regla de rebote");
  await db.exec(MIGRACION);
  igual((await definicion(db)).split("20270107110000").length - 1, 1, "aplicada dos veces: una sola regla");
  igual(await subidas(db), DESPUES, "sigue igual");
  await db.exec(ROLLBACK);
  igual(await subidas(db), ANTES, "rollback: vuelve a avisar");
  ok(!(await definicion(db)).includes("20270107110000"), "rollback: sin la regla");
  ok((await definicion(db)).includes("20261226100000: rebote"), "rollback: no toca la regla de rebote");
  await db.exec(ROLLBACK); // repetible
  await db.exec(MIGRACION); // y se puede volver a aplicar
  igual(await subidas(db), DESPUES, "otra vez aplicada");
  await db.close();
}

// ─── 2. Sin la regla de rebote (base sin 20261226100000) ────────────────────
{
  const db = await nuevaBase({ rebote: false });
  igual(await subidas(db), ANTES, "sin rebote, antes");
  await db.exec(MIGRACION);
  igual(await subidas(db), DESPUES, "sin rebote, después");
  await db.exec(ROLLBACK);
  igual(await subidas(db), ANTES, "sin rebote, rollback");
  await db.close();
}

// ─── 3. Si falta el texto esperado, falla y no cambia nada ──────────────────
{
  const db = await nuevaBase({ tope: false });
  const antes = await definicion(db);
  await assert.rejects(db.exec(MIGRACION), /no encuentro la regla de subida/);
  comprobaciones++;
  await db.exec("rollback").catch(() => {});
  igual(await definicion(db), antes, "definición intacta");
  await db.close();
}

// ─── 4. La unidad por el historial ─────────────────────────────────────────
{
  const db = await nuevaBase();
  const unidades = async () => (await db.query(`select nombre, unidad, precio_unitario::float8 p from public.productos_factura where unidad = 'ud' order by id`)).rows.map((r) => `${r.nombre} ${r.p}`);
  const respaldo = async () => (await db.query(`select count(*)::int n from public.productos_factura_unidades_respaldo where migracion = '20270107110000' and revertida_at is null`)).rows[0].n;
  const sumas = async () => (await db.query(`select count(*)::int n, sum(cantidad)::float8 c, sum(precio_unitario)::float8 p, sum(total)::float8 t from public.productos_factura`)).rows[0];
  const antes = await sumas();
  igual(await unidades(), ["NAVAJA 21", "NAVAJA 26.5", "NAVAJA 0", "NAVAJA CAJA 240", "SIN PRODUCTO 21", "LIMON 1.5", "LIMON 1.5"], "antes: la navaja de noviembre está en «ud»");
  await db.exec(MIGRACION);
  igual(await unidades(), ["NAVAJA 0", "NAVAJA CAJA 240", "SIN PRODUCTO 21", "LIMON 1.5", "LIMON 1.5"], "después: solo las dos navajas con precio de kilo pasan a «kg»");
  igual(await respaldo(), 2, "las dos quedan copiadas");
  igual(await sumas(), antes, "no cambia ni cantidades ni precios ni importes");
  await db.exec(MIGRACION);
  igual(await respaldo(), 2, "aplicada dos veces: no copia de más");
  // Lo que entra después: la lectura dice «ud» y se guarda «kg».
  const nueva = async (sql) => (await db.query(sql + " returning unidad")).rows[0].unidad;
  igual(await nueva(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, unidad, precio_unitario, total) values (5420, 104, 'NAVAJA', 2, 'ud', 27.5, 55)`), "kg", "línea nueva al precio del kilo: «kg»");
  igual(await nueva(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, precio_unitario, total) values (5420, 104, 'NAVAJA', 2, 30, 60)`), "kg", "sin unidad (por defecto «ud»): «kg»");
  igual(await nueva(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, unidad, precio_unitario, total) values (5420, 104, 'NAVAJA BANDEJA', 1, 'ud', 3.5, 3.5)`), "ud", "precio que no es de kilo: se queda en «ud»");
  igual(await nueva(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, unidad, precio_unitario, total) values (5420, 104, 'NAVAJA', 1, 'caja', 27, 27)`), "caja", "otra unidad: no se toca");
  igual(await nueva(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, unidad, precio_unitario, total) values (7001, 9, 'LIMON', 5, 'ud', 1.5, 7.5)`), "ud", "sin mayoría clara de kilos: no se toca");
  igual(await respaldo(), 4, "las dos nuevas también quedan copiadas");
  // El producto se asigna después de entrar.
  await db.exec(`insert into public.productos_factura (factura_id, producto_id, nombre, cantidad, unidad, precio_unitario, total) values (5514, null, 'NAVAJAS', 1, 'ud', 29, 29)`);
  igual(await nueva(`update public.productos_factura set producto_id = 104 where nombre = 'NAVAJAS'`), "kg", "al asignarle el producto: «kg»");
  // Una corrección a mano de la unidad se respeta.
  igual(await nueva(`update public.productos_factura set unidad = 'ud' where nombre = 'NAVAJAS'`), "ud", "corregida a mano a «ud»: se queda");
  igual(await nueva(`update public.productos_factura set cantidad = 1 where nombre = 'NAVAJAS'`), "ud", "y otro cambio de la línea no la vuelve a tocar");
  // Rollback: todo como estaba.
  await db.exec(ROLLBACK);
  igual((await db.query(`select count(*)::int n from public.productos_factura where producto_id = 104 and unidad = 'ud' and precio_unitario between 20 and 31`)).rows[0].n, 5, "rollback: vuelven a «ud» las 4 que se cambiaron y sigue la corregida a mano");
  igual(await respaldo(), 0, "rollback: copias marcadas como revertidas");
  igual((await db.query(`select count(*)::int n from pg_trigger where tgname = 'trg_productos_factura_unidad_historial'`)).rows[0].n, 0, "rollback: sin disparador");
  await db.exec(ROLLBACK);
  await db.close();
}

// ─── 5. La campana: las subidas, siempre ───────────────────────────────────
{
  const db = await nuevaBase();
  const campana = async () => (await db.query(`select public.facturas_generar_alertas() r`)).rows[0].r;
  igual(await campana(), { sube_pequena: false, sube_grande: true, sube_agrupada: false, baja_pequena: false, baja_grande: true }, "antes: una subida de céntimos no suena");
  await db.exec(MIGRACION);
  igual(await campana(), { sube_pequena: true, sube_grande: true, sube_agrupada: false, baja_pequena: false, baja_grande: true }, "después: suena; la agrupada y las bajadas pequeñas, como antes");
  await db.exec(ROLLBACK);
  igual(await campana(), { sube_pequena: false, sube_grande: true, sube_agrupada: false, baja_pequena: false, baja_grande: true }, "rollback: como antes");
  await db.close();
}
{
  const db = await nuevaBase({ minimo: "   where a.tipo = 'facturas_precio_sube' and not (a.datos ? 'campana');" });
  const unidadesAntes = (await db.query(`select count(*)::int n from public.productos_factura where unidad = 'ud'`)).rows[0].n;
  await assert.rejects(db.exec(MIGRACION), /no encuentro el mínimo de la campana/);
  comprobaciones++;
  await db.exec("rollback").catch(() => {});
  igual((await db.query(`select count(*)::int n from public.productos_factura where unidad = 'ud'`)).rows[0].n, unidadesAntes, "si falla un parche, tampoco se tocan las unidades");
  ok(!(await definicion(db)).includes("20270107110000"), "ni la regla de subida");
  await db.close();
}

console.log(`OK · ${comprobaciones} comprobaciones`);
