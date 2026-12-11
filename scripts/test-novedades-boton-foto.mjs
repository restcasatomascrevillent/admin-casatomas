// Botón «Ver cartel» (ver_foto) y novedades.foto_boton_url contra un Postgres
// en memoria (PGlite), con las migraciones REALES: la tabla novedades de antes,
// *_novedades_botones_menu.sql y encima *_novedades_boton_foto.sql.
// Nunca toca Supabase.
//
//   npm run test:novedades-foto:db
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACIONES = "supabase/migrations";
const BASE = [
  "20260114180149_edbc789b-28c8-4a3d-b36d-3ada5a506b76.sql",
  "20260114192246_4d649eaf-4f7c-4cd4-99ea-934470f10fa8.sql",
  "20260118093327_b5212832-7266-4938-81f1-7f2524881b8c.sql",
  "20260118123537_migracion_remota_sin_nombre.sql",
  "20260118124836_migracion_remota_sin_nombre.sql",
  "20260118171940_fdd2720b-db0f-47ef-a0c0-331d21f0904a.sql",
];
const ficheros = await readdir(MIGRACIONES);
const porSufijo = (sufijo) => {
  const f = ficheros.find((x) => x.endsWith(sufijo));
  assert.ok(f, `No se encontró supabase/migrations/*${sufijo}`);
  return `${MIGRACIONES}/${f}`;
};
const BOTONES = await readFile(porSufijo("_novedades_botones_menu.sql"), "utf8");
const MIGRACION = await readFile(porSufijo("_novedades_boton_foto.sql"), "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20261226100000_novedades_boton_foto_ROLLBACK.sql", "utf8");

let comprobaciones = 0;
const igual = (valor, esperado, nombre) => { assert.deepEqual(valor, esperado, nombre); comprobaciones++; };
const falla = async (promesa, patron, nombre) => { await assert.rejects(promesa, patron, nombre); comprobaciones++; };
const FOTO = "https://sfonaclosuafvlhutkon.supabase.co/storage/v1/object/public/novedades/novedades/cartel-1.png";

async function montar() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create function public.update_updated_at_column() returns trigger language plpgsql as $$
      begin new.updated_at = now(); return new; end $$;
    create table public."Platos" (id text primary key, nombre text not null,
      activado boolean not null default true, restaurante boolean default true);
    create table public."Vinos" (id text primary key);
    create table public."Bebidas" (id text primary key);
  `);
  for (const f of BASE) await db.exec(await readFile(`${MIGRACIONES}/${f}`, "utf8"));
  await db.exec(BOTONES);
  return db;
}
const insertar = (db, botones, foto = null, titulo = "Prueba") =>
  db.query(
    `insert into public.novedades (titulo, tipo, fecha_inicio, botones, foto_boton_url)
     values ($1, 'anuncio', current_date, $2::jsonb, $3) returning id`,
    [titulo, JSON.stringify(botones), foto],
  );

// 1. Antes de la migración, ver_foto no se admite (estado de producción hoy).
{
  const db = await montar();
  await db.query(`insert into public.novedades (titulo, tipo, fecha_inicio, botones) values ('Vieja', 'anuncio', current_date, '["llamar"]')`);
  await falla(
    db.query(`insert into public.novedades (titulo, tipo, fecha_inicio, botones) values ('X', 'anuncio', current_date, '["ver_foto"]')`),
    /novedades_botones_validos/, "sin la migración ver_foto no pasa");

  // 2. Migración: las filas de antes siguen igual y sin foto.
  await db.exec(MIGRACION);
  const vieja = (await db.query(`select botones, foto_boton_url from public.novedades where titulo = 'Vieja'`)).rows[0];
  igual(vieja, { botones: ["llamar"], foto_boton_url: null }, "fila previa intacta");

  // 3. Combinaciones.
  await insertar(db, ["ver_foto"], FOTO);
  await insertar(db, ["llamar", "ver_foto"], FOTO);
  await insertar(db, [], FOTO); // foto sin botón: se admite (el panel no la manda, pero no rompe)
  await falla(insertar(db, ["ver_foto"]), /novedades_ver_foto_con_foto/, "ver_foto sin foto");
  await falla(insertar(db, ["ver_foto"], "http://ejemplo.com/a.png"), /novedades_ver_foto_con_foto/, "ver_foto con http");
  await falla(insertar(db, ["ver_foto"], "https://x/" + "a".repeat(1000)), /novedades_ver_foto_con_foto/, "URL demasiado larga");
  await falla(insertar(db, ["ver_foto", "ver_foto"], FOTO), /novedades_botones_validos/, "repetido");
  await falla(insertar(db, ["llamar", "ver_plato", "ver_foto"], FOTO), /novedades_botones_validos/, "tres botones");
  await falla(insertar(db, ["ver_cosa"], FOTO), /novedades_botones_validos/, "tipo desconocido");
  // Quitar la foto con el botón puesto no se puede.
  await falla(
    db.query(`update public.novedades set foto_boton_url = null where botones ? 'ver_foto'`),
    /novedades_ver_foto_con_foto/, "quitar la foto con el botón");

  // 4. Reejecutable.
  await db.exec(MIGRACION);
  igual((await db.query(`select count(*)::int n from public.novedades where botones ? 'ver_foto'`)).rows[0].n, 2, "reejecución sin cambios");

  // 5. Rollback: sin columna, sin ver_foto, CHECK de antes.
  await db.exec(ROLLBACK);
  const columnas = (await db.query(`select column_name from information_schema.columns where table_name = 'novedades' and column_name = 'foto_boton_url'`)).rows;
  igual(columnas, [], "rollback borra la columna");
  const conFoto = (await db.query(`select botones from public.novedades where titulo = 'Prueba' order by botones::text`)).rows.map((r) => r.botones);
  igual(conFoto.some((b) => b.includes("ver_foto")), false, "rollback quita ver_foto");
  await falla(
    db.query(`insert into public.novedades (titulo, tipo, fecha_inicio, botones) values ('X', 'anuncio', current_date, '["ver_foto"]')`),
    /novedades_botones_validos/, "tras el rollback ver_foto no pasa");

  // 6. Y se puede volver a aplicar.
  await db.exec(MIGRACION);
  await insertar(db, ["ver_foto"], FOTO);
  comprobaciones++;
  await db.close();
}

console.log(`test-novedades-boton-foto: ${comprobaciones} comprobaciones OK`);
