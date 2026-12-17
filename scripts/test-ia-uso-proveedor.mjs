// ia_uso.proveedor + ia_registrar_uso(p_proveedor) contra PGlite (nunca toca Supabase).
// Migración 20261212100100_ia_uso_proveedor y su vuelta atrás.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const leer = (r) => readFile(r, "utf8");
const BASE = (await leer("supabase/migrations/20260928193000_costes_sistema.sql")).replace(/\r\n/g, "\n");
const MIGRACION = await leer("supabase/migrations/20261212100100_ia_uso_proveedor.sql");
const ROLLBACK = await leer("supabase/rollbacks/20261212100100_ia_uso_proveedor_ROLLBACK.sql");
const PRECIOS_F2 = await leer("supabase/migrations/20261217200000_ia_precios_sonnet_opus.sql");
const PRECIOS_F2_ROLLBACK = await leer("supabase/rollbacks/20261217200000_ia_precios_sonnet_opus_ROLLBACK.sql");

let fallos = 0;
const ok = (c, m) => { if (c) console.log(`  ✓ ${m}`); else { fallos++; console.error(`  ✗ ${m}`); } };

const db = new PGlite();
// Lo mínimo que la migración base espera de Supabase.
await db.exec(`
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$;
`);
// De la migración base, solo lo que toca esta: las dos tablas y la RPC de 12 parámetros.
const trozo = (desde, hasta) => {
  const i = BASE.indexOf(desde);
  const j = BASE.indexOf(hasta, i);
  assert.ok(i >= 0 && j > i, `no encuentro ${desde}`);
  return BASE.slice(i, j + hasta.length);
};
const FIRMA12 = "text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer";
await db.exec(trozo("create table if not exists public.ia_precios (", "\n);"));
await db.exec(trozo("create table if not exists public.ia_uso (", "\n);"));
await db.exec(trozo("create or replace function public.ia_registrar_uso(", "\n$$;"));
await db.exec(`revoke all on function public.ia_registrar_uso(${FIRMA12}) from public, anon, authenticated;
  grant execute on function public.ia_registrar_uso(${FIRMA12}) to service_role;`);

const registrar = (extra = "") => db.query(`select * from public.ia_registrar_uso(
  p_funcion => 'format-novedad', p_modelo => 'claude-haiku-5-5',
  p_prompt_tokens => 1000000, p_completion_tokens => 1000000 ${extra})`);

console.log("Antes de la migración: claude sin tarifa");
let r = await registrar();
ok(r.rows[0].coste_usd === null, "coste NULL (modelo sin tarifa)");

console.log("Migración (dos veces: idempotente)");
await db.exec(MIGRACION);
await db.exec(MIGRACION);
r = await db.query(`select proveedor from public.ia_uso order by id`);
ok(r.rows[0].proveedor === "anthropic", "la fila previa de claude queda como anthropic");

r = await registrar(`, p_proveedor => 'anthropic'`);
ok(Number(r.rows[0].coste_usd) === 0.6, `1M entrada + 1M salida = 0,60 $ (${r.rows[0].coste_usd})`);
r = await db.query(`select proveedor from public.ia_uso where id = ${r.rows[0].id}`);
ok(r.rows[0].proveedor === "anthropic", "proveedor anthropic guardado");

r = await db.query(`select * from public.ia_registrar_uso(p_funcion => 'traducir-contenido', p_modelo => 'gpt-4.1-mini',
  p_prompt_tokens => 10, p_completion_tokens => 5, p_razonamiento_tokens => 0, p_cached_tokens => 0,
  p_cache_write_tokens => 0, p_llamadas => 1, p_operacion => 'chat', p_estado => 'ok', p_disparador => null, p_duracion_ms => 3)`);
r = await db.query(`select proveedor from public.ia_uso where id = ${r.rows[0].id}`);
ok(r.rows[0].proveedor === "openai", "la llamada de 12 argumentos de siempre sigue valiendo (openai)");

r = await db.query(`select count(*)::int n from pg_proc where proname = 'ia_registrar_uso'`);
ok(r.rows[0].n === 1, "una sola firma de ia_registrar_uso");
r = await db.query(`select has_function_privilege('authenticated', 'public.ia_registrar_uso(text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer,text)', 'execute') a,
  has_function_privilege('service_role', 'public.ia_registrar_uso(text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer,text)', 'execute') s`);
ok(r.rows[0].a === false && r.rows[0].s === true, "EXECUTE solo para service_role");

console.log("Fase 2: tarifas de Sonnet 5.5, Opus 5.5 y búsqueda web (dos veces: idempotente)");
await db.exec(PRECIOS_F2);
await db.exec(PRECIOS_F2);
const coste = async (modelo, extra) => {
  const x = await db.query(`select coste_usd from public.ia_registrar_uso(p_funcion => 'chat-facturas', p_modelo => '${modelo}', ${extra}, p_proveedor => 'anthropic')`);
  return Number(x.rows[0].coste_usd);
};
ok(await coste("claude-sonnet-5-5", "p_prompt_tokens => 1000000, p_completion_tokens => 1000000") === 12, "Sonnet 5.5: 1M + 1M = 12 $");
ok(await coste("claude-opus-5-5", "p_prompt_tokens => 1000000, p_completion_tokens => 1000000") === 24, "Opus 5.5: 1M + 1M = 24 $");
ok(await coste("claude-opus-5-5", "p_prompt_tokens => 1000000, p_cached_tokens => 1000000, p_completion_tokens => 0") === 0.2, "Opus 5.5: 1M leídos de caché = 0,20 $");
ok(await coste("claude-sonnet-5-5", "p_prompt_tokens => 1000000, p_cache_write_tokens => 1000000, p_completion_tokens => 0") === 2.5, "Sonnet 5.5: 1M escritos en caché = 2,50 $");
ok(await coste("anthropic-web-search", "p_prompt_tokens => 3000, p_completion_tokens => 0") === 0.03, "3 búsquedas web = 0,03 $");
await db.exec(PRECIOS_F2_ROLLBACK);
r = await db.query(`select count(*)::int n from public.ia_precios where modelo in ('claude-sonnet-5-5','claude-opus-5-5','anthropic-web-search')`);
ok(r.rows[0].n === 0, "la vuelta atrás de la fase 2 quita las tres tarifas");
r = await db.query(`select count(*)::int n from public.ia_precios where modelo = 'claude-haiku-5-5'`);
ok(r.rows[0].n === 1, "y deja la de Haiku");

console.log("Vuelta atrás");
await db.exec(ROLLBACK);
r = await db.query(`select count(*)::int n from information_schema.columns where table_name = 'ia_uso' and column_name = 'proveedor'`);
ok(r.rows[0].n === 0, "sin columna proveedor");
r = await registrar();
ok(r.rows[0].coste_usd === null, "firma de 12 de nuevo y claude sin tarifa");
try { await registrar(`, p_proveedor => 'anthropic'`); assert.fail("debería fallar"); } catch (e) { ok(e.code === "42883", "p_proveedor ya no existe (el cliente repite sin él)"); }

if (fallos) { console.error(`\n${fallos} fallo(s)`); process.exit(1); }
console.log("\nTodo OK");
