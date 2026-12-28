// «N documentos con avisos sin revisar» solo con lo que pide revisión (migración 20270108100000),
// contra un Postgres en memoria (PGlite). Nunca toca Supabase.
//
//   node scripts/test-avisos-solo-dudas.mjs
//
// Igual que test-avisos-historicos.mjs: las tres funciones reales son enormes, así que aquí van
// versiones mínimas con el filtro de avisos tal y como queda tras 20261221100000 (que se aplica de
// verdad antes). Cubre: la regla, las tres funciones, aplicar dos veces, sin la función semanal,
// que falla sin tocar nada si falta 20261221100000 y el rollback.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const PREVIA = await readFile("supabase/migrations/20261221100000_avisos_sin_carga_historica.sql", "utf8");
const MIGRACION = await readFile("supabase/migrations/20270108100000_avisos_revision_solo_dudas.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270108100000_avisos_revision_solo_dudas_ROLLBACK.sql", "utf8");

let comprobaciones = 0;
const igual = (v, e, m) => { assert.deepEqual(v, e, m); comprobaciones++; };
const ok = (v, m) => { assert.ok(v, m); comprobaciones++; };

const FILTRO_CREATED = "and fa.created_at < (v_hoy::timestamp - make_interval(days => v_av_d))";
const CON_AVISOS = `jsonb_typeof(fa.alertas_validacion) = 'array'
       and exists (select 1 from jsonb_array_elements(fa.alertas_validacion) a where coalesce(a ->> 'codigo', '') <> 'extraccion_historica')`;
const CANDIDATAS = `
create or replace function public.facturas_alertas_candidatas(p_hoy date default current_date)
returns table(cuantos int) language plpgsql stable set search_path to 'public' as $f$
declare v_hoy date := p_hoy; v_av_d int := 7;
begin
  return query select count(*)::int from facturas fa
   where not coalesce(fa.verificada, false)
       ${FILTRO_CREATED}
       and ${CON_AVISOS};
end $f$;
create or replace function public.facturas_alertas_tras_verificar(p_ids bigint[])
returns int language plpgsql security definer set search_path to 'public', 'pg_temp' as $f$
declare v_hoy date := current_date; v_av_d int := 7; v_n int; v_docs jsonb;
begin
  select count(*) into v_n from facturas fa
   where not coalesce(fa.verificada, false)
     ${FILTRO_CREATED}
     and ${CON_AVISOS};
  select jsonb_agg(z.id) into v_docs from (select fa.id from facturas fa
   where not coalesce(fa.verificada, false)
       ${FILTRO_CREATED}
       and ${CON_AVISOS} order by fa.id limit 20) z;
  return v_n * 1000 + coalesce(jsonb_array_length(v_docs), 0);
end $f$;`;
const SEMANAL = `
create or replace function public.avisos_telegram_datos_semanal(p_hoy date default null)
returns int language plpgsql security definer set search_path = public, pg_temp as $f$
declare v_hoy date := coalesce(p_hoy, current_date); v_n int;
begin
  with doc as (
    select fa.id from public.facturas fa
     where not coalesce(fa.verificada, false)
       and not (fa.tipo = 'albaran' and fa.facturado_en_id is not null)
       and ${CON_AVISOS}
  ) select count(*) into v_n from doc;
  return v_n;
end $f$;`;

async function nuevaBase({ semanal = true, previa = true } = {}) {
  const db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role;");
  await db.exec(`
    create table public.facturas (
      id bigint primary key, tipo text default 'factura', fecha date default current_date, verificada boolean default false,
      created_at timestamp default now() - interval '10 days', import_clave text, facturado_en_id bigint, alertas_validacion jsonb,
      total numeric default 100, proveedor_id bigint);
    create table public.proveedores (id bigint primary key, nombre text, cif_normalizado text);
    insert into public.proveedores values (10, 'Orange', 'A82009812'), (11, 'Pescados', 'B00000000');
    ${CANDIDATAS}
    ${semanal ? SEMANAL : ""}
  `);
  if (previa) await db.exec(PREVIA);
  const a = (...c) => `'${JSON.stringify(c.map((codigo) => ({ codigo })))}'::jsonb`;
  await db.exec(`
    insert into public.facturas (id, tipo, facturado_en_id, alertas_validacion) values
      (1, 'factura', null, ${a("descuadre_cabecera")}),                   -- duda de importe: cuenta
      (2, 'factura', null, ${a("local_supuesto")}),                       -- informativo: NO
      (3, 'factura', null, ${a("cif_corregido", "numero_ausente")}),      -- informativos: NO
      (4, 'factura', null, ${a("local_supuesto", "total_ausente")}),      -- informativo + duda: cuenta
      (5, 'albaran', 1,    ${a("descuadre_linea")}),                      -- albarán ya facturado: NO
      (6, 'albaran', null, ${a("descuadre_linea")}),                      -- albarán sin facturar: cuenta
      (7, 'factura', null, ${a("cif_corregido_ficha", "extraccion_historica")}), -- informativos: NO
      (8, 'factura', null, ${a("pagina_suelta")}),                        -- falta una página: cuenta
      (9, 'factura', null, ${a("fecha_ausente")});                        -- sin fecha: cuenta`);
  await db.exec(`
    insert into public.facturas (id, tipo, total, proveedor_id, alertas_validacion) values
      (10, 'albaran', null, 11,   ${a("total_ausente", "total_no_deducible")}),  -- albarán sin total: NO
      (11, 'factura', 322,  10,   ${a("descuadre_cabecera")}),                   -- suministro con total: NO
      (12, 'factura', null, 10,   ${a("total_ausente")}),                        -- suministro SIN total: cuenta
      (13, 'factura', null, 11,   ${a("total_ausente")}),                        -- factura sin total: cuenta
      (14, 'factura', 50,   11,   ${a("descuadre_cabecera")});                   -- proveedor normal: cuenta`);
  return db;
}
const resumen = async (db) => (await db.query(`select cuantos from public.facturas_alertas_candidatas(current_date)`)).rows[0].cuantos;
const verificar = async (db) => (await db.query(`select public.facturas_alertas_tras_verificar(null) as r`)).rows[0].r;
const semanal = async (db) => (await db.query(`select public.avisos_telegram_datos_semanal() as r`)).rows[0].r;
const definicion = async (db, firma) => (await db.query(`select pg_get_functiondef('${firma}'::regprocedure) as d`)).rows[0].d;
const hayFuncion = async (db, nombre) => (await db.query(`select 1 from pg_proc where proname = '${nombre}'`)).rows.length;

// ─── 1. Antes, después, repetida y rollback ─────────────────────────────────
{
  const db = await nuevaBase();
  igual(await resumen(db), 14, "antes: cuentan los 14");
  igual(await verificar(db), 14014, "antes: tras_verificar");
  igual(await semanal(db), 13, "antes: el semanal ya quitaba el albarán facturado");
  await db.exec(MIGRACION);
  igual(await resumen(db), 8, "después: 1, 4, 6, 8, 9, 12, 13 y 14");
  igual(await verificar(db), 8008, "después: tras_verificar, cuenta y lista");
  igual(await semanal(db), 8, "después: el semanal, lo mismo");
  await db.exec(MIGRACION);
  for (const f of ["public.facturas_alertas_candidatas(date)", "public.avisos_telegram_datos_semanal(date)"]) {
    igual((await definicion(db, f)).split("facturas_aviso_pide_revision").length - 1, 1, `${f}: aplicada dos veces, una sola condición`);
  }
  igual((await definicion(db, "public.facturas_alertas_tras_verificar(bigint[])")).split("facturas_aviso_pide_revision").length - 1, 2, "tras_verificar: cuenta y lista");
  igual(await resumen(db), 8, "sigue igual");
  const r = (await db.query(`select public.facturas_aviso_pide_revision('factura', null, null, 1, null) nulo,
                                    public.facturas_aviso_pide_revision('factura', null, '[]', 1, null) vacio,
                                    public.facturas_aviso_pide_revision('factura', null, '{}', 1, null) objeto,
                                    public.facturas_aviso_pide_revision('factura', null, '[{}]', 1, null) sin_codigo,
                                    public.facturas_aviso_pide_revision('factura', 3, '[{"codigo":"sin_lineas"}]', 1, 11) factura_con_enlace,
                                    public.facturas_aviso_pide_revision('albaran', null, '[{"codigo":"sin_lineas"}]', 0, 10) albaran_suministro`)).rows[0];
  igual(r, { nulo: false, vacio: false, objeto: false, sin_codigo: true, factura_con_enlace: true, albaran_suministro: true }, "regla: casos límite");
  igual((await db.query(`select count(*)::int n from public.proveedores where es_suministro`)).rows[0].n, 1, "marca los suministros por CIF");
  await db.exec(ROLLBACK);
  igual(await resumen(db), 14, "rollback: vuelve a contar todo");
  igual(await semanal(db), 13, "rollback: el semanal también");
  ok((await definicion(db, "public.facturas_alertas_candidatas(date)")).includes("facturas_aviso_accionable"), "rollback: deja la regla de los 90 días");
  igual(await hayFuncion(db, "facturas_aviso_pide_revision"), 0, "rollback: sin la función");
  igual((await db.query(`select count(*)::int n from information_schema.columns where table_name = 'proveedores' and column_name = 'es_suministro'`)).rows[0].n, 0, "rollback: sin la columna");
  await db.exec(ROLLBACK);
  await db.exec(MIGRACION);
  igual(await resumen(db), 8, "otra vez aplicada");
  await db.close();
}

// ─── 2. Sin la función semanal ──────────────────────────────────────────────
{
  const db = await nuevaBase({ semanal: false });
  await db.exec(MIGRACION);
  igual(await resumen(db), 8, "sin semanal: el resumen cambia igual");
  igual(await hayFuncion(db, "avisos_telegram_datos_semanal"), 0, "no inventa la función semanal");
  await db.close();
}

// ─── 3. Sin 20261221100000, falla y no cambia nada ──────────────────────────
{
  const db = await nuevaBase({ previa: false });
  await assert.rejects(db.exec(MIGRACION), /no tiene el texto esperado/, "falla con un mensaje claro");
  comprobaciones++;
  await db.exec("rollback");
  igual(await resumen(db), 14, "no ha tocado nada");
  igual(await hayFuncion(db, "facturas_aviso_pide_revision"), 0, "ni ha dejado la función");
  await db.close();
}

console.log(`test-avisos-solo-dudas: OK (${comprobaciones} comprobaciones)`);
