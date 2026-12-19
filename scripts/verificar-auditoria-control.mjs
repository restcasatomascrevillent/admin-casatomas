// «Control» de Auditoría (20270104100000_auditoria_control) contra un Postgres en memoria (PGlite).
// Nunca toca Supabase.
//
//   node scripts/verificar-auditoria-control.mjs
//
// Demuestra:
//   · sin sesión no se registra nada y solo valen los dos tipos conocidos;
//   · el autor es siempre auth.uid(), aunque el navegador mande otro;
//   · solo se guardan las claves conocidas, con su tamaño acotado; una miniatura que no es una imagen
//     o pesa demasiado, o una «foto final» que no es https, se descartan;
//   · la tabla es «control_panel» y la acción «ejecutar», con su tipo_evento;
//   · más de 120 registros en 10 minutos de la misma persona se rechazan;
//   · anon no puede llamarla; es idempotente y el rollback la quita.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const MIGRACION = await readFile("supabase/migrations/20270104100000_auditoria_control.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270104100000_auditoria_control_ROLLBACK.sql", "utf8");

let comprobaciones = 0;
const igual = (a, b, msg) => {
  assert.deepEqual(a, b, msg);
  comprobaciones++;
};
const falla = async (p, re, msg) => {
  await assert.rejects(p, re, msg);
  comprobaciones++;
};

const PABLO = "10000000-0000-0000-0000-000000000001";
const OTRO = "20000000-0000-0000-0000-000000000002";

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.actor', true), '')::uuid $$;
  create table public.audit_log (
    id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
    actor_user_id uuid, accion text not null, tabla text, registro_id text, detalles jsonb
  );
`);
await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente

const registrar = (tipo, registro, detalles) =>
  db.query(`select public.registrar_control_panel($1, $2, $3::jsonb) as id`, [tipo, registro, JSON.stringify(detalles)]);
const ultima = async () =>
  (await db.query(`select * from public.audit_log order by created_at desc, id desc limit 1`)).rows[0];

// Sin sesión, nada.
await falla(registrar("foto_carta", "1", {}), /Acceso no permitido/, "sin sesión no registra");

await db.exec(`set test.actor = '${PABLO}'`);
await falla(registrar("borrar_todo", "1", {}), /Tipo de control no válido/, "tipo desconocido");
await falla(db.query(`select public.registrar_control_panel('foto_carta', '1', '[1]'::jsonb)`), /Detalles no válidos/, "detalles que no son un objeto");

// Lector de etiquetas correcto.
const MINI = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";
await registrar("lector_etiqueta_vino", null, {
  resultado: "completada",
  lectura_id: "abc12345-6789",
  miniatura: MINI,
  duracion_ms: 4200,
  actor_user_id: OTRO, // el navegador no elige autor
  inventado: "no se guarda",
  datos: { nombre: "Pago de Carraovejas", bodega: "Carraovejas", anada: "2019", precio_sugerido: 48, recorte: { x: 1 }, precio_mercado_fuentes: [{ url: "x" }] },
});
let fila = await ultima();
igual(fila.actor_user_id, PABLO, "el autor es auth.uid()");
igual([fila.accion, fila.tabla], ["ejecutar", "control_panel"], "acción y tabla");
igual(fila.detalles.tipo_evento, "lector_etiqueta_vino", "tipo_evento");
igual(fila.detalles.operacion, "Lector de etiquetas de vino: Pago de Carraovejas", "operación legible con el vino leído");
igual(fila.detalles.miniatura, MINI, "miniatura válida guardada");
igual(fila.detalles.datos, { nombre: "Pago de Carraovejas", bodega: "Carraovejas", anada: "2019", precio_sugerido: 48 }, "solo los datos conocidos de la etiqueta");
igual(fila.detalles.inventado, undefined, "claves desconocidas fuera");
igual(fila.detalles.lectura_id, "abc12345-6789", "id de la lectura");

// Lectura fallida.
await registrar("lector_etiqueta_vino", null, { resultado: "fallida", error: "x".repeat(5000) });
fila = await ultima();
igual(fila.detalles.resultado, "fallida", "resultado fallida");
igual(fila.detalles.error.length, 1000, "el error se recorta a 1000");

// Foto de carta: miniatura no imagen, foto final no https y resultado raro se descartan/normalizan.
await registrar("foto_carta", "42", {
  resultado: "lo-que-sea",
  tabla_ficha: "Platos",
  nombre: "Ostra con caviar",
  recorte: "con_fondo",
  eleccion: "carta",
  original_en_drive: true,
  miniatura: "javascript:alert(1)",
  foto_final: "http://inseguro/x.webp",
});
fila = await ultima();
igual(fila.registro_id, "42", "registro de la ficha");
igual(fila.detalles.resultado, "completada", "resultado desconocido → completada");
igual(fila.detalles.miniatura, undefined, "miniatura que no es imagen fuera");
igual(fila.detalles.foto_final, undefined, "foto final sin https fuera");
igual([fila.detalles.tabla_ficha, fila.detalles.recorte, fila.detalles.original_en_drive], ["Platos", "con_fondo", true], "datos de la foto");

await registrar("foto_carta", "43", {
  tabla_ficha: "Usuarios",
  foto_final: "https://x.supabase.co/storage/v1/object/public/platos/43-carta-jpg.webp?t=1",
  miniatura: "data:image/jpeg;base64," + "A".repeat(160000),
});
fila = await ultima();
igual(fila.detalles.tabla_ficha, undefined, "tabla de ficha desconocida fuera");
igual(fila.detalles.foto_final, "https://x.supabase.co/storage/v1/object/public/platos/43-carta-jpg.webp?t=1", "foto final https guardada");
igual(fila.detalles.miniatura, undefined, "miniatura demasiado grande fuera");

// Límite de 120 cada 10 minutos.
await db.exec(`insert into public.audit_log (actor_user_id, accion, tabla) select '${PABLO}', 'ejecutar', 'control_panel' from generate_series(1, 120)`);
await falla(registrar("foto_carta", "1", {}), /Demasiados registros/, "límite por persona");
await db.exec(`set test.actor = '${OTRO}'`);
await registrar("foto_carta", "1", {});
igual((await ultima()).actor_user_id, OTRO, "el límite es por persona");

// Permisos.
const puede = async (rol) =>
  (await db.query(`select has_function_privilege('${rol}', 'public.registrar_control_panel(text,text,jsonb)', 'EXECUTE') as ok`)).rows[0].ok;
igual(await puede("authenticated"), true, "authenticated puede");
igual(await puede("anon"), false, "anon no puede");

// Rollback y volver a aplicar.
await db.exec(ROLLBACK);
igual((await db.query(`select count(*)::int as n from pg_proc where proname = 'registrar_control_panel'`)).rows[0].n, 0, "rollback la quita");
await db.exec(MIGRACION);
igual((await db.query(`select count(*)::int as n from pg_proc where proname = 'registrar_control_panel'`)).rows[0].n, 1, "se puede volver a aplicar");

await db.close();
console.log(`verificar-auditoria-control: ${comprobaciones} comprobaciones OK`);
