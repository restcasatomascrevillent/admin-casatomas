// Sin avisos de «albaranes sin factura» (migración 20270107150000), contra un Postgres en memoria
// (PGlite). Nunca toca Supabase.
//
//   npm run test:sin-avisos-albaran:db
//
// facturas_alertas_candidatas real es enorme y necesita medio esquema: aquí se sustituye por una
// función mínima que lleva COPIADO el texto exacto de la regla de albaranes que tiene en la
// migración real (el test comprueba que ese texto sigue en ella), porque la migración la parchea
// sobre su definición. Cubre: antes/después, que los avisos vigentes caducan y los demás tipos no
// se tocan, que aplicarla dos veces no duplica, saltos de línea CRLF, que falla sin tocar nada si
// falta el texto esperado, y el rollback.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const V = "20270107150000";
const MIGRACION = await readFile(`supabase/migrations/${V}_sin_avisos_albaran_sin_factura.sql`, "utf8");
const ROLLBACK = await readFile(`supabase/rollbacks/${V}_sin_avisos_albaran_sin_factura_ROLLBACK.sql`, "utf8");
const REAL = await readFile("supabase/migrations/20261130200000_decidir_hoy_recalculo.sql", "utf8");

let comprobaciones = 0;
const ok = (v, msg) => { assert.ok(v, msg); comprobaciones++; };
const igual = (a, b, msg) => { assert.deepEqual(a, b, msg); comprobaciones++; };

const REGLA = `where fa.tipo = 'albaran' and fa.facturado_en_id is null
       and fa.fecha <= v_hoy - v_alb_d and fa.fecha > v_hoy - 365`;
ok(REAL.includes(REGLA), "la regla copiada sigue tal cual en la última definición completa de facturas_alertas_candidatas");

async function nuevaBase({ nl = "\n", regla = REGLA } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create table public.facturas (id bigint primary key, tipo text, facturado_en_id bigint, fecha date, proveedor_id bigint);
    create table public.notificaciones_dashboard (id bigserial primary key, tipo text, clave text, leida boolean not null default false, caduca_en timestamptz);
    create or replace function public.facturas_alertas_candidatas(p_hoy date default current_date)
    returns table(tipo text, n int) language plpgsql stable set search_path to 'public' as $f$
    declare v_hoy date := p_hoy; v_alb_d int := 35;
    begin
      return query
      select 'facturas_albaran_sin_factura'::text, count(*)::int
        from facturas fa
     ${regla.replaceAll("\n", nl)}
       group by fa.proveedor_id
      union all select 'facturas_proveedor_nuevo'::text, 1;
    end $f$;
    insert into public.facturas values
      (1, 'albaran', null, current_date - 60, 7), (2, 'albaran', null, current_date - 50, 7),
      (3, 'albaran', null, current_date - 40, 8), (4, 'albaran', 9, current_date - 40, 8),
      (5, 'albaran', null, current_date - 5, 8), (9, 'factura', null, current_date - 10, 8);
    insert into public.notificaciones_dashboard (tipo, clave, leida, caduca_en) values
      ('facturas_albaran_sin_factura', 'albaranes:7:2:2', false, now() + interval '30 days'),
      ('facturas_albaran_sin_factura', 'albaranes:8:1:3', true, null),
      ('facturas_albaran_sin_factura', 'albaranes:6:1:0', true, now() - interval '10 days'),
      ('facturas_proveedor_nuevo', 'nuevo:8', false, now() + interval '30 days');`);
  return db;
}
const tipos = async (db) => (await db.query(`select tipo, n from public.facturas_alertas_candidatas(current_date) order by 1, 2`)).rows;
const definicion = async (db) => (await db.query(`select pg_get_functiondef('public.facturas_alertas_candidatas(date)'::regprocedure) as d`)).rows[0].d;
const vigentes = async (db, tipo) => Number((await db.query(`select count(*) n from public.notificaciones_dashboard where tipo = $1 and (caduca_en is null or caduca_en > now())`, [tipo])).rows[0].n);
const veces = (texto, trozo) => texto.split(trozo).length - 1;

// ─── 1. Antes, después, dos veces y rollback ────────────────────────────────
for (const nl of ["\n", "\r\n"]) {
  const db = await nuevaBase({ nl });
  const etiqueta = nl === "\n" ? "LF" : "CRLF";
  igual(await tipos(db), [{ tipo: "facturas_albaran_sin_factura", n: 1 }, { tipo: "facturas_albaran_sin_factura", n: 2 }, { tipo: "facturas_proveedor_nuevo", n: 1 }], `${etiqueta} antes: un aviso por proveedor con albaranes viejos sin factura`);
  igual(await vigentes(db, "facturas_albaran_sin_factura"), 2, `${etiqueta} antes: 2 avisos vigentes`);
  const antes = await definicion(db);

  await db.exec(MIGRACION);
  igual(await tipos(db), [{ tipo: "facturas_proveedor_nuevo", n: 1 }], `${etiqueta} después: ya no propone avisos de albaranes; los demás siguen`);
  igual(await vigentes(db, "facturas_albaran_sin_factura"), 0, `${etiqueta} después: los vigentes han caducado`);
  igual(await vigentes(db, "facturas_proveedor_nuevo"), 1, `${etiqueta} después: los avisos de otros tipos no se tocan`);
  const r = (await db.query(`select count(*) filter (where leida) leidas, count(*) total from public.notificaciones_dashboard where tipo = 'facturas_albaran_sin_factura'`)).rows[0];
  igual([Number(r.leidas), Number(r.total)], [3, 3], `${etiqueta} después: quedan leídos y no se borra ninguno`);
  igual((await db.query(`select leida from public.notificaciones_dashboard where tipo = 'facturas_proveedor_nuevo'`)).rows[0].leida, false, `${etiqueta} después: el de proveedor nuevo sigue sin leer`);
  const p = (await db.query(`select has_function_privilege('service_role', 'public.facturas_alertas_candidatas(date)', 'execute') s,
                                    has_function_privilege('authenticated', 'public.facturas_alertas_candidatas(date)', 'execute') a,
                                    has_function_privilege('anon', 'public.facturas_alertas_candidatas(date)', 'execute') n`)).rows[0];
  igual(p, { s: true, a: false, n: false }, `${etiqueta} permisos: solo service_role`);

  await db.exec(MIGRACION);
  igual(veces(await definicion(db), V), 1, `${etiqueta} aplicada dos veces: un solo parche`);
  igual(await tipos(db), [{ tipo: "facturas_proveedor_nuevo", n: 1 }], `${etiqueta} aplicada dos veces: sigue igual`);

  await db.exec(ROLLBACK);
  igual(await definicion(db), antes, `${etiqueta} rollback: la función queda exactamente como estaba`);
  igual((await tipos(db)).length, 3, `${etiqueta} rollback: vuelve a proponerlos`);
  await db.exec(ROLLBACK); // sin aplicar: no falla
  igual(await definicion(db), antes, `${etiqueta} rollback dos veces: no cambia nada`);
  await db.close();
}

// ─── 2. Si la regla no está como se espera, falla y no toca nada ────────────
{
  const db = await nuevaBase({ regla: `where fa.tipo = 'albaran' and fa.facturado_en_id is null and fa.fecha <= v_hoy - v_alb_d` });
  const antes = await definicion(db);
  await assert.rejects(db.exec(MIGRACION), /no encuentro la regla de albaranes sin factura/, "sin el texto esperado, falla");
  comprobaciones++;
  await db.exec("rollback").catch(() => {});
  igual(await definicion(db), antes, "…y la función no cambia");
  igual(await vigentes(db, "facturas_albaran_sin_factura"), 2, "…ni caduca los avisos");
  await db.close();
}

console.log(`OK · sin avisos de albaranes sin factura: ${comprobaciones} comprobaciones`);
