// Revisión de avisos de madrugada (20270109100000_avisos_revision_nocturna) contra un Postgres en memoria (PGlite).
// Nunca toca Supabase.
//
//   npm run test:avisos-revision:db
//
// Demuestra:
//   · la tanda coge los documentos con avisos que piden revisión, los de un aviso de importe inusual / proveedor
//     nuevo / precio y los posibles duplicados, con tope por noche y sin repetir lo ya mirado;
//   · solo se dispara de 04:30 a 07:59 de Madrid, espera a la lectura de facturas y no se pisa;
//   · «correcto» deja el documento revisado y sus avisos vistos;
//   · «corregir» cambia cabecera y líneas solo si después cuadra; si no, lo deshace y queda para el dueño;
//   · «duplicado» y «no_es_documento» borran con copia (con confianza de sobra y, el duplicado, mismo total);
//   · poca confianza, incompleto o ilegible: no toca nada;
//   · tres intentos fallidos cierran el caso como fallo; deshacer deja todo como estaba (también lo borrado);
//   · Tareas programadas enseña la tarea y la última tanda; permisos; idempotente; el rollback lo quita todo.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const NOCTURNA = await readFile("supabase/migrations/20270107100000_facturas_lectura_nocturna.sql", "utf8");
const MIGRACION = await readFile("supabase/migrations/20270109100000_avisos_revision_nocturna.sql", "utf8");
const ROLLBACK = await readFile("supabase/rollbacks/20270109100000_avisos_revision_nocturna_ROLLBACK.sql", "utf8");
// tareas_programadas_estado tal como la deja la migración anterior (la que se parchea).
const TAREAS = /create or replace function public\.tareas_programadas_estado\(\)[\s\S]*?\n\$\$;/.exec(NOCTURNA)?.[0];
assert.ok(TAREAS, "no encuentro tareas_programadas_estado en 20270107100000");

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
  create schema vault;
  create table vault.decrypted_secrets (name text, decrypted_secret text);
  insert into vault.decrypted_secrets values ('ocr_trabajos_secret', 'secreto'), ('project_url', 'https://x.supabase.co/');
  create schema net;
  create table public.llamadas (url text, cuerpo jsonb, secreto text);
  create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language plpgsql as
    $$ begin insert into public.llamadas values (url, body, headers ->> 'x-ocr-secret'); return 1; end $$;

  create table public.proveedores (id bigserial primary key, nombre text not null, cif text, es_suministro boolean not null default false);
  create table public.facturas (
    id bigserial primary key, tipo text not null default 'factura', proveedor text, proveedor_id bigint, proveedor_normalizado text,
    cif text, numero_documento text not null default '', fecha date not null default current_date,
    subtotal numeric, iva numeric, retencion_irpf numeric, total numeric, paginas int not null default 1, observaciones text,
    alertas_validacion jsonb, verificada boolean default false, verificacion_origen text,
    facturado_en_id bigint references public.facturas(id) on delete set null, drive_url text, archivo_path text, ocr_trabajo_id uuid,
    embedding text, embedding_observaciones text,
    nombre_mayus text generated always as (upper(proveedor)) stored,
    created_at timestamptz default now(), updated_at timestamptz default now(),
    check ((coalesce(verificada, false) and verificacion_origen is not null) or (not coalesce(verificada, false) and verificacion_origen is null)));
  create function public.tocar_updated_at() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
  create trigger trigger_facturas_updated before update on public.facturas for each row execute function public.tocar_updated_at();
  create table public.productos_factura (
    id bigserial primary key, factura_id bigint not null references public.facturas(id) on delete cascade, nombre text not null,
    cantidad numeric not null default 1, unidad text, precio_unitario numeric, descuento_pct numeric, total numeric, iva_pct numeric,
    pagina int, orden int, producto_id bigint, embedding text);
  create table public.historial_precios (id bigserial primary key, factura_id bigint references public.facturas(id));
  create table public.notificaciones_dashboard (
    id uuid primary key, tipo text not null, titulo text not null, mensaje text, leida boolean not null default false,
    clave text, caduca_en timestamptz, datos jsonb, created_at timestamptz default now());
  create table public.facturas_alertas_silencios (id bigserial primary key, tipo text not null, clave text, objeto text, hasta date,
    creado_por uuid default auth.uid(), created_at timestamptz not null default now());
  create table public.ocr_trabajos (id uuid primary key, estado text not null default 'completado', nocturna_dia date,
    fallos_nocturnos smallint default 0, revision_ia jsonb, terminado_at timestamptz);
  create table public.ocr_trabajo_paginas (id bigserial primary key, trabajo_id uuid, numero int, pieza text default 'pagina',
    storage_path text, mime text, bytes int);
  create function public.ocr_lectura_modo() returns text language sql as $$ select 'nocturna' $$;

  -- La regla de 20270108100000, reducida: cuenta si tiene algún aviso que no sea informativo.
  create function public.facturas_aviso_pide_revision(p_tipo text, p_fen bigint, p_alertas jsonb, p_total numeric, p_prov bigint)
  returns boolean language sql stable as $$
    select not (p_tipo = 'albaran' and (p_fen is not null or p_total is null))
       and jsonb_typeof(p_alertas) = 'array'
       and exists (select 1 from jsonb_array_elements(p_alertas) a where coalesce(a ->> 'codigo', '') not in ('local_supuesto', 'numero_ausente')) $$;
  -- El validador, reducido: las líneas tienen que sumar la base, y base + IVA el total (± 0,05).
  create function public.recalcular_alertas_factura(p_id bigint) returns void language plpgsql as $$
    declare f public.facturas%rowtype; s numeric; a jsonb := '[]'::jsonb;
    begin
      select * into f from public.facturas where id = p_id;
      select sum(total) into s from public.productos_factura where factura_id = p_id;
      if f.subtotal is not null and abs(coalesce(s, 0) - f.subtotal) > 0.05 then
        a := a || jsonb_build_object('codigo', 'descuadre_cabecera', 'mensaje', 'Las lineas no suman la base');
      end if;
      if f.subtotal is not null and f.total is not null and abs(f.subtotal + coalesce(f.iva, 0) - coalesce(f.retencion_irpf, 0) - f.total) > 0.05 then
        a := a || jsonb_build_object('codigo', 'iva_incoherente', 'mensaje', 'Base + IVA no da el total');
      end if;
      update public.facturas set alertas_validacion = case when jsonb_array_length(a) > 0 then a end where id = p_id;
    end $$;
  create table public.recalculos (n int); insert into public.recalculos values (0);
  create function public.facturas_generar_alertas() returns void language sql as $$ update public.recalculos set n = n + 1 $$;
`);
await db.exec(TAREAS);
await db.exec(MIGRACION);
await db.exec(MIGRACION); // idempotente

const valor = async (sql, p = []) => Object.values((await db.query(sql, p)).rows[0])[0];
const filas = async (sql, p = []) => (await db.query(sql, p)).rows;
const HOY = await valor(`select (now() at time zone 'Europe/Madrid')::date::text`);
const uuid = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const DESCUADRE = JSON.stringify([{ codigo: "descuadre_cabecera", mensaje: "no suma" }]);

/** Crea un documento con sus líneas [nombre, cantidad, precio, total]. */
const doc = async (id, { tipo = "factura", proveedor = "Hermanos Narejos S.L.", proveedor_id = 1, numero = `N-${id}`, fecha = HOY, subtotal = null,
  iva = null, total = null, alertas = null, verificada = false, origen = null, lineas = [], drive = `https://drive.google.com/file/d/abcdefghij${id}/view` } = {}) => {
  await db.query(
    `insert into public.facturas (id, tipo, proveedor, proveedor_id, numero_documento, fecha, subtotal, iva, total, alertas_validacion, verificada, verificacion_origen, drive_url, embedding)
     overriding system value values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'[0.1]')`,
    [id, tipo, proveedor, proveedor_id, numero, fecha, subtotal, iva, total, alertas, verificada, verificada ? (origen ?? "auto") : null, drive]);
  let orden = 0;
  for (const [nombre, cantidad, precio, tot] of lineas) {
    await db.query(`insert into public.productos_factura (factura_id, nombre, cantidad, unidad, precio_unitario, total, iva_pct, pagina, orden, producto_id) values ($1,$2,$3,'kg',$4,$5,10,1,$6,77)`,
      [id, nombre, cantidad, precio, tot, orden++]);
  }
};
const aviso = (n, tipo, facturaId) =>
  db.query(`insert into public.notificaciones_dashboard (id, tipo, titulo, mensaje, clave, datos) values ($1,$2,'t','m',$3,$4)`,
    [uuid(n), tipo, `${tipo}:${facturaId}`, { factura_id: facturaId }]);
const caso = async (facturaId) => (await filas(`select id, estado, motivos, veredicto, explicacion, intentos, respaldo is not null as copia, cambios from public.avisos_revision_casos where factura_id = $1 order by id desc limit 1`, [facturaId]))[0];
const aplicar = async (facturaId, resultado) => valor(`select public.avisos_revision_aplicar($1, $2)`, [(await caso(facturaId)).id, resultado]);
const factura = async (id) => (await filas(`select numero_documento, fecha::text, subtotal::float8, iva::float8, total::float8, proveedor_id, proveedor, verificada, verificacion_origen from public.facturas where id = $1`, [id]))[0];
const lineasDe = async (id) => (await filas(`select nombre, cantidad::float8, precio_unitario::float8, total::float8, producto_id from public.productos_factura where factura_id = $1 order by orden, id`, [id]));
const reiniciar = () => db.exec(`
  delete from public.avisos_revision_casos; delete from public.avisos_revision_tandas; delete from public.llamadas;
  delete from public.notificaciones_dashboard; delete from public.facturas_alertas_silencios; delete from public.historial_precios;
  delete from public.productos_factura; delete from public.facturas; delete from public.ocr_trabajos;
  update public.avisos_revision_config set activa = true, max_documentos = 40, puede_borrar = true;`);

await db.exec(`insert into public.proveedores (id, nombre, cif) values (1, 'Hermanos Narejos S.L.', 'B03000001'), (2, 'Hermanos Navarro S.L.', 'B03000002'), (3, 'Makro', 'A28647451')`);

// 1. Qué entra en la tanda ───────────────────────────────────────────────────
await doc(10, { subtotal: 100, iva: 10, total: 110, alertas: DESCUADRE, lineas: [["MEJILLONES", 10, 4.5, 45]] }); // avisos
await doc(11, { subtotal: 50, iva: 5, total: 55, alertas: JSON.stringify([{ codigo: "local_supuesto" }]) });       // solo informativo: no
await doc(12, { subtotal: 50, iva: 5, total: 55, alertas: DESCUADRE, verificada: true, origen: "manual" });         // ya revisado a mano: no
await doc(13, { subtotal: 900, iva: 90, total: 990, verificada: true });                                             // importe inusual
await aviso(1, "facturas_importe_inusual", 13);
await doc(14, { proveedor: "Hermanos Navarro S.L.", proveedor_id: 2, subtotal: 10, iva: 1, total: 11, verificada: true }); // proveedor nuevo
await aviso(2, "facturas_proveedor_nuevo", 14);
await doc(15, { numero: "F-100", subtotal: 20, iva: 2, total: 22, verificada: true });
await doc(16, { numero: "F 100", subtotal: 20, iva: 2, total: 22, verificada: true });                              // duplicado del 15
await doc(17, { subtotal: 30, iva: 3, total: 33, verificada: true });                                                // precio (verificada auto)
await aviso(3, "facturas_precio_sube", 17);
await doc(18, { subtotal: 30, iva: 3, total: 33, verificada: true, origen: "manual" });                            // precio, pero revisado a mano: no
await aviso(4, "facturas_precio_sube", 18);
await db.query(`insert into public.avisos_revision_tandas (dia) values ($1)`, [HOY]);
igual(await valor(`select public.avisos_revision_preparar($1)`, [HOY]), 5, "entran 5 documentos");
igual((await filas(`select factura_id::int, motivos, gemelo_id::int from public.avisos_revision_casos order by factura_id`)),
  [{ factura_id: 10, motivos: ["avisos"], gemelo_id: null }, { factura_id: 13, motivos: ["importe"], gemelo_id: null },
   { factura_id: 14, motivos: ["proveedor"], gemelo_id: null }, { factura_id: 16, motivos: ["duplicado"], gemelo_id: 15 },
   { factura_id: 17, motivos: ["precio"], gemelo_id: null }], "cada uno con su motivo; el duplicado es el segundo");
igual(await valor(`select public.avisos_revision_preparar($1)`, [HOY]), 0, "preparar dos veces no repite");

// El lote trae todo lo que Claude necesita.
const lote = await valor(`select public.avisos_revision_lote($1, 10)`, [HOY]);
igual([lote.pendientes, lote.lote.length], [5, 5], "lote con los 5 pendientes");
const c10 = lote.lote.find((x) => x.factura_id === 10);
igual([c10.cabecera.total, c10.lineas.length, c10.lineas[0].nombre, c10.alertas[0].codigo, c10.original.drive_url.includes("abcdefghij10")],
  [110, 1, "MEJILLONES", "descuadre_cabecera", true], "cabecera, líneas, avisos y original");
igual(lote.lote.find((x) => x.factura_id === 14).proveedores_parecidos.map((p) => p.id), [1], "proveedores de nombre parecido (Narejos frente a Navarro)");
igual(lote.lote.find((x) => x.factura_id === 16).gemelo.id, 15, "el duplicado lleva a su gemelo");
igual(lote.lote.find((x) => x.factura_id === 13).avisos[0].tipo, "facturas_importe_inusual", "y el aviso al dueño");
igual((await valor(`select public.avisos_revision_lote($1, 10)`, [HOY])).lote.length, 0, "un caso reclamado no se da dos veces");

// 2. Correcto ────────────────────────────────────────────────────────────────
igual(await aplicar(13, { veredicto: "correcto", confianza: 0.95, explicacion: "El total es 990,00, como en el papel.", modelo: "claude-opus-5-5" }), "correcto", "correcto");
igual([(await factura(13)).verificacion_origen, await valor(`select leida and caduca_en <= now() from public.notificaciones_dashboard where id = $1`, [uuid(1)]),
  await valor(`select count(*)::int from public.facturas_alertas_silencios where clave = 'facturas_importe_inusual:13'`)],
  ["manual", true, 1], "queda revisado y el aviso de importe inusual, visto");
igual(await aplicar(13, { veredicto: "correcto", confianza: 1 }), null, "un caso cerrado no se aplica dos veces");
igual(await aplicar(17, { veredicto: "correcto", confianza: 0.9, explicacion: "Bien." }), "correcto", "precio comprobado");
igual(await valor(`select leida from public.notificaciones_dashboard where id = $1`, [uuid(3)]), false, "una subida de precio real se sigue viendo");

// 3. Corregir ────────────────────────────────────────────────────────────────
const idLinea = Number(await valor(`select id from public.productos_factura where factura_id = 10`));
// 3a. Una corrección que no cuadra se deshace sola.
igual(await aplicar(10, { veredicto: "corregir", confianza: 0.95, explicacion: "Faltaba una línea.",
  cabecera: { numero_documento: "5419" }, lineas: [{ accion: "nueva", id: null, nombre: "MEJILLONES", cantidad: 2, precio_unitario: 4.5, total: 9 }] }), "para_dueno", "no cuadra: para el dueño");
igual([(await factura(10)).numero_documento, (await lineasDe(10)).length, (await factura(10)).verificada, (await caso(10)).copia],
  ["N-10", 1, false, false], "y el documento queda exactamente como estaba");
igual(/sigue sin cuadrar \(descuadre_cabecera\)/.test((await caso(10)).explicacion), true, "con el motivo en la explicación");
// 3b. Al día siguiente no se vuelve a mirar (nadie lo ha tocado)…
igual(await aplicar(14, { veredicto: "ilegible", confianza: 0.9, explicacion: "Foto movida." }), "para_dueno", "ilegible: para el dueño");
igual(await aplicar(16, { veredicto: "incompleto", confianza: 0.9, explicacion: "Falta una hoja." }), "para_dueno", "incompleto: para el dueño");
await db.exec(`update public.avisos_revision_casos set dia = dia - 1, revisado_en = revisado_en + interval '1 second'`);
igual(await valor(`select public.avisos_revision_preparar($1)`, [HOY]), 0, "lo ya mirado y sin cambios no se repite");
// …pero si alguien lo cambia, sí.
await db.exec(`alter table public.facturas disable trigger trigger_facturas_updated`);
await db.exec(`update public.facturas set updated_at = now() + interval '1 hour' where id = 10`);
igual(await valor(`select public.avisos_revision_preparar($1)`, [HOY]), 1, "un documento tocado después vuelve a entrar");
// 3c. La buena: cambia una línea, añade otra, corrige número, fecha y proveedor.
igual(await aplicar(10, { veredicto: "corregir", confianza: 0.93, explicacion: "Faltaba la 2ª línea de mejillones.", modelo: "claude-opus-5-5",
  cabecera: { numero_documento: "5419", fecha: "2026-12-20", subtotal: null, iva: null, total: null, proveedor_id: 2 },
  lineas: [{ accion: "cambiar", id: idLinea, nombre: "MEJILLON GALLEGO", cantidad: 10, precio_unitario: 5.5, total: 55 },
           { accion: "nueva", id: null, nombre: "PORTES", cantidad: 1, unidad: "ud", precio_unitario: 45, total: 45, iva_pct: 21 }] }), "corregido", "corregido");
igual(await factura(10), { numero_documento: "5419", fecha: "2026-12-20", subtotal: 100, iva: 10, total: 110, proveedor_id: 2, proveedor: "Hermanos Navarro S.L.", verificada: true, verificacion_origen: "manual" },
  "cabecera corregida, lo no citado intacto, y revisado");
igual(await lineasDe(10), [{ nombre: "MEJILLON GALLEGO", cantidad: 10, precio_unitario: 5.5, total: 55, producto_id: null },
  { nombre: "PORTES", cantidad: 1, precio_unitario: 45, total: 45, producto_id: null }], "líneas corregidas (al cambiar el nombre se suelta el producto)");
igual(await valor(`select alertas_validacion is null from public.facturas where id = 10`), true, "sin avisos de descuadre");
// 3d. Deshacer lo deja como estaba.
const idCaso10 = (await caso(10)).id;
igual((await valor(`select public.avisos_revision_resultados($1)`, [HOY])).casos.find((x) => x.id === Number(idCaso10)).se_puede_deshacer, true, "se puede deshacer");
await db.query(`select public.avisos_revision_deshacer($1)`, [idCaso10]);
igual(await factura(10), { numero_documento: "N-10", fecha: HOY, subtotal: 100, iva: 10, total: 110, proveedor_id: 1, proveedor: "Hermanos Narejos S.L.", verificada: false, verificacion_origen: null }, "deshacer: cabecera como estaba");
igual(await lineasDe(10), [{ nombre: "MEJILLONES", cantidad: 10, precio_unitario: 4.5, total: 45, producto_id: 77 }], "deshacer: líneas como estaban");
await falla(db.query(`select public.avisos_revision_deshacer($1)`, [idCaso10]), /nada que deshacer/, "no se deshace dos veces");
// 3e. Líneas de otro documento o proveedor inexistente: no se aplica nada.
await reiniciar();
await db.exec(`alter table public.facturas enable trigger trigger_facturas_updated`);
await doc(20, { subtotal: 100, iva: 10, total: 110, alertas: DESCUADRE, lineas: [["A", 1, 60, 60]] });
await doc(21, { subtotal: 40, iva: 4, total: 44, verificada: true, lineas: [["B", 1, 40, 40]] });
await db.query(`select public.avisos_revision_disparar(true)`);
const idAjena = Number(await valor(`select id from public.productos_factura where factura_id = 21`));
igual(await aplicar(20, { veredicto: "corregir", confianza: 0.99, explicacion: "x", lineas: [{ accion: "cambiar", id: idAjena, total: 100 }] }), "para_dueno", "no toca líneas de otro documento");
igual((await lineasDe(21))[0].total, 40, "la línea ajena sigue igual");

// 4. Poca confianza, incompleto, ilegible ───────────────────────────────────
await reiniciar();
await doc(30, { subtotal: 100, iva: 10, total: 110, alertas: DESCUADRE, lineas: [["A", 1, 60, 60]] });
await doc(31, { subtotal: 100, iva: 10, total: 110, alertas: DESCUADRE });
await doc(32, { subtotal: 100, iva: 10, total: 110, alertas: DESCUADRE });
await db.query(`select public.avisos_revision_disparar(true)`);
igual(await aplicar(30, { veredicto: "corregir", confianza: 0.6, explicacion: "Creo que falta una línea.", lineas: [{ accion: "nueva", id: null, nombre: "X", total: 40 }] }), "para_dueno", "poca confianza: no se toca");
igual((await lineasDe(30)).length, 1, "sin cambios");
igual(await aplicar(31, { veredicto: "incompleto", confianza: 0.99, explicacion: "Falta la hoja 2." }), "para_dueno", "incompleto: para el dueño");
igual(await aplicar(32, { veredicto: "cualquiera", confianza: 1 }), "para_dueno", "veredicto desconocido: para el dueño");
igual(await valor(`select count(*)::int from public.facturas where verificada`), 0, "ninguno queda revisado");

// 5. Borrar: duplicados y lo que no es un documento ─────────────────────────
await reiniciar();
await doc(40, { numero: "A-100", subtotal: 20, iva: 2, total: 22, verificada: true, lineas: [["A", 1, 20, 20]] });
await doc(41, { numero: "A100", subtotal: 20, iva: 2, total: 22, alertas: DESCUADRE, lineas: [["A", 1, 20, 20], ["A", 1, 20, 20]] }); // duplicado + avisos
await doc(42, { tipo: "albaran", numero: "ALB-9", total: 22 });
await db.exec(`update public.facturas set facturado_en_id = 41 where id = 42; insert into public.historial_precios (factura_id) values (41)`);
await doc(43, { numero: "B-100", subtotal: 20, iva: 2, total: 22, verificada: true });
await doc(44, { numero: "B100", subtotal: 25, iva: 2.5, total: 27.5, verificada: true });                                // «duplicado» con otro total
await doc(45, { proveedor: null, proveedor_id: null, numero: "SN-MENU", alertas: JSON.stringify([{ codigo: "total_ausente" }]), lineas: [["MENU NOCHEVIEJA", 1, 0, 0]] });
await doc(46, { proveedor: null, proveedor_id: null, numero: "SN-OTRO", alertas: JSON.stringify([{ codigo: "total_ausente" }]) });
await db.query(`select public.avisos_revision_disparar(true)`);
igual((await caso(41)).motivos, ["avisos", "duplicado"], "un documento puede entrar por dos motivos");
igual(await aplicar(41, { veredicto: "duplicado", confianza: 0.85, explicacion: "Parece el mismo." }), "para_dueno", "duplicado con confianza justa: no se borra");
await db.exec(`update public.avisos_revision_casos set estado = 'pendiente', revisado_en = null where factura_id = 41`);
igual(await aplicar(41, { veredicto: "duplicado", confianza: 0.97, explicacion: "Es la misma factura A-1 subida dos veces." }), "borrado", "duplicado seguro: borrado");
igual([await valor(`select count(*)::int from public.facturas where id = 41`), await valor(`select facturado_en_id::int from public.facturas where id = 42`),
  await valor(`select count(*)::int from public.historial_precios`), (await caso(41)).copia],
  [0, 40, 0, true], "se borra con copia y su albarán pasa al gemelo");
igual(await aplicar(44, { veredicto: "duplicado", confianza: 0.99, explicacion: "Igual." }), "para_dueno", "duplicado con otro total: no se borra solo");
igual(await aplicar(45, { veredicto: "no_es_documento", confianza: 0.98, explicacion: "Es el menú de Nochevieja." }), "borrado", "lo que no es un documento se borra");
await db.exec(`update public.avisos_revision_config set puede_borrar = false`);
igual(await aplicar(46, { veredicto: "no_es_documento", confianza: 0.98, explicacion: "Una comanda." }), "para_dueno", "con el borrado desactivado no se borra");
// Recuperar lo borrado.
await db.query(`select public.avisos_revision_deshacer($1)`, [(await caso(41)).id]);
igual([(await factura(41)).numero_documento, (await lineasDe(41)).length, await valor(`select facturado_en_id::int from public.facturas where id = 42`),
  await valor(`select nombre_mayus from public.facturas where id = 41`)],
  ["A100", 2, 41, "HERMANOS NAREJOS S.L."], "deshacer recupera el documento, sus líneas y su albarán");
await db.query(`select public.avisos_revision_deshacer($1)`, [(await caso(45)).id]);
igual((await lineasDe(45))[0].nombre, "MENU NOCHEVIEJA", "y también el que no era un documento");

// 6. Fallos: tres intentos y se cierra ──────────────────────────────────────
await reiniciar();
await doc(50, { subtotal: 100, iva: 10, total: 110, alertas: DESCUADRE });
await db.query(`select public.avisos_revision_disparar(true)`);
for (let i = 1; i <= 3; i += 1) {
  const l = await valor(`select public.avisos_revision_lote($1, 2)`, [HOY]);
  igual([l.lote.length, (await caso(50)).intentos], [1, i], `intento ${i}`);
  await db.query(`select public.avisos_revision_fallo($1, 'Claude no contesta')`, [l.lote[0].caso_id]);
}
igual((await valor(`select public.avisos_revision_lote($1, 2)`, [HOY])).lote.length, 0, "al cuarto ya no se da");
igual([(await caso(50)).estado, /Claude no contesta/.test((await caso(50)).explicacion)], ["fallo", true], "queda como fallo con el motivo");
igual(await valor(`select public.avisos_revision_cerrar($1, null)`, [HOY]), true, "la tanda se cierra");
// Tres noches fallando: se deja.
await db.exec(`update public.avisos_revision_casos set dia = dia - 1`);
await db.exec(`insert into public.avisos_revision_casos (dia, factura_id, estado) select current_date - 10 - g, 50, 'fallo' from generate_series(1, 2) g`);
igual(await valor(`select public.avisos_revision_preparar($1)`, [HOY]), 0, "tras 3 noches de fallo no se insiste");

// 7. El disparo ──────────────────────────────────────────────────────────────
await reiniciar();
const minutos = Number(await valor(`select extract(hour from now() at time zone 'Europe/Madrid')::int * 60 + extract(minute from now() at time zone 'Europe/Madrid')::int`));
const enHora = minutos >= 270 && minutos < 480;
if (!enHora) igual(await valor(`select public.avisos_revision_disparar()`), "no_toca", "fuera de la madrugada no hace nada");
igual(await valor(`select public.avisos_revision_disparar(true)`), "nada", "sin documentos: nada que revisar");
igual(await valor(`select terminada_en is not null from public.avisos_revision_tandas where dia = $1`, [HOY]), true, "y la tanda queda cerrada");
await doc(60, { subtotal: 100, iva: 10, total: 110, alertas: DESCUADRE });
igual(await valor(`select public.avisos_revision_disparar(true)`), `llamada ${HOY}`, "con documentos llama a la función");
igual(await filas(`select url, cuerpo, secreto from public.llamadas`), [{ url: "https://x.supabase.co/functions/v1/revisar-avisos", cuerpo: { accion: "revisar", dia: HOY }, secreto: "secreto" }], "con el secreto y el día");
igual((await valor(`select public.avisos_revision_ahora()`)).documentos, 1, "«revisar ahora» dice cuántos quedan");
await db.exec(`update public.avisos_revision_config set max_documentos = 2`);
await doc(61, { subtotal: 1, iva: 0, total: 1, alertas: DESCUADRE });
await doc(62, { subtotal: 1, iva: 0, total: 1, alertas: DESCUADRE });
await db.query(`select public.avisos_revision_disparar(true)`);
igual(await valor(`select count(*)::int from public.avisos_revision_casos where dia = $1`, [HOY]), 2, "tope de documentos por noche");

// 8. Tareas programadas ─────────────────────────────────────────────────────
await aplicar(60, { veredicto: "correcto", confianza: 0.9, explicacion: "Bien." });
const estado = await valor(`select public.tareas_programadas_estado()`);
igual([estado.tareas["avisos-revision-nocturna"].existe, estado.tareas["avisos-revision-nocturna"].horario, estado.tareas["facturas-lectura-nocturna"] !== undefined],
  [true, "*/3 * * * *", true], "la tarea sale en Tareas programadas, con las de antes");
igual([estado.revision_avisos.activa, estado.revision_avisos.tanda.dia, estado.revision_avisos.tanda.total, estado.revision_avisos.tanda.correctos, estado.revision_avisos.tanda.pendientes],
  [true, HOY, 2, 1, 1], "y el resumen de la última tanda");
const antes = Number(await valor(`select n from public.recalculos`));
await db.exec(`update public.avisos_revision_casos set estado = 'fallo' where estado = 'pendiente'`);
await db.query(`select public.avisos_revision_cerrar($1, null)`, [HOY]);
igual(Number(await valor(`select n from public.recalculos`)), antes + 1, "al cerrar la tanda se recalculan los avisos del panel");

// 9. Permisos ───────────────────────────────────────────────────────────────
await db.exec(`update public.super_prueba set es = false`);
await falla(db.query(`select public.avisos_revision_ahora()`), /Solo el super admin/, "solo el super admin la lanza");
await falla(db.query(`select public.avisos_revision_resultados()`), /Solo el super admin/, "solo el super admin ve los resultados");
await falla(db.query(`select public.avisos_revision_deshacer(1)`), /Solo el super admin/, "solo el super admin deshace");
await db.exec(`update public.super_prueba set es = true`);
const puede = (rol, fn) => valor(`select has_function_privilege($1, $2, 'execute')`, [rol, fn]);
for (const fn of ["public.avisos_revision_preparar(date)", "public.avisos_revision_lote(date, integer)", "public.avisos_revision_aplicar(bigint, jsonb)",
  "public.avisos_revision_fallo(bigint, text)", "public.avisos_revision_cerrar(date, text)", "public.avisos_revision_disparar(boolean)", "public.avisos_revision_respaldo(bigint)"]) {
  igual([await puede("anon", fn), await puede("authenticated", fn), await puede("service_role", fn)], [false, false, true], `${fn}: solo el servidor`);
}
for (const fn of ["public.avisos_revision_marcar_vistos(uuid[])", "public.avisos_revision_restaurar_fila(regclass, jsonb)", "public.avisos_revision_proveedores_parecidos(text, bigint)"]) {
  igual([await puede("anon", fn), await puede("authenticated", fn)], [false, false], `${fn}: nadie desde la API`);
}
for (const fn of ["public.avisos_revision_ahora()", "public.avisos_revision_resultados(date)", "public.avisos_revision_deshacer(bigint)"]) {
  igual([await puede("anon", fn), await puede("authenticated", fn)], [false, true], `${fn}: el panel (y dentro, super admin)`);
}
for (const t of ["avisos_revision_casos", "avisos_revision_tandas", "avisos_revision_config"]) {
  igual(await valor(`select has_table_privilege('authenticated', 'public.' || $1, 'select')`, [t]), false, `${t} no se lee desde la API`);
}

// 10. Rollback ──────────────────────────────────────────────────────────────
const TAREAS_ANTES = (await db.query(`select pg_get_functiondef('public.tareas_programadas_estado()'::regprocedure) d`)).rows[0].d;
await db.exec(ROLLBACK);
igual(await valor(`select count(*)::int from cron.job where jobname = 'avisos-revision-nocturna'`), 0, "rollback: sin tarea en pg_cron");
igual(await valor(`select count(*)::int from pg_proc where proname like 'avisos_revision%'`), 0, "sin funciones");
igual(await valor(`select count(*)::int from pg_tables where tablename like 'avisos_revision%'`), 0, "sin tablas");
const sinTarea = await valor(`select public.tareas_programadas_estado()`);
igual([sinTarea.tareas["avisos-revision-nocturna"], sinTarea.revision_avisos, sinTarea.tareas["facturas-lectura-nocturna"] !== undefined], [undefined, undefined, true], "Tareas programadas vuelve a ser la de antes");
await db.exec(MIGRACION);
igual((await db.query(`select pg_get_functiondef('public.tareas_programadas_estado()'::regprocedure) d`)).rows[0].d, TAREAS_ANTES, "se puede volver a aplicar");
await db.close();

console.log(`avisos_revision_nocturna: ${comprobaciones} comprobaciones OK`);
