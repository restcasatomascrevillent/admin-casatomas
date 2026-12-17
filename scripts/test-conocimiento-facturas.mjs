// Base de conocimiento de Facturas contra PGlite (nunca toca Supabase).
//   npm run test:conocimiento:db
// Migración REAL 20270103100000 (dos veces: idempotente), permisos, guardar tarifas y documentos,
// comparar un producto entre tarifas y compras, oportunidades, buscador, edición, borrado y rollback.
// Lo que la migración solo lee (comparar_presupuesto_agente, referencias_precio_lote_agente,
// lineas_producto_base_agente…) se sustituye por versiones mínimas con la misma firma.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20270103100000_conocimiento_facturas.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270103100000_conocimiento_facturas_ROLLBACK.sql", "utf8");
let n = 0;
const ok = (v, m) => { assert.ok(v, m); n++; };
const igual = (a, b, m) => { assert.deepEqual(a, b, m); n++; };

const db = new PGlite({ extensions: { pg_trgm, unaccent } });
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema extensions;
  create extension pg_trgm with schema extensions;
  create extension unaccent with schema public;
  create table public.ajustes (editor boolean, lector boolean);
  insert into public.ajustes values (false, true);
  create function public.can_read_section(text) returns boolean language sql stable security definer as $$ select lector from public.ajustes $$;
  create function public.can_edit_section(text) returns boolean language sql stable security definer as $$ select editor from public.ajustes $$;
  grant execute on function public.can_read_section(text), public.can_edit_section(text) to authenticated, service_role;

  create function public.texto_busqueda_compras(p_texto text) returns text language sql immutable parallel safe set search_path = public as $$
    select btrim(regexp_replace(lower(public.unaccent('public.unaccent'::regdictionary, coalesce(p_texto, ''))), '\\s+', ' ', 'g')) $$;
  create function public.unidad_agente(p text) returns text language sql immutable set search_path = public as $$
    select case when nullif(btrim(coalesce(p, '')), '') is null then null
      when lower(btrim(p)) ~ '^(kg|kgs|kilo|kilos)$' then 'kg'
      when lower(btrim(p)) ~ '^(ud|uds|u|unidad|unidades)$' then 'ud'
      when lower(btrim(p)) ~ '^(caja|cajas|cj)$' then 'caja'
      when lower(btrim(p)) ~ '^(l|lt|litro|litros)$' then 'l'
      else lower(btrim(p)) end $$;
  -- Definición viva (20261008140000).
  create function public.base_linea_agente(p_unidad text, p_cant numeric, p_uni text)
   returns table(unidad_base text, factor numeric, convertida boolean) language sql immutable set search_path = public as $$
    select case when x.u in ('kg', 'l') then x.u when x.u <> 'm' and p_cant > 0 and p_uni in ('kg', 'l', 'ud') then p_uni end,
           case when x.u in ('kg', 'l') then 1::numeric when x.u <> 'm' and p_cant > 0 and p_uni in ('kg', 'l', 'ud') then p_cant end,
           x.u not in ('kg', 'l', 'm') and p_cant > 0 and p_uni in ('kg', 'l', 'ud')
      from (select public.unidad_agente(coalesce(nullif(btrim(p_unidad), ''), 'ud')) as u) x $$;

  create table public.proveedores (id bigserial primary key, nombre text not null, nombre_comercial text);
  create table public.productos_catalogo (id bigserial primary key, nombre text not null);
  create table public.productos_factura (id bigserial primary key, nombre text, producto_id bigint);
  create table public.chat_presupuestos (id uuid primary key default gen_random_uuid(), session_id text not null, proveedor text,
    nombre_archivo text, lineas jsonb not null default '[]', lineas_sin_compra int default 0, creado_en timestamptz default now());
  create table public.referencias (producto_id bigint, unidad text, ultimo_precio numeric, ultimo_fecha date, ultimo_proveedor text,
    media_12m numeric, compras_12m int, consumo_12m numeric, mejor_precio numeric, mejor_proveedor text);
  create table public.llamadas_comparar (presupuesto_id uuid, pct numeric, proveedor text);

  create function public.lineas_producto_base_agente(p_texto text, p_excluir text default null)
   returns table(ids bigint[], metodo text, subproductos text[], palabras text[]) language sql stable as $$
    select array_agg(id), 'texto'::text, null::text[], null::text[] from public.productos_factura
     where public.texto_busqueda_compras(nombre) like '%' || public.texto_busqueda_compras(split_part(p_texto, ' ', 1)) || '%' $$;
  create function public.referencias_precio_lote_agente(p_pids bigint[], p_hoy date default null)
   returns table(producto_id bigint, unidad text, ultimo_precio numeric, ultimo_fecha date, ultimo_proveedor text, ultimo_numero text,
     ultimo_nombre text, media_12m numeric, compras_12m integer, consumo_12m numeric, mejor_precio numeric, mejor_proveedor text, mejor_fecha date)
   language sql stable as $$
    select r.producto_id, r.unidad, r.ultimo_precio, r.ultimo_fecha, r.ultimo_proveedor, 'F-1', 'x', r.media_12m, r.compras_12m,
           r.consumo_12m, r.mejor_precio, r.mejor_proveedor, r.ultimo_fecha
      from public.referencias r where r.producto_id = any(p_pids) $$;
  -- Doble de comparar_presupuesto_agente: precio por litro (con el descuento) frente a un último precio de 6,10 €/l
  -- y 300 l al año. «Interesa» si sale al menos un 2 % más barato.
  create function public.comparar_presupuesto_agente(p_presupuesto_id uuid, p_descuento_pct numeric, p_descuento_importe numeric, p_proveedor text)
   returns jsonb language plpgsql volatile as $$
    declare r jsonb;
    begin
      insert into public.llamadas_comparar values (p_presupuesto_id, p_descuento_pct, p_proveedor);
      select jsonb_build_object('lineas', coalesce(jsonb_agg(jsonb_build_object(
               'producto', x.producto, 'coincide_con', x.cat, 'unidad', 'l', 'oferta', round(x.o, 2),
               'ultimo', jsonb_build_object('precio', 6.10, 'proveedor', 'Makro'),
               'dif_pct', round((x.o - 6.10) / 6.10 * 100, 1), 'ahorro_anual', round((6.10 - x.o) * 300, 2),
               'veredicto', case when x.o <= 6.10 * 0.98 then 'Interesa' else 'No interesa' end)), '[]'),
             'resumen', jsonb_build_object('lineas_que_compras', count(*), 'interesa', count(*) filter (where x.o <= 6.10 * 0.98),
               'ahorro_anual_interesa', coalesce(round(sum((6.10 - x.o) * 300) filter (where x.o <= 6.10 * 0.98), 2), 0)))
        into r
        from (select l->>'producto' as producto, l->>'producto_catalogo' as cat,
                     (l->>'precio')::numeric * (1 - coalesce(p_descuento_pct, 0) / 100) / (l->>'contenido_cantidad')::numeric as o
                from public.chat_presupuestos p cross join jsonb_array_elements(p.lineas) l
               where p.id = p_presupuesto_id and l ? 'producto_id') x;
      return r;
    end $$;

  insert into public.proveedores (nombre, nombre_comercial) values
    ('MAKRO AUTOSERVICIO MAYORISTA S.A.', 'Makro'), ('Distribuciones Aceites Levante SL', null), ('Pescados Rubén', null);
  insert into public.productos_catalogo (nombre) values ('Aceite oliva virgen extra 5 l'), ('Merluza');
  insert into public.productos_factura (nombre, producto_id) values ('ACEITE OLIVA V.EXTRA GARRAFA 5L', 1), ('MERLUZA FRESCA', 2),
    ('ACEITE GIRASOL 10L', 3), ('ACEITE GIRASOL 10L', 3), ('ACEITE OLIVA V.EXTRA GARRAFA 5L', 1);
  insert into public.productos_catalogo (nombre) values ('Aceite girasol 10 l');
  grant usage on schema extensions to service_role, authenticated;
  grant all on all tables in schema public to service_role;
  grant all on all sequences in schema public to service_role;
  insert into public.referencias values (1, 'l', 6.10, '2026-12-01', 'Makro', 6.0, 8, 300, 5.95, 'Makro');
`);
await db.exec(MIGRACION);
await db.exec(MIGRACION);

const como = async (rol, sql, params) => {
  await db.exec(`set role ${rol}`);
  try { return await db.query(sql, params); } finally { await db.exec("reset role"); }
};
const falla = async (rol, sql, codigo, params) => {
  try { await como(rol, sql, params); } catch (e) { return ok(e.code === codigo, `${sql} -> ${e.code} (esperado ${codigo}): ${e.message}`); }
  assert.fail(`debía fallar: ${sql}`);
};
const uno = async (rol, sql, params) => (await como(rol, sql, params)).rows[0];

// ── Permisos ──
await falla("authenticated", `select public.conocimiento_guardar_tarifa_agente('{}'::jsonb)`, "42501");
await falla("authenticated", `select public.conocimiento_comparar_producto_agente('aceite')`, "42501");
await falla("authenticated", `select public.conocimiento_oportunidades_agente()`, "42501");
await falla("authenticated", `select public.conocimiento_buscar_agente('portes')`, "42501");
await falla("anon", `select * from public.conocimiento_fuentes`, "42501");
await falla("authenticated", `insert into public.conocimiento_fuentes (tipo, titulo) values ('nota', 'x')`, "42501");

// ── Proveedor por nombre ──
igual((await uno("service_role", `select public.conocimiento_proveedor_id('makro') v`)).v, 1, "makro → 1");
igual((await uno("service_role", `select public.conocimiento_proveedor_id('Aceites Levante') v`)).v, 2, "contenido → 2");
igual((await uno("service_role", `select public.conocimiento_proveedor_id('Panadería Nadie') v`)).v, null, "sin proveedor");

// ── Guardar dos tarifas (el chat_presupuestos lo crea la Edge Function) ──
const pres = async (prov, lineas) => (await uno("service_role",
  `insert into public.chat_presupuestos (session_id, proveedor, lineas) values ('conocimiento', $1, $2::jsonb) returning id`,
  [prov, JSON.stringify(lineas)])).id;
const lineasLevante = [
  { producto: "Aceite oliva virgen extra garrafa 5 l", unidad: "ud", contenido_cantidad: 5, contenido_unidad: "l", precio: 28.5, producto_id: 1, producto_catalogo: "Aceite oliva virgen extra 5 l", confianza: "alta" },
  { producto: "Aceite girasol alto oleico 10 l", unidad: "ud", contenido_cantidad: 10, contenido_unidad: "l", precio: 19 },
  { producto: "", precio: 3 },
  { producto: "Sin precio", precio: "abc" },
];
const p1 = await pres("Aceites Levante", lineasLevante);
const t1 = (await uno("service_role", `select public.conocimiento_guardar_tarifa_agente($1::jsonb) v`, [JSON.stringify({
  titulo: "Tarifa Levante 2027", proveedor: "Aceites Levante", fecha_documento: "2026-12-15", descuento_pct: 0,
  notas: "Portes gratis a partir de 300 € de pedido. Pedido mínimo 150 €.", presupuesto_id: p1, nombre_archivo: "levante.xlsx", lineas: lineasLevante,
})])).v;
let f1 = await uno("service_role", `select * from public.conocimiento_fuentes where id = $1`, [t1]);
igual([f1.tipo, f1.proveedor_id, f1.lineas_leidas, f1.lineas_casadas], ["tarifa", 2, 2, 1], "tarifa guardada: 2 líneas válidas, 1 casada");

const lineasMakro = [
  { producto: "ACEITE OLIVA V. EXTRA 5L", unidad: "ud", contenido_cantidad: 5, contenido_unidad: "l", precio: 32, producto_id: 1, producto_catalogo: "Aceite oliva virgen extra 5 l", confianza: "alta" },
];
const p2 = await pres("Makro", lineasMakro);
const t2 = (await uno("service_role", `select public.conocimiento_guardar_tarifa_agente($1::jsonb) v`, [JSON.stringify({
  proveedor: "Makro", descuento_pct: 10, presupuesto_id: p2, lineas: lineasMakro,
})])).v;
await falla("service_role", `select public.conocimiento_guardar_tarifa_agente('{"lineas": []}'::jsonb)`, "22023");

// ── Comparar un producto entre tarifas y compras ──
let c = (await uno("service_role", `select public.conocimiento_comparar_producto_agente('aceite oliva', '2026-12-17') v`)).v;
igual(c.tarifas_encontradas, 2, "aceite oliva: las dos tarifas (por producto y por nombre)");
igual(c.tarifas.map((t) => [t.proveedor, t.precio_comparable, t.unidad_comparable]),
  [["Makro", 5.76, "l"], ["Distribuciones Aceites Levante SL", 5.7, "l"]].sort((a, b) => a[1] - b[1]), "€/l con descuento, de más barata a más cara");
ok(c.tarifas[0].mas_barato === true && c.tarifas[1].dif_con_mas_barato_pct === 1.1, "la más barata marcada y la diferencia de la otra");
igual(c.compras[0].ultimo.precio, 6.1, "lo que se paga hoy");
igual(c.compras.length, 1, "solo los productos con historial (el girasol no tiene referencias)");
igual(c.veredicto[0].ahorro_anual, 120, "ahorro al año: (6,10 − 5,70) × 300 l");
c = (await uno("service_role", `select public.conocimiento_comparar_producto_agente('girasol', '2026-12-17') v`)).v;
igual([c.tarifas_encontradas, c.tarifas[0].coincidencia, c.tarifas[0].precio_comparable], [1, "nombre", 1.9], "girasol: casado por nombre (la línea no trae producto)");
c = (await uno("service_role", `select public.conocimiento_comparar_producto_agente('aceite', '2026-12-17') v`)).v;
igual(c.tarifas_encontradas, 3, "«aceite»: los varios productos del catálogo (no solo el primero) y el girasol por nombre");
c = (await uno("service_role", `select public.conocimiento_comparar_producto_agente('chuletón', '2026-12-17') v`)).v;
igual([c.tarifas_encontradas, c.sin_tarifas], [0, 2], "sin tarifas de ese producto: cuántas hay");
c = (await uno("service_role", `select public.conocimiento_comparar_producto_agente('de la', '2026-12-17') v`)).v;
ok(typeof c.error === "string", "sin palabras útiles → error");

// ── Oportunidades (comparación guardada) ──
let o = (await uno("service_role", `select public.conocimiento_oportunidades_agente() v`)).v;
igual(o.tarifas.every((t) => t.sin_comparar), true, "sin comparar todavía");
igual((await uno("service_role", `select public.conocimiento_recomparar_todas() v`)).v, 2, "cron: dos tarifas comparadas");
igual((await uno("service_role", `select pct from public.llamadas_comparar where presupuesto_id = $1 order by pct nulls last limit 1`, [p2])).pct, "10", "con el descuento pactado");
o = (await uno("service_role", `select public.conocimiento_oportunidades_agente() v`)).v;
igual(o.total_oportunidades, 1, "el aceite, una vez");
igual([o.oportunidades[0].proveedor, o.oportunidades[0].ahorro_anual, o.oportunidades[0].en_otras_tarifas],
  ["Distribuciones Aceites Levante SL", 120, 1], "gana la de más ahorro (5,70 €/l frente a 5,76 €/l de Makro con su 10 %)");
o = (await uno("service_role", `select public.conocimiento_oportunidades_agente('levante') v`)).v;
igual([o.tarifas.length, o.oportunidades[0].proveedor], [1, "Distribuciones Aceites Levante SL"], "filtro por proveedor");

// ── Documentos y buscador ──
const d1 = (await uno("service_role", `select public.conocimiento_guardar_documento_agente($1::jsonb) v`, [JSON.stringify({
  titulo: "Condiciones Pescados Rubén", proveedor: "Pescados Rubén",
  fragmentos: ["Reparto martes y viernes antes de las 10:00.", "Devoluciones de género en mal estado en las 24 horas siguientes."],
})])).v;
igual((await uno("service_role", `select proveedor_id, lineas_leidas from public.conocimiento_fuentes where id = $1`, [d1])), { proveedor_id: 3, lineas_leidas: 2 }, "documento con 2 trozos");
let b = (await uno("service_role", `select public.conocimiento_buscar_agente('¿qué día reparte el pescado?') v`)).v;
igual(b.resultados[0].titulo, "Condiciones Pescados Rubén", "encuentra el reparto");
b = (await uno("service_role", `select public.conocimiento_buscar_agente('portes gratis') v`)).v;
igual(b.resultados[0].titulo, "Tarifa Levante 2027", "busca también en las notas de las tarifas");
b = (await uno("service_role", `select public.conocimiento_buscar_agente(null) v`)).v;
igual([b.indice.tarifas, b.indice.documentos], [2, 1], "sin texto: índice");

// ── Lectura desde el panel (RLS) ──
igual((await como("authenticated", `select count(*)::int n from public.conocimiento_fuentes`)).rows[0].n, 3, "con «Ver» se lee");
await db.exec(`update public.ajustes set lector = false`);
igual((await como("authenticated", `select count(*)::int n from public.conocimiento_tarifa_lineas`)).rows[0].n, 0, "sin permiso no se ve nada");
await db.exec(`update public.ajustes set lector = true`);

// ── Edición y borrado («Editar») ──
await falla("authenticated", `select public.conocimiento_actualizar('${t1}', '{"activa": false}')`, "42501");
await falla("authenticated", `select public.conocimiento_borrar('${t1}')`, "42501");
await db.exec(`update public.ajustes set editor = true`);
await falla("authenticated", `select public.conocimiento_actualizar('${t1}', '{"descuento_pct": 120}')`, "22023");
await falla("authenticated", `select public.conocimiento_actualizar('${t1}', '{"titulo": "  "}')`, "22023");
await como("authenticated", `select public.conocimiento_actualizar('${t1}', '{"descuento_pct": 5, "vigente_hasta": "2026-12-01"}')`);
f1 = await uno("service_role", `select descuento_pct, vigente_hasta, comparado_en from public.conocimiento_fuentes where id = $1`, [t1]);
igual(Number(f1.descuento_pct), 5, "descuento cambiado");
igual((await uno("service_role", `select count(*)::int n from public.llamadas_comparar where presupuesto_id = $1 and pct = 5`, [p1])).n, 1, "y se vuelve a comparar");
c = (await uno("service_role", `select public.conocimiento_comparar_producto_agente('aceite oliva', '2026-12-17') v`)).v;
igual(c.tarifas_encontradas, 1, "caducada: ya no cuenta");
await como("authenticated", `select public.conocimiento_actualizar('${t2}', '{"activa": false}')`);
c = (await uno("service_role", `select public.conocimiento_comparar_producto_agente('aceite oliva', '2026-12-17') v`)).v;
igual(c.tarifas_encontradas, 0, "archivada: tampoco");
await como("authenticated", `select public.conocimiento_borrar('${t2}')`);
igual((await uno("service_role", `select count(*)::int n from public.chat_presupuestos where id = $1`, [p2])).n, 0, "borrar quita su presupuesto");
igual((await uno("service_role", `select count(*)::int n from public.conocimiento_tarifa_lineas where fuente_id = $1`, [t2])).n, 0, "y sus líneas");

// ── Rollback ──
await db.exec(ROLLBACK);
igual((await uno("service_role", `select to_regclass('public.conocimiento_fuentes') is null as v`)).v, true, "rollback: sin tablas");
igual((await uno("service_role", `select count(*)::int n from public.chat_presupuestos where session_id = 'conocimiento'`)).n, 0, "rollback: sin presupuestos de conocimiento");
await db.exec(MIGRACION);

console.log(`✔ conocimiento de Facturas: ${n} comprobaciones`);
