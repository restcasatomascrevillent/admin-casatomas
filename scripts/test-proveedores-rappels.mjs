// Rappels por proveedor contra PGlite (nunca toca Supabase).
//   npm run test:proveedores-rappels:db
// Migración REAL 20261230100000 (dos veces: idempotente), permisos, validación
// de tramos, estado (acumulado, tramo, proyección), RPC del chat y rollback.
// Lo que la migración solo lee (proveedores, facturas, volumen_lineas…) se
// sustituye por tablas mínimas con las mismas columnas.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20261230100000_proveedores_rappels.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20261230100000_proveedores_rappels_ROLLBACK.sql", "utf8");
let n = 0;
const ok = (v, m) => { assert.ok(v, m); n++; };
const igual = (a, b, m) => { assert.deepEqual(a, b, m); n++; };

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create table public.proveedores (id bigserial primary key, nombre text not null, nombre_comercial text);
  create table public.categorias_producto (id bigserial primary key, nombre text not null, padre_id bigint);
  create table public.facturas (id bigserial primary key, proveedor_id bigint, proveedor text, fecha date, tipo text,
    subtotal numeric, iva numeric, total numeric, facturado_en_id bigint);
  create table public.productos_catalogo (id bigserial primary key, categoria_id bigint);
  create table public.productos_factura (id bigserial primary key, factura_id bigint, nombre text, producto_id bigint);
  create table public.volumen_lineas (proveedor_id bigint, fecha date, categoria_id bigint, fam bigint,
    importe numeric, medida text, cantidad_base numeric);
  create table public.ajustes (editor boolean, lector boolean);
  insert into public.ajustes values (false, true);
  grant select on public.ajustes, public.proveedores, public.categorias_producto, public.facturas,
    public.productos_catalogo, public.productos_factura, public.volumen_lineas to authenticated;
  create function public.proveedores_puede_editar() returns boolean language sql stable security definer as $$ select editor from public.ajustes $$;
  create function public.can_read_section(text) returns boolean language sql stable security definer as $$ select lector from public.ajustes $$;

  insert into public.proveedores (nombre, nombre_comercial) values
    ('DISTRIBUCIONES DE BEBIDAS CATRAL, S.L.', 'Catral'), ('Embajadores Madrid', null), ('Sin Rappel S.L.', null);
  insert into public.categorias_producto (nombre, padre_id) values ('Bebidas', null), ('Cervezas', 1), ('Vinos', 1), ('Carnes', null);
  -- Catral 2026: 3 facturas (base 10.000 + 8.000 + abono -500), un albarán ya facturado (no cuenta),
  -- un albarán sin factura (1.000, sin subtotal: total - iva) y una factura de 2025 (fuera del periodo).
  insert into public.facturas (proveedor_id, proveedor, fecha, tipo, subtotal, iva, total, facturado_en_id) values
    (1, 'DISTRIBUCIONES DE BEBIDAS CATRAL, S.L.', '2026-01-31', 'factura', 10000, 2100, 12100, null),
    (1, 'DISTRIBUCIONES DE BEBIDAS CATRAL, S.L.', '2026-06-30', 'factura', 8000, 1680, 9680, null),
    (1, 'DISTRIBUCIONES DE BEBIDAS CATRAL, S.L.', '2026-07-15', 'factura', -500, -105, -605, null),
    (1, 'DISTRIBUCIONES DE BEBIDAS CATRAL, S.L.', '2026-06-10', 'albaran', 3000, 630, 3630, 2),
    (1, 'DISTRIBUCIONES DE BEBIDAS CATRAL, S.L.', '2026-09-30', 'albaran', null, 210, 1210, null),
    (1, 'DISTRIBUCIONES DE BEBIDAS CATRAL, S.L.', '2025-12-31', 'factura', 50000, 10500, 60500, null),
    (2, 'Embajadores Madrid', '2026-03-31', 'factura', 4000, 400, 4400, null);
  -- Líneas con volumen de Catral en 2026: cerveza 3.000 l (4.200 €), vino 150 l (2.000 €) y una sin convertir.
  insert into public.volumen_lineas values
    (1, '2026-01-31', 2, 1, 2800, 'l', 2000), (1, '2026-06-30', 2, 1, 1400, 'l', 1000),
    (1, '2026-06-30', 3, 1, 2000, 'l', 150), (1, '2026-06-30', 2, 1, 60, null, null),
    (1, '2025-12-31', 2, 1, 9999, 'l', 9999);
  insert into public.productos_catalogo (categoria_id) values (2), (3), (4);
  insert into public.productos_factura (factura_id, nombre, producto_id) values
    (1, 'HEINEKEN 1/3 LONG NET * 24', 1), (2, 'RIOJA CRIANZA 75CL', 2), (7, 'LOMO TERNERA C/H', 3);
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
const guardar = (r, rol = "authenticated") => como(rol, `select public.proveedores_rappel_guardar($1::jsonb) r`, [JSON.stringify(r)]).then((x) => x.rows[0].r);
const fallaGuardar = (r, codigo) => falla("authenticated", `select public.proveedores_rappel_guardar($1::jsonb)`, codigo, [JSON.stringify(r)]);

const anual = {
  proveedor_id: 1, nombre: "  Rappel   anual 2026 ", desde: "2026-01-01", hasta: "2026-12-31",
  medida: "importe", premio: "porcentaje", tramos: [{ desde: 30000, valor: 5 }, { desde: 20000, valor: 3 }],
};

// ── Permisos ──
await fallaGuardar(anual, "42501");
await falla("anon", `select public.proveedores_rappels_listado()`, "42501");
await falla("authenticated", `insert into public.proveedores_rappels (proveedor_id, nombre, desde, hasta, tramos) values (1, 'x', '2026-01-01', '2026-12-31', '[{"desde":1,"valor":1}]')`, "42501");
await db.exec(`update public.ajustes set editor = true`);

// ── Validación ──
await fallaGuardar({ ...anual, nombre: "  " }, "22023");
await fallaGuardar({ ...anual, hasta: "2025-12-31" }, "22023");
await fallaGuardar({ ...anual, hasta: "2031-12-31" }, "22023");
await fallaGuardar({ ...anual, desde: "no-es-fecha" }, "22023");
await fallaGuardar({ ...anual, medida: "cajas" }, "22023");
await fallaGuardar({ ...anual, premio: "regalo" }, "22023");
await fallaGuardar({ ...anual, tramos: [] }, "22023");
await fallaGuardar({ ...anual, tramos: [{ desde: 0, valor: 3 }] }, "22023");
await fallaGuardar({ ...anual, tramos: [{ desde: 1000, valor: 101 }] }, "22023");
await fallaGuardar({ ...anual, tramos: [{ desde: "mil", valor: 3 }] }, "22023");
await fallaGuardar({ ...anual, tramos: [{ desde: 1000, valor: 3 }, { desde: 2000, valor: 3 }] }, "22023"); // no mejora
await fallaGuardar({ ...anual, tramos: [{ desde: 1000, valor: 3 }, { desde: 1000, valor: 4 }] }, "22023"); // mismo objetivo
await fallaGuardar({ ...anual, proveedor_id: 99 }, "P0002");
await fallaGuardar({ ...anual, categoria_id: 99 }, "P0002");
await fallaGuardar({ ...anual, id: 99 }, "P0002");
igual((await db.query(`select count(*)::int n from public.proveedores_rappels`)).rows[0].n, 0, "nada guardado tras los errores");

// ── Rappel por importe de todo el proveedor ──
// Cuenta 10.000 + 8.000 - 500 + (1.210 - 210) = 18.500 €; ni el albarán facturado ni 2025.
const r1 = await guardar(anual);
igual(r1.nombre, "Rappel anual 2026", "limpia espacios del nombre");
igual(r1.tramos, [{ desde: 20000, valor: 3 }, { desde: 30000, valor: 5 }], "tramos ordenados");
const estado = async (id, hoy) => (await como("authenticated", `select public.proveedores_rappel_estado($1, $2::date) r`, [id, hoy])).rows[0].r;
let e = await estado(r1.id, "2026-10-15");
igual(e.acumulado, 18500, "acumulado = bases de facturas + albarán sin factura - abono");
igual(e.importe, 18500, "importe = acumulado en un rappel por importe");
ok(e.alcanzado === undefined, "aún no se ha alcanzado ningún tramo");
igual(e.siguiente, { desde: 20000, valor: 3, falta: 1500, pct: 3, premio_eur: 600 }, "siguiente tramo: falta, % y premio");
igual(e.estado, "en_curso", "en curso");
igual(e.ultima_compra, "2026-09-30", "última compra contada");
// Ritmo hasta la última compra (273 días de 365): 18.500 / 273 * 365 = 24.734,43 → llega a los 20.000.
igual(e.proyeccion, 24734.43, "proyección al ritmo actual");
igual(e.proyeccion_llega, true, "al ritmo actual llega al siguiente tramo");
igual((await estado(r1.id, "2025-12-01")).estado, "futuro", "antes del periodo: futuro");
igual((await estado(r1.id, "2027-01-02")).estado, "terminado", "después del periodo: terminado");
ok((await estado(r1.id, "2027-01-02")).proyeccion === undefined, "terminado: sin proyección");

// Con más compras alcanza el primer tramo y el siguiente pasa a ser el segundo.
await db.exec(`insert into public.facturas (proveedor_id, proveedor, fecha, tipo, subtotal, iva, total) values (1, 'DISTRIBUCIONES DE BEBIDAS CATRAL, S.L.', '2026-10-31', 'factura', 4000, 840, 4840)`);
e = await estado(r1.id, "2026-11-15");
igual(e.acumulado, 22500, "acumulado con la factura nueva");
igual(e.alcanzado, { desde: 20000, valor: 3, pct: 3, premio_eur: 675 }, "tramo alcanzado: 3 % de 22.500 €");
igual(e.siguiente, { desde: 30000, valor: 5, falta: 7500, pct: 5, premio_eur: 1500 }, "siguiente: 5 % al llegar a 30.000 €");

// ── Editar: mismo id, sin tocar el proveedor ──
const r1b = await guardar({ ...anual, id: r1.id, proveedor_id: 2, nombre: "Rappel 2026", notas: " Se abona en enero " });
igual([r1b.id, r1b.proveedor_id, r1b.nombre, r1b.notas], [r1.id, 1, "Rappel 2026", "Se abona en enero"], "editar no cambia de proveedor");

// ── Rappel en litros de una familia, con premio fijo ──
// Cervezas (categoría 2): 3.000 l por 4.200 €; el vino no cuenta; 1 línea sin convertir.
const r2 = await guardar({
  proveedor_id: 1, nombre: "Cerveza 2026", desde: "2026-01-01", hasta: "2026-12-31",
  medida: "litros", categoria_id: 2, premio: "importe", tramos: [{ desde: 2500, valor: 210 }, { desde: 6000, valor: 600 }],
});
e = await estado(r2.id, "2026-11-15");
igual([e.acumulado, e.importe, e.categoria, e.lineas_sin_convertir], [3000, 4200, "Cervezas", 1], "litros e importe solo de Cervezas");
igual(e.alcanzado, { desde: 2500, valor: 210, pct: 5, premio_eur: 210 }, "premio fijo: 210 € sobre 4.200 € = 5 %");
// Al llegar a 6.000 l, al precio medio actual serán 8.400 €: 600 / 8.400 = 7,14 %.
igual(e.siguiente, { desde: 6000, valor: 600, falta: 3000, pct: 7.14, premio_eur: 600 }, "siguiente tramo en litros con % equivalente");
// Familia raíz (Bebidas = 1): cuentan cerveza y vino.
const r3 = await guardar({
  proveedor_id: 1, nombre: "Bebidas 2026", desde: "2026-01-01", hasta: "2026-12-31",
  medida: "importe", categoria_id: 1, premio: "porcentaje", tramos: [{ desde: 5000, valor: 2 }],
});
igual((await estado(r3.id, "2026-11-15")).acumulado, 6260, "familia raíz: suma sus subcategorías (también la línea sin convertir)");

// ── Listado ──
const lista = (await como("authenticated", `select public.proveedores_rappels_listado(1, '2026-11-15') r`)).rows[0].r;
igual(lista.length, 3, "listado del proveedor");
igual((await como("authenticated", `select public.proveedores_rappels_listado(3) r`)).rows[0].r, [], "proveedor sin rappels: lista vacía");
await db.exec(`update public.ajustes set lector = false`);
igual((await como("authenticated", `select public.proveedores_rappels_listado() r`)).rows[0].r, [], "sin permiso de lectura en Facturas: RLS no enseña nada");
await db.exec(`update public.ajustes set lector = true`);

// ── Chat ──
const agente = async (provs, producto, hoy = "2026-11-15", vigentes = true) =>
  (await como("authenticated", `select public.rappels_agente($1::text[], $2, $3::date, $4) r`, [provs, producto, hoy, vigentes])).rows[0].r;
let a = await agente(["DISTRIBUCIONES DE BEBIDAS CATRAL, S.L."], "HEINEKEN 1/3 LONG NET * 24");
igual(a.rappels.map((x) => x.nombre).sort(), ["Bebidas 2026", "Cerveza 2026", "Rappel 2026"], "cerveza: aplican los tres");
ok(a.rappels.every((x) => x.aplica === true), "todos con aplica = true");
a = await agente(["DISTRIBUCIONES DE BEBIDAS CATRAL, S.L."], "RIOJA CRIANZA 75CL");
igual(a.rappels.map((x) => x.nombre).sort(), ["Bebidas 2026", "Rappel 2026"], "vino: el rappel de Cervezas no aplica");
a = await agente(["DISTRIBUCIONES DE BEBIDAS CATRAL, S.L."], "PRODUCTO DESCONOCIDO");
igual(a.rappels.length, 3, "producto sin familia conocida: se devuelven todos");
ok(a.rappels.find((x) => x.nombre === "Cerveza 2026").aplica === undefined, "…y el de familia va sin «aplica» (lo dice su ámbito)");
a = await agente(["catral"], null);
igual(a.rappels.length, 3, "proveedor por parte del nombre o nombre comercial");
ok(a.rappels.every((x) => JSON.stringify(x.pedido) === '["catral"]'), "cada rappel dice con qué nombre se pidió su proveedor");
a = await agente(["Embajadores Madrid", "Sin Rappel S.L."], "LOMO TERNERA C/H");
igual([a.rappels, a.sin_rappel], [[], true], "proveedores sin rappel");
a = await agente(["no existe"], null);
igual([a.sin_rappel, a.proveedor_no_encontrado], [true, true], "proveedor que no existe");
a = await agente(null, null);
igual(a.rappels.length, 3, "sin proveedores: todos los vigentes");
ok(a.rappels.every((x) => x.pedido === undefined), "…y sin «pedido»");
igual((await agente(null, null, "2027-02-01")).rappels.length, 0, "fuera de periodo: ninguno vigente");
igual((await agente(null, null, "2027-02-01", false)).rappels.length, 3, "con solo_vigentes = false: los acabados hace menos de 90 días");
await db.exec(`update public.proveedores_rappels set activo = false where id = ${r3.id}`);
igual((await agente(null, null)).rappels.length, 2, "los inactivos no salen en el chat");

// ── Borrar ──
await db.exec(`update public.ajustes set editor = false`);
await falla("authenticated", `select public.proveedores_rappel_borrar(${r3.id})`, "42501");
await db.exec(`update public.ajustes set editor = true`);
await como("authenticated", `select public.proveedores_rappel_borrar(${r3.id})`);
await falla("authenticated", `select public.proveedores_rappel_borrar(${r3.id})`, "P0002");
// Borrar el proveedor se lleva sus rappels (y fusionar los mueve: FK simple a proveedores).
await db.exec(`delete from public.facturas where proveedor_id = 1; delete from public.proveedores where id = 1`);
igual((await db.query(`select count(*)::int n from public.proveedores_rappels`)).rows[0].n, 0, "on delete cascade");

// ── Rollback ──
await db.exec(ROLLBACK);
igual((await db.query(`select count(*)::int n from pg_class where relname = 'proveedores_rappels'`)).rows[0].n, 0, "rollback quita la tabla");
igual((await db.query(`select count(*)::int n from pg_proc where proname in ('rappels_agente', 'proveedores_rappel_estado', 'proveedores_rappels_listado', 'proveedores_rappel_guardar', 'proveedores_rappel_borrar', 'proveedores_rappel_tramos')`)).rows[0].n, 0, "rollback quita las funciones");
await db.exec(MIGRACION);
ok(true, "se puede volver a aplicar tras el rollback");
console.log(`OK Rappels por proveedor: ${n} comprobaciones`);
