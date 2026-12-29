set client_encoding = 'UTF8';
-- ============================================================================
-- 20270109100000_avisos_revision_nocturna — Facturas: revisión de avisos cada madrugada (29/12/2026)
-- ----------------------------------------------------------------------------
-- Pablo (29/12/2026): «añade una tarea programada cada día de madrugada que sea revisión avisos que tire contra la
-- API, que revise los avisos y lo arregle todo». Por tarjeta: «Corregir y también borrar».
--
-- QUÉ HACE
--   Cada madrugada (desde las 04:30 de Madrid, cuando ya ha terminado la lectura de las 03:00) se prepara la TANDA
--   del día: los documentos que tienen algo que mirar. Por orden:
--     1. «avisos»    documentos sin revisar con avisos de lectura que piden revisión (los que cuenta el aviso
--                    «N documentos con avisos sin revisar», sin esperar a que cumplan 7 días);
--     2. «importe» / «proveedor»  el documento de un aviso vigente de importe inusual o de proveedor nuevo;
--     3. «duplicado» el segundo de dos documentos que repiten proveedor, tipo y número (o día y total);
--     4. «precio»    el documento de un aviso vigente de subida o bajada de precio que nadie ha comprobado.
--   La Edge Function revisar-avisos enseña a Claude cada documento ORIGINAL (foto o PDF) junto a lo guardado y Claude
--   dice: correcto · corregir (con las correcciones) · duplicado · no_es_documento · incompleto · ilegible.
--   avisos_revision_aplicar() hace lo que toca, SIEMPRE con copia de lo que había (respaldo):
--     · correcto: el documento queda revisado y sus avisos de importe inusual / proveedor nuevo, vistos;
--     · corregir: cambia cabecera y líneas; solo se queda si después el documento cuadra (los mismos avisos de
--       descuadre que usa el panel); si no cuadra, se deshace y queda «para el dueño» con la explicación;
--     · duplicado / no_es_documento: se borra (confianza ≥ 0,90; el duplicado, solo si su gemelo sigue existiendo y
--       tiene el mismo total). La copia permite recuperarlo con avisos_revision_deshacer();
--     · incompleto, ilegible o poca confianza: no toca nada; queda «para el dueño» y no se vuelve a mirar hasta
--       que alguien cambie el documento.
--   Si Claude o la descarga fallan, el documento se reintenta hasta 3 veces en la misma tanda.
--   Tope de documentos por noche: avisos_revision_config.max_documentos (40). Interruptor: .activa.
--   Tareas programadas: tarea «avisos-revision-nocturna» y el resumen de la última tanda.
--   El super admin puede lanzarla ya (avisos_revision_ahora), ver lo que hizo (avisos_revision_resultados) y
--   deshacer un caso (avisos_revision_deshacer).
--
-- CÓMO SE APLICA: en PRODUCCIÓN (haqmmdfdzzatdnrrcgez), pegada en el SQL Editor. Idempotente.
-- Tiene que terminar en «avisos_revision_nocturna: aplicada». Después hay que desplegar la función revisar-avisos.
-- Sin la función desplegada la tarea llama y no pasa nada (los casos quedan pendientes y se cierran como fallo).
-- Deshacer: supabase/rollbacks/20270109100000_avisos_revision_nocturna_ROLLBACK.sql
-- Pruebas:  npm run test:avisos-revision:db (PGlite)
-- ============================================================================
begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.facturas') is null or to_regclass('public.productos_factura') is null
     or to_regclass('public.notificaciones_dashboard') is null or to_regclass('public.facturas_alertas_silencios') is null then
    raise exception 'avisos_revision_nocturna: faltan facturas, productos_factura, notificaciones_dashboard o facturas_alertas_silencios. No se ha cambiado nada.';
  end if;
  if to_regprocedure('public.facturas_aviso_pide_revision(text, bigint, jsonb, numeric, bigint)') is null then
    raise exception 'avisos_revision_nocturna: falta facturas_aviso_pide_revision (20270108100000). No se ha cambiado nada.';
  end if;
  if to_regprocedure('public.recalcular_alertas_factura(bigint)') is null
     or to_regprocedure('public.is_super_admin(uuid)') is null then
    raise exception 'avisos_revision_nocturna: falta recalcular_alertas_factura(bigint) o is_super_admin(uuid). No se ha cambiado nada.';
  end if;
end;
$$;

-- ─── 1. Tablas ──────────────────────────────────────────────────────────────
create table if not exists public.avisos_revision_config (
  id               boolean primary key default true check (id),
  activa           boolean not null default true,
  max_documentos   integer not null default 40 check (max_documentos between 1 and 300),
  confianza_minima numeric(3, 2) not null default 0.80 check (confianza_minima between 0.5 and 1),
  confianza_borrar numeric(3, 2) not null default 0.90 check (confianza_borrar between 0.5 and 1),
  puede_borrar     boolean not null default true,
  actualizado_en   timestamptz not null default now()
);
comment on table public.avisos_revision_config is
  'Una fila. Revisión de avisos de madrugada (20270109100000): activa, tope de documentos por noche, confianza mínima de Claude para corregir y para borrar, y si puede borrar.';
insert into public.avisos_revision_config (id) values (true) on conflict (id) do nothing;

create table if not exists public.avisos_revision_tandas (
  dia            date primary key,
  iniciada_en    timestamptz not null default now(),
  ultimo_intento timestamptz,
  terminada_en   timestamptz,
  total          integer not null default 0,
  error          text
);
comment on table public.avisos_revision_tandas is
  'Revisión de avisos de madrugada (20270109100000): una fila por día de Madrid. ultimo_intento es el latido de la función.';

create table if not exists public.avisos_revision_casos (
  id            bigint generated always as identity primary key,
  dia           date not null,
  factura_id    bigint not null,
  motivos       text[] not null default '{}',
  avisos        uuid[] not null default '{}',
  gemelo_id     bigint,
  documento     jsonb not null default '{}'::jsonb,
  estado        text not null default 'pendiente'
                check (estado in ('pendiente', 'correcto', 'corregido', 'borrado', 'para_dueno', 'fallo')),
  veredicto     text,
  explicacion   text,
  confianza     numeric(3, 2),
  cambios       jsonb,
  respaldo      jsonb,
  modelo        text,
  intentos      smallint not null default 0,
  reclamado_en  timestamptz,
  error         text,
  creado_en     timestamptz not null default now(),
  revisado_en   timestamptz,
  deshecho_en   timestamptz,
  deshecho_por  uuid,
  unique (dia, factura_id)
);
comment on table public.avisos_revision_casos is
  'Revisión de avisos de madrugada (20270109100000): un documento revisado por Claude en una tanda. respaldo = cabecera y líneas de antes de tocarlo (o el documento entero si se borró).';
create index if not exists avisos_revision_casos_factura_idx on public.avisos_revision_casos (factura_id, revisado_en desc);
create index if not exists avisos_revision_casos_pendientes_idx on public.avisos_revision_casos (dia) where estado = 'pendiente';

alter table public.avisos_revision_config enable row level security;
alter table public.avisos_revision_tandas enable row level security;
alter table public.avisos_revision_casos enable row level security;
revoke all on public.avisos_revision_config, public.avisos_revision_tandas, public.avisos_revision_casos from public, anon, authenticated;
grant select, insert, update, delete on public.avisos_revision_config, public.avisos_revision_tandas, public.avisos_revision_casos to service_role;

-- ─── 2. Copia de un documento (cabecera y líneas, sin los embeddings) ───────
create or replace function public.avisos_revision_respaldo(p_factura_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'factura', (select to_jsonb(f) - 'embedding' - 'embedding_observaciones' from public.facturas f where f.id = p_factura_id),
    'lineas', coalesce((select jsonb_agg(to_jsonb(pf) - 'embedding' order by pf.orden nulls last, pf.id)
                          from public.productos_factura pf where pf.factura_id = p_factura_id), '[]'::jsonb),
    'albaranes', coalesce((select jsonb_agg(a.id order by a.id) from public.facturas a where a.facturado_en_id = p_factura_id), '[]'::jsonb))
$$;
revoke all on function public.avisos_revision_respaldo(bigint) from public, anon, authenticated;
grant execute on function public.avisos_revision_respaldo(bigint) to service_role;

-- Vuelve a insertar una fila guardada con to_jsonb (sin las columnas generadas).
create or replace function public.avisos_revision_restaurar_fila(p_tabla regclass, p_fila jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_cols
    from pg_attribute a
   where a.attrelid = p_tabla and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
     and p_fila ? a.attname;
  if v_cols is null then
    raise exception 'avisos_revision_restaurar_fila: la copia no tiene columnas de %', p_tabla;
  end if;
  execute format('insert into %s (%s) overriding system value select %s from jsonb_populate_record(null::%s, $1)',
                 p_tabla, v_cols, v_cols, p_tabla) using p_fila;
end;
$$;
revoke all on function public.avisos_revision_restaurar_fila(regclass, jsonb) from public, anon, authenticated;

-- ─── 3. La tanda del día: qué documentos hay que mirar ──────────────────────
create or replace function public.avisos_revision_preparar(p_dia date)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_max integer := coalesce((select c.max_documentos from public.avisos_revision_config c limit 1), 40);
  v_ya  integer;
  v_n   integer;
begin
  select count(*) into v_ya from public.avisos_revision_casos where dia = p_dia;
  if v_ya >= v_max then
    return 0;
  end if;

  with dnum as (
    select fa.id, fa.fecha, fa.total, fa.tipo::text as tipo,
           coalesce(fa.proveedor_id::text, 'n:' || coalesce(nullif(fa.proveedor_normalizado::text, ''), lower(fa.proveedor::text), '?')) as prov_k,
           nullif(regexp_replace(upper(coalesce(fa.numero_documento, '')), '[^A-Z0-9]', '', 'g'), '') as num
      from public.facturas fa
     where not (fa.tipo = 'albaran' and fa.facturado_en_id is not null)
       and fa.fecha > p_dia - 400
  ),
  dup as (
    select b.id as factura_id, min(a.id) as gemelo_id
      from dnum a
      join dnum b on b.prov_k = a.prov_k and b.tipo = a.tipo and b.id > a.id
     where (a.num is not null and a.num = b.num and length(a.num) >= 3 and a.num not like 'SN%')
        or ((a.num is null or b.num is null) and a.fecha = b.fecha and a.total = b.total and coalesce(a.total, 0) <> 0)
     group by b.id
  ),
  vigentes as (
    select n.id, n.tipo, (n.datos ->> 'factura_id')::bigint as factura_id
      from public.notificaciones_dashboard n
     where n.tipo in ('facturas_importe_inusual', 'facturas_proveedor_nuevo', 'facturas_precio_sube', 'facturas_precio_baja')
       and not coalesce(n.leida, false)
       and (n.caduca_en is null or n.caduca_en > now())
       and coalesce(n.datos ->> 'factura_id', '') ~ '^[0-9]+$'
  ),
  motivos as (
    select fa.id as factura_id, 'avisos'::text as motivo, 1 as orden, null::uuid as aviso, null::bigint as gemelo_id
      from public.facturas fa
     where not coalesce(fa.verificada, false)
       and public.facturas_aviso_pide_revision(fa.tipo::text, fa.facturado_en_id, fa.alertas_validacion, fa.total, fa.proveedor_id)
    union all
    select v.factura_id, case v.tipo when 'facturas_importe_inusual' then 'importe' else 'proveedor' end, 2, v.id, null
      from vigentes v where v.tipo in ('facturas_importe_inusual', 'facturas_proveedor_nuevo')
    union all
    select d.factura_id, 'duplicado', 3, null, d.gemelo_id from dup d
    union all
    -- Un precio solo se comprueba si nadie ha revisado ese documento a mano.
    select v.factura_id, 'precio', 4, v.id, null
      from vigentes v
      join public.facturas fa on fa.id = v.factura_id
     where v.tipo in ('facturas_precio_sube', 'facturas_precio_baja')
       and fa.verificacion_origen is distinct from 'manual'
  ),
  docs as (
    select m.factura_id,
           array_agg(distinct m.motivo) as motivos,
           coalesce(array_agg(distinct m.aviso) filter (where m.aviso is not null), '{}') as avisos,
           max(m.gemelo_id) as gemelo_id,
           min(m.orden) as orden
      from motivos m
     group by m.factura_id
  ),
  elegidos as (
    select d.*, fa.tipo, fa.proveedor, fa.numero_documento, fa.fecha, fa.total
      from docs d
      join public.facturas fa on fa.id = d.factura_id
     -- Ya mirado y sin cambios desde entonces: no se paga otra vez por lo mismo.
     where not exists (
             select 1 from public.avisos_revision_casos c
              where c.factura_id = d.factura_id
                and c.estado in ('correcto', 'corregido', 'para_dueno')
                and c.deshecho_en is null
                and c.revisado_en > coalesce(fa.updated_at, fa.created_at, '-infinity'::timestamptz) - interval '2 minutes'
                and c.motivos @> d.motivos)
       -- Tres noches fallando (no se puede descargar, formato que Claude no lee…): se deja.
       and (select count(*) from public.avisos_revision_casos c
             where c.factura_id = d.factura_id and c.estado = 'fallo' and c.creado_en > now() - interval '30 days') < 3
     order by d.orden, d.factura_id desc
     limit greatest(v_max - v_ya, 0)
  )
  insert into public.avisos_revision_casos (dia, factura_id, motivos, avisos, gemelo_id, documento)
  select p_dia, e.factura_id, e.motivos, e.avisos, e.gemelo_id,
         jsonb_build_object('tipo', e.tipo, 'proveedor', e.proveedor, 'numero', e.numero_documento, 'fecha', e.fecha, 'total', e.total)
    from elegidos e
  on conflict (dia, factura_id) do nothing;
  get diagnostics v_n = row_count;

  update public.avisos_revision_tandas t
     set total = (select count(*) from public.avisos_revision_casos c where c.dia = p_dia)
   where t.dia = p_dia;
  return v_n;
end;
$$;
revoke all on function public.avisos_revision_preparar(date) from public, anon, authenticated;
grant execute on function public.avisos_revision_preparar(date) to service_role;

-- Proveedores de la ficha con un nombre parecido (pg_trgm si está; si no, por palabras): «Hermanos Navarro» ↔ «Hermanos Narejos».
create or replace function public.avisos_revision_proveedores_parecidos(p_nombre text, p_excluir bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_res jsonb;
begin
  if coalesce(btrim(p_nombre), '') = '' then
    return '[]'::jsonb;
  end if;
  if to_regprocedure('extensions.similarity(text, text)') is not null then
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'nombre', z.nombre, 'cif', z.cif) order by z.s desc, z.id), '[]'::jsonb)
        from (select p.id, p.nombre, p.cif, extensions.similarity(lower(p.nombre), lower($1)) as s
                from public.proveedores p
               where p.id is distinct from $2
                 and extensions.similarity(lower(p.nombre), lower($1)) >= 0.3
               order by s desc, p.id
               limit 12) z $q$
      into v_res using p_nombre, p_excluir;
  else
    select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'nombre', z.nombre, 'cif', z.cif) order by z.nombre, z.id), '[]'::jsonb)
      into v_res
      from (select p.id, p.nombre, p.cif
              from public.proveedores p
             where p.id is distinct from p_excluir
               and exists (select 1 from regexp_split_to_table(lower(p_nombre), '[^a-z0-9áéíóúüñ]+') t
                            where length(t) >= 5 and lower(p.nombre) like '%' || t || '%')
             order by p.nombre, p.id
             limit 12) z;
  end if;
  return v_res;
end;
$$;
revoke all on function public.avisos_revision_proveedores_parecidos(text, bigint) from public, anon, authenticated;

-- ─── 4. El lote que pide la función: casos pendientes con todo lo del documento ──
create or replace function public.avisos_revision_lote(p_dia date, p_limite integer default 2)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ids bigint[];
  v_res jsonb;
begin
  -- Tres intentos sin conseguirlo: fallo (la noche siguiente se vuelve a probar, hasta 3 noches).
  update public.avisos_revision_casos
     set estado = 'fallo', revisado_en = now(),
         explicacion = 'No se ha podido revisar: ' || coalesce(nullif(btrim(error), ''), 'la revisión no ha contestado.')
   where dia = p_dia and estado = 'pendiente' and intentos >= 3
     and (reclamado_en is null or reclamado_en < now() - interval '5 minutes');

  with libres as (
    select c.id from public.avisos_revision_casos c
     where c.dia = p_dia and c.estado = 'pendiente'
       and (c.reclamado_en is null or c.reclamado_en < now() - interval '5 minutes')
     order by c.intentos, c.id
     limit greatest(1, least(coalesce(p_limite, 2), 10))
     for update skip locked
  ), tomados as (
    update public.avisos_revision_casos c
       set reclamado_en = now(), intentos = c.intentos + 1
      from libres l where c.id = l.id
    returning c.id
  )
  select array_agg(id) into v_ids from tomados;

  update public.avisos_revision_tandas set ultimo_intento = now() where dia = p_dia;

  select coalesce(jsonb_agg(jsonb_build_object(
           'caso_id', c.id,
           'factura_id', c.factura_id,
           'motivos', to_jsonb(c.motivos),
           'existe', fa.id is not null,
           'cabecera', case when fa.id is null then null else jsonb_build_object(
              'tipo', fa.tipo, 'proveedor', fa.proveedor, 'proveedor_id', fa.proveedor_id, 'cif', fa.cif,
              'numero_documento', fa.numero_documento, 'fecha', fa.fecha,
              'subtotal', fa.subtotal, 'iva', fa.iva, 'retencion_irpf', fa.retencion_irpf, 'total', fa.total,
              'paginas', fa.paginas, 'observaciones', left(fa.observaciones, 600),
              'verificada', coalesce(fa.verificada, false)) end,
           'alertas', case when jsonb_typeof(fa.alertas_validacion) = 'array' then
              (select jsonb_agg(jsonb_build_object('codigo', a ->> 'codigo', 'mensaje', left(a ->> 'mensaje', 400)))
                 from jsonb_array_elements(fa.alertas_validacion) a) end,
           'lineas', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'id', pf.id, 'nombre', pf.nombre, 'cantidad', pf.cantidad, 'unidad', pf.unidad,
                       'precio_unitario', pf.precio_unitario, 'descuento_pct', pf.descuento_pct,
                       'total', pf.total, 'iva_pct', pf.iva_pct, 'pagina', pf.pagina) order by pf.orden nulls last, pf.id)
                from public.productos_factura pf where pf.factura_id = fa.id), '[]'::jsonb),
           'avisos', coalesce((
              select jsonb_agg(jsonb_build_object('tipo', n.tipo, 'titulo', n.titulo, 'mensaje', left(n.mensaje, 500)))
                from public.notificaciones_dashboard n where n.id = any (c.avisos)), '[]'::jsonb),
           'gemelo', (select jsonb_build_object(
                         'id', g.id, 'tipo', g.tipo, 'proveedor', g.proveedor, 'numero_documento', g.numero_documento,
                         'fecha', g.fecha, 'subtotal', g.subtotal, 'iva', g.iva, 'total', g.total,
                         'verificada', coalesce(g.verificada, false),
                         'lineas', coalesce((select jsonb_agg(jsonb_build_object(
                                      'nombre', pf.nombre, 'cantidad', pf.cantidad, 'precio_unitario', pf.precio_unitario, 'total', pf.total)
                                      order by pf.orden nulls last, pf.id)
                                    from public.productos_factura pf where pf.factura_id = g.id), '[]'::jsonb))
                        from public.facturas g where g.id = c.gemelo_id),
           -- Proveedores de nombre parecido, por si el nombre está mal leído.
           'proveedores_parecidos', case when fa.id is null then '[]'::jsonb
                                         else public.avisos_revision_proveedores_parecidos(fa.proveedor, fa.proveedor_id) end,
           'original', case when fa.id is null then null else jsonb_build_object(
              'drive_url', fa.drive_url,
              'archivo_path', fa.archivo_path,
              'paginas', case when fa.ocr_trabajo_id is null or to_regclass('public.ocr_trabajo_paginas') is null then '[]'::jsonb else coalesce((
                 select jsonb_agg(jsonb_build_object('numero', pg.numero, 'path', pg.storage_path, 'mime', pg.mime, 'bytes', pg.bytes) order by pg.numero)
                   from public.ocr_trabajo_paginas pg
                  where pg.trabajo_id = fa.ocr_trabajo_id and pg.pieza = 'pagina'
                    and exists (select 1 from storage.objects o where o.bucket_id = 'facturas-originales' and o.name = pg.storage_path)), '[]'::jsonb) end) end
         ) order by c.id), '[]'::jsonb)
    into v_res
    from public.avisos_revision_casos c
    left join public.facturas fa on fa.id = c.factura_id
   where c.id = any (coalesce(v_ids, '{}'));

  return jsonb_build_object(
    'dia', p_dia,
    'pendientes', (select count(*) from public.avisos_revision_casos where dia = p_dia and estado = 'pendiente'),
    'lote', v_res);
end;
$$;
revoke all on function public.avisos_revision_lote(date, integer) from public, anon, authenticated;
grant execute on function public.avisos_revision_lote(date, integer) to service_role;

-- Un caso que no se ha podido revisar (Claude no contesta, no se descarga el original…): vuelve a la cola.
create or replace function public.avisos_revision_fallo(p_caso_id bigint, p_error text)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.avisos_revision_casos
     set error = left(coalesce(p_error, ''), 1000), reclamado_en = null
   where id = p_caso_id and estado = 'pendiente';
$$;
revoke all on function public.avisos_revision_fallo(bigint, text) from public, anon, authenticated;
grant execute on function public.avisos_revision_fallo(bigint, text) to service_role;

-- ─── 5. Aplicar el veredicto de Claude ──────────────────────────────────────
-- Los avisos de «comprueba que esté bien leído» quedan vistos (como el botón «Visto» del panel).
create or replace function public.avisos_revision_marcar_vistos(p_avisos uuid[])
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  n public.notificaciones_dashboard%rowtype;
  v integer := 0;
begin
  for n in
    select * from public.notificaciones_dashboard x
     where x.id = any (coalesce(p_avisos, '{}'))
       and x.tipo in ('facturas_importe_inusual', 'facturas_proveedor_nuevo')
       and (x.caduca_en is null or x.caduca_en > now())
  loop
    if n.clave is not null then
      insert into public.facturas_alertas_silencios (tipo, clave, creado_por) values (n.tipo, n.clave, null);
    end if;
    update public.notificaciones_dashboard set caduca_en = now(), leida = true where id = n.id;
    v := v + 1;
  end loop;
  return v;
end;
$$;
revoke all on function public.avisos_revision_marcar_vistos(uuid[]) from public, anon, authenticated;

create or replace function public.avisos_revision_aplicar(p_caso_id bigint, p_resultado jsonb)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c          public.avisos_revision_casos%rowtype;
  f          public.facturas%rowtype;
  g          public.facturas%rowtype;
  cfg        public.avisos_revision_config%rowtype;
  r          jsonb := coalesce(p_resultado, '{}'::jsonb);
  v_ver      text := coalesce(r ->> 'veredicto', '');
  v_conf     numeric := least(1, greatest(0, coalesce(nullif(r ->> 'confianza', '')::numeric, 0)));
  v_expl     text := left(coalesce(nullif(btrim(r ->> 'explicacion'), ''), 'Sin explicación.'), 1500);
  v_cab      jsonb := case when jsonb_typeof(r -> 'cabecera') = 'object' then r -> 'cabecera' else '{}'::jsonb end;
  v_lineas   jsonb := case when jsonb_typeof(r -> 'lineas') = 'array' then r -> 'lineas' else '[]'::jsonb end;
  v_respaldo jsonb;
  v_estado   text;
  v_cambios  jsonb := null;
  v_malos    text;
  v_prov     record;
  l          jsonb;
  v_id       bigint;
  v_tocadas  integer := 0;
  c_descuadres constant text[] := array['descuadre_cabecera', 'descuadre_linea', 'iva_incoherente', 'subtotal_ausente', 'total_ausente'];
begin
  select * into c from public.avisos_revision_casos where id = p_caso_id for update;
  if not found or c.estado <> 'pendiente' then
    return null;
  end if;
  select * into cfg from public.avisos_revision_config limit 1;
  select * into f from public.facturas where id = c.factura_id for update;

  if f.id is null then
    v_estado := 'correcto';
    v_expl := 'El documento ya no existe: no hay nada que revisar.';
  elsif v_ver not in ('correcto', 'corregir', 'duplicado', 'no_es_documento', 'incompleto', 'ilegible') then
    v_estado := 'para_dueno';
    v_expl := 'La revisión no ha dado un veredicto claro. ' || v_expl;
  elsif v_ver in ('incompleto', 'ilegible') or v_conf < coalesce(cfg.confianza_minima, 0.8) then
    v_estado := 'para_dueno';
  elsif v_ver = 'correcto' then
    if not coalesce(f.verificada, false) or f.verificacion_origen is distinct from 'manual' then
      v_respaldo := public.avisos_revision_respaldo(f.id);
      update public.facturas set verificada = true, verificacion_origen = 'manual' where id = f.id;
    end if;
    perform public.avisos_revision_marcar_vistos(c.avisos);
    v_estado := 'correcto';

  elsif v_ver = 'corregir' then
    v_respaldo := public.avisos_revision_respaldo(f.id);
    begin
      -- Cabecera: solo estos campos, y solo los que Claude trae con valor.
      update public.facturas set
             numero_documento = coalesce(nullif(btrim(v_cab ->> 'numero_documento'), ''), numero_documento),
             fecha            = coalesce(nullif(v_cab ->> 'fecha', '')::date, fecha),
             subtotal         = coalesce(nullif(v_cab ->> 'subtotal', '')::numeric, subtotal),
             iva              = coalesce(nullif(v_cab ->> 'iva', '')::numeric, iva),
             retencion_irpf   = coalesce(nullif(v_cab ->> 'retencion_irpf', '')::numeric, retencion_irpf),
             total            = coalesce(nullif(v_cab ->> 'total', '')::numeric, total)
       where id = f.id;
      -- Proveedor: solo uno que ya exista en la ficha de proveedores.
      if coalesce(v_cab ->> 'proveedor_id', '') ~ '^[0-9]+$' then
        select p.id, p.nombre, p.cif into v_prov from public.proveedores p where p.id = (v_cab ->> 'proveedor_id')::bigint;
        if v_prov.id is null then
          raise exception 'el proveedor % no existe', v_cab ->> 'proveedor_id';
        end if;
        if v_prov.id is distinct from f.proveedor_id then
          update public.facturas set proveedor_id = v_prov.id, proveedor = v_prov.nombre, cif = coalesce(v_prov.cif, cif) where id = f.id;
        end if;
      end if;

      for l in select * from jsonb_array_elements(v_lineas) loop
        v_id := case when coalesce(l ->> 'id', '') ~ '^[0-9]+$' then (l ->> 'id')::bigint end;
        if l ->> 'accion' = 'borrar' then
          if v_id is null then raise exception 'línea a borrar sin id'; end if;
          delete from public.productos_factura where id = v_id and factura_id = f.id;
          if not found then raise exception 'la línea % no es de este documento', v_id; end if;
        elsif l ->> 'accion' = 'cambiar' then
          if v_id is null then raise exception 'línea a cambiar sin id'; end if;
          update public.productos_factura set
                 producto_id     = case when nullif(btrim(l ->> 'nombre'), '') is not null and btrim(l ->> 'nombre') <> nombre then null else producto_id end,
                 nombre          = coalesce(nullif(btrim(l ->> 'nombre'), ''), nombre),
                 cantidad        = coalesce(nullif(l ->> 'cantidad', '')::numeric, cantidad),
                 unidad          = coalesce(nullif(btrim(l ->> 'unidad'), ''), unidad),
                 precio_unitario = coalesce(nullif(l ->> 'precio_unitario', '')::numeric, precio_unitario),
                 total           = coalesce(nullif(l ->> 'total', '')::numeric, total),
                 iva_pct         = coalesce(nullif(l ->> 'iva_pct', '')::numeric, iva_pct)
           where id = v_id and factura_id = f.id;
          if not found then raise exception 'la línea % no es de este documento', v_id; end if;
        elsif l ->> 'accion' = 'nueva' then
          if nullif(btrim(l ->> 'nombre'), '') is null or nullif(l ->> 'total', '') is null then
            raise exception 'línea nueva sin nombre o sin importe';
          end if;
          insert into public.productos_factura (factura_id, nombre, cantidad, unidad, precio_unitario, total, iva_pct, pagina, orden)
          values (f.id, btrim(l ->> 'nombre'), coalesce(nullif(l ->> 'cantidad', '')::numeric, 1),
                  coalesce(nullif(btrim(l ->> 'unidad'), ''), 'ud'), nullif(l ->> 'precio_unitario', '')::numeric,
                  (l ->> 'total')::numeric, nullif(l ->> 'iva_pct', '')::numeric, 1,
                  (select coalesce(max(orden), -1) + 1 from public.productos_factura where factura_id = f.id));
        else
          raise exception 'acción de línea desconocida: %', coalesce(l ->> 'accion', '(vacía)');
        end if;
        v_tocadas := v_tocadas + 1;
      end loop;

      perform public.recalcular_alertas_factura(f.id);
      -- Solo vale si después cuadra: los mismos avisos de descuadre que enseña el panel.
      select string_agg(distinct a ->> 'codigo', ', ') into v_malos
        from public.facturas x, jsonb_array_elements(case when jsonb_typeof(x.alertas_validacion) = 'array' then x.alertas_validacion else '[]'::jsonb end) a
       where x.id = f.id and (a ->> 'codigo') = any (c_descuadres)
         and not (x.tipo = 'albaran' and (a ->> 'codigo') in ('subtotal_ausente', 'total_ausente'));
      if v_malos is not null then
        raise exception 'con la corrección el documento sigue sin cuadrar (%)', v_malos;
      end if;
      update public.facturas set verificada = true, verificacion_origen = 'manual' where id = f.id;
      v_estado := 'corregido';
      v_cambios := jsonb_build_object('cabecera', jsonb_strip_nulls(v_cab), 'lineas', v_lineas);
    exception when others then
      -- Todo lo de este bloque se deshace solo: el documento queda como estaba.
      v_estado := 'para_dueno';
      v_cambios := jsonb_build_object('propuesta', jsonb_build_object('cabecera', jsonb_strip_nulls(v_cab), 'lineas', v_lineas));
      v_expl := left('No se ha aplicado la corrección propuesta: ' || sqlerrm || '. ' || v_expl, 1500);
      v_respaldo := null;
    end;
    if v_estado = 'corregido' then
      perform public.avisos_revision_marcar_vistos(c.avisos);
    end if;

  else -- duplicado · no_es_documento
    if v_ver = 'duplicado' then
      select * into g from public.facturas where id = c.gemelo_id;
    end if;
    if not coalesce(cfg.puede_borrar, false) then
      v_estado := 'para_dueno';
      v_expl := 'Habría que borrarlo, pero el borrado automático está desactivado. ' || v_expl;
    elsif v_conf < coalesce(cfg.confianza_borrar, 0.9) then
      v_estado := 'para_dueno';
      v_expl := 'Parece que sobra, pero no con la seguridad suficiente para borrarlo solo. ' || v_expl;
    elsif v_ver = 'duplicado' and (g.id is null or abs(coalesce(g.total, 0) - coalesce(f.total, 0)) > 0.02) then
      v_estado := 'para_dueno';
      v_expl := 'Se parece a otro documento, pero no tienen el mismo total: no se borra solo. ' || v_expl;
    elsif v_ver = 'no_es_documento' and exists (select 1 from public.facturas a where a.facturado_en_id = f.id) then
      v_estado := 'para_dueno';
      v_expl := 'No parece una factura, pero tiene albaranes unidos: no se borra solo. ' || v_expl;
    else
      v_respaldo := public.avisos_revision_respaldo(f.id);
      if v_ver = 'duplicado' then
        -- Los albaranes unidos al que se borra pasan a su gemelo.
        update public.facturas set facturado_en_id = g.id where facturado_en_id = f.id and id <> g.id;
      end if;
      if to_regclass('public.historial_precios') is not null then
        execute 'delete from public.historial_precios where factura_id = $1' using f.id;
      end if;
      delete from public.facturas where id = f.id;
      v_estado := 'borrado';
      v_cambios := jsonb_build_object('borrado', true, 'gemelo_id', g.id);
    end if;
  end if;

  update public.avisos_revision_casos
     set estado = v_estado, veredicto = nullif(v_ver, ''), explicacion = v_expl, confianza = v_conf,
         cambios = v_cambios, respaldo = v_respaldo, modelo = left(r ->> 'modelo', 80),
         revisado_en = now(), reclamado_en = null, error = null
   where id = c.id;
  update public.avisos_revision_tandas set ultimo_intento = now() where dia = c.dia;
  return v_estado;
end;
$$;
comment on function public.avisos_revision_aplicar(bigint, jsonb) is
  'Revisión de avisos de madrugada (20270109100000): aplica el veredicto de Claude sobre un caso, con copia de lo que había. Una corrección solo se queda si el documento cuadra después. Solo service_role.';
revoke all on function public.avisos_revision_aplicar(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.avisos_revision_aplicar(bigint, jsonb) to service_role;

-- Cierra la tanda cuando no queda nada pendiente y recalcula los avisos del panel.
create or replace function public.avisos_revision_cerrar(p_dia date, p_error text default null)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_quedan integer;
begin
  select count(*) into v_quedan from public.avisos_revision_casos where dia = p_dia and estado = 'pendiente';
  update public.avisos_revision_tandas
     set error = nullif(left(coalesce(p_error, ''), 1000), ''),
         ultimo_intento = case when v_quedan = 0 then ultimo_intento else now() end,
         terminada_en = case when v_quedan = 0 then coalesce(terminada_en, now()) else null end,
         total = (select count(*) from public.avisos_revision_casos c where c.dia = p_dia)
   where dia = p_dia;
  if v_quedan = 0
     and exists (select 1 from public.avisos_revision_casos where dia = p_dia and estado in ('correcto', 'corregido', 'borrado'))
     and to_regprocedure('public.facturas_generar_alertas()') is not null then
    begin
      execute 'select public.facturas_generar_alertas()';
    exception when others then
      raise warning 'avisos_revision_cerrar: no se han podido recalcular los avisos: %', sqlerrm;
    end;
  end if;
  return v_quedan = 0;
end;
$$;
revoke all on function public.avisos_revision_cerrar(date, text) from public, anon, authenticated;
grant execute on function public.avisos_revision_cerrar(date, text) to service_role;

-- ─── 6. Disparo: cada 3 minutos, de 04:30 a 07:59 de Madrid ─────────────────
-- Devuelve qué ha hecho: no_toca · desactivada · esperando_lectura · hecho · en_curso · nada · sin_vault · llamada.
create or replace function public.avisos_revision_disparar(p_forzar boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ahora   timestamp := now() at time zone 'Europe/Madrid';
  v_dia     date := v_ahora::date;
  v_min     integer := extract(hour from v_ahora)::int * 60 + extract(minute from v_ahora)::int;
  v_forzar  boolean := coalesce(p_forzar, false);
  t         public.avisos_revision_tandas%rowtype;
  v_url     text;
  v_secreto text;
begin
  if not v_forzar then
    if v_min < 270 or v_min >= 480 then return 'no_toca'; end if;
    if not coalesce((select c.activa from public.avisos_revision_config c limit 1), true) then return 'desactivada'; end if;
    -- Hasta las 06:00 se espera a que acabe la lectura de facturas de las 03:00 (de uno en uno, sin cargar la base).
    if v_min < 360 and to_regclass('public.ocr_trabajos') is not null then
      if exists (select 1 from public.ocr_trabajos o
                  where o.estado in ('pendiente', 'pagina1', 'paginas', 'consolidando')
                     or (o.estado in ('programado', 'revisando') and o.nocturna_dia is not null)) then
        return 'esperando_lectura';
      end if;
    end if;
  end if;

  select * into t from public.avisos_revision_tandas where dia = v_dia;
  if not v_forzar then
    if t.terminada_en is not null then return 'hecho'; end if;
    if t.ultimo_intento is not null and t.ultimo_intento > now() - interval '4 minutes' then return 'en_curso'; end if;
  end if;

  if t.dia is null then
    insert into public.avisos_revision_tandas (dia) values (v_dia) on conflict (dia) do nothing;
    perform public.avisos_revision_preparar(v_dia);
  elsif v_forzar then
    update public.avisos_revision_tandas set terminada_en = null where dia = v_dia;
    perform public.avisos_revision_preparar(v_dia);
  end if;

  if not exists (select 1 from public.avisos_revision_casos where dia = v_dia and estado = 'pendiente') then
    perform public.avisos_revision_cerrar(v_dia, null);
    return 'nada';
  end if;

  if to_regclass('vault.decrypted_secrets') is null or not exists (select 1 from pg_namespace where nspname = 'net') then
    return 'sin_vault';
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''project_url'' limit 1' into v_url;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''ocr_trabajos_secret'' limit 1' into v_secreto;
  if coalesce(v_url, '') = '' or coalesce(v_secreto, '') = '' then
    return 'sin_vault';
  end if;

  update public.avisos_revision_tandas set ultimo_intento = now() where dia = v_dia;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 20000)'
    using rtrim(v_url, '/') || '/functions/v1/revisar-avisos',
          jsonb_build_object('Content-Type', 'application/json', 'x-ocr-secret', v_secreto),
          jsonb_build_object('accion', 'revisar', 'dia', v_dia::text);
  return 'llamada ' || v_dia::text;
end;
$$;
revoke all on function public.avisos_revision_disparar(boolean) from public, anon, authenticated;
grant execute on function public.avisos_revision_disparar(boolean) to service_role;

-- ─── 7. Lo que usa el panel (solo super admin) ──────────────────────────────
create or replace function public.avisos_revision_ahora()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res text;
  v_dia date := (now() at time zone 'Europe/Madrid')::date;
begin
  if not coalesce(public.is_super_admin(auth.uid()), false) then
    raise exception 'Solo el super admin puede lanzar la revisión de avisos.' using errcode = '42501';
  end if;
  v_res := public.avisos_revision_disparar(true);
  return jsonb_build_object('ok', true, 'resultado', v_res,
    'documentos', (select count(*) from public.avisos_revision_casos where dia = v_dia and estado = 'pendiente'));
end;
$$;
revoke all on function public.avisos_revision_ahora() from public, anon;
grant execute on function public.avisos_revision_ahora() to authenticated, service_role;

create or replace function public.avisos_revision_resultados(p_dia date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_dia date := coalesce(p_dia, (select max(dia) from public.avisos_revision_tandas));
begin
  if not coalesce(public.is_super_admin(auth.uid()), false) then
    raise exception 'Solo el super admin puede ver la revisión de avisos.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'dia', v_dia,
    'casos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'factura_id', c.factura_id, 'motivos', to_jsonb(c.motivos), 'documento', c.documento,
               'estado', c.estado, 'veredicto', c.veredicto, 'explicacion', c.explicacion, 'confianza', c.confianza,
               'revisado_en', c.revisado_en, 'deshecho_en', c.deshecho_en,
               'se_puede_deshacer', c.respaldo is not null and c.deshecho_en is null and c.estado in ('correcto', 'corregido', 'borrado'))
             order by case c.estado when 'para_dueno' then 0 when 'fallo' then 1 when 'borrado' then 2 when 'corregido' then 3 else 4 end, c.id)
        from public.avisos_revision_casos c where c.dia = v_dia), '[]'::jsonb));
end;
$$;
revoke all on function public.avisos_revision_resultados(date) from public, anon;
grant execute on function public.avisos_revision_resultados(date) to authenticated, service_role;

-- Deja el documento como estaba antes de la revisión (o lo recupera, si se borró).
create or replace function public.avisos_revision_deshacer(p_caso_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c  public.avisos_revision_casos%rowtype;
  vf jsonb;
  l  jsonb;
begin
  if not coalesce(public.is_super_admin(auth.uid()), false) then
    raise exception 'Solo el super admin puede deshacer una revisión.' using errcode = '42501';
  end if;
  select * into c from public.avisos_revision_casos where id = p_caso_id for update;
  if not found then
    raise exception 'Caso no encontrado' using errcode = 'P0002';
  end if;
  if c.respaldo is null or c.deshecho_en is not null or c.estado not in ('correcto', 'corregido', 'borrado') then
    raise exception 'Este caso no tiene nada que deshacer.' using errcode = '22023';
  end if;
  vf := c.respaldo -> 'factura';

  if c.estado = 'borrado' then
    if exists (select 1 from public.facturas where id = c.factura_id) then
      raise exception 'El documento % ya existe.', c.factura_id using errcode = '23505';
    end if;
    perform public.avisos_revision_restaurar_fila('public.facturas'::regclass, vf);
    for l in select * from jsonb_array_elements(c.respaldo -> 'lineas') loop
      perform public.avisos_revision_restaurar_fila('public.productos_factura'::regclass, l);
    end loop;
    update public.facturas a set facturado_en_id = c.factura_id
     where a.id in (select (x #>> '{}')::bigint from jsonb_array_elements(coalesce(c.respaldo -> 'albaranes', '[]'::jsonb)) x);
  else
    if not exists (select 1 from public.facturas where id = c.factura_id) then
      raise exception 'El documento % ya no existe.', c.factura_id using errcode = 'P0002';
    end if;
    -- Líneas: fuera las que no estaban; las que estaban, como estaban (o de vuelta si se borraron).
    delete from public.productos_factura pf
     where pf.factura_id = c.factura_id
       and not exists (select 1 from jsonb_array_elements(c.respaldo -> 'lineas') x where (x ->> 'id')::bigint = pf.id);
    for l in select * from jsonb_array_elements(c.respaldo -> 'lineas') loop
      update public.productos_factura set
             nombre = l ->> 'nombre', cantidad = (l ->> 'cantidad')::numeric, unidad = l ->> 'unidad',
             precio_unitario = (l ->> 'precio_unitario')::numeric, total = (l ->> 'total')::numeric,
             iva_pct = (l ->> 'iva_pct')::numeric, producto_id = (l ->> 'producto_id')::bigint
       where id = (l ->> 'id')::bigint and factura_id = c.factura_id;
      if not found then
        perform public.avisos_revision_restaurar_fila('public.productos_factura'::regclass, l);
      end if;
    end loop;
    update public.facturas set
           numero_documento = vf ->> 'numero_documento', fecha = (vf ->> 'fecha')::date,
           subtotal = (vf ->> 'subtotal')::numeric, iva = (vf ->> 'iva')::numeric,
           retencion_irpf = (vf ->> 'retencion_irpf')::numeric, total = (vf ->> 'total')::numeric,
           proveedor_id = (vf ->> 'proveedor_id')::bigint, proveedor = vf ->> 'proveedor', cif = vf ->> 'cif',
           verificada = coalesce((vf ->> 'verificada')::boolean, false), verificacion_origen = vf ->> 'verificacion_origen'
     where id = c.factura_id;
    perform public.recalcular_alertas_factura(c.factura_id);
  end if;

  update public.avisos_revision_casos set deshecho_en = now(), deshecho_por = auth.uid() where id = c.id;
  return jsonb_build_object('ok', true, 'factura_id', c.factura_id);
end;
$$;
revoke all on function public.avisos_revision_deshacer(bigint) from public, anon;
grant execute on function public.avisos_revision_deshacer(bigint) to authenticated, service_role;

-- ─── 8. Tareas programadas: la tarea nueva y su última tanda ────────────────
--     Se parchea la definición que hay en la base (la de 20270107100000); si no tiene el texto esperado, falla.
do $mig$
declare
  v_def text;
  v_new text;
begin
  if to_regprocedure('public.tareas_programadas_estado()') is null then
    raise exception 'avisos_revision_nocturna: falta tareas_programadas_estado() (20270105100000). No se ha cambiado nada.';
  end if;
  v_def := replace(pg_get_functiondef('public.tareas_programadas_estado()'::regprocedure), E'\r', '');
  if position('avisos-revision-nocturna' in v_def) > 0 then
    return; -- ya aplicado
  end if;
  v_new := replace(v_def, $a$'facturas-lectura-nocturna']$a$, $a$'facturas-lectura-nocturna', 'avisos-revision-nocturna']$a$);
  v_new := replace(v_new, $a$'lectura_facturas', v_lectura)$a$,
                          $a$'lectura_facturas', v_lectura, 'revision_avisos', public.avisos_revision_resumen())$a$);
  if v_new = v_def or position('avisos_revision_resumen' in v_new) = 0 or position($a$'avisos-revision-nocturna']$a$ in v_new) = 0 then
    raise exception 'avisos_revision_nocturna: tareas_programadas_estado no tiene el texto esperado (falta 20270107100000). No se ha cambiado nada.';
  end if;
  execute v_new;
end
$mig$;

create or replace function public.avisos_revision_resumen()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'activa', coalesce((select c.activa from public.avisos_revision_config c limit 1), true),
    'tanda', (
      select jsonb_build_object(
               'dia', t.dia, 'terminada_en', t.terminada_en, 'ultimo_intento', t.ultimo_intento, 'error', left(t.error, 300),
               'total', count(c.id),
               'correctos', count(*) filter (where c.estado = 'correcto'),
               'corregidos', count(*) filter (where c.estado = 'corregido'),
               'borrados', count(*) filter (where c.estado = 'borrado'),
               'para_dueno', count(*) filter (where c.estado = 'para_dueno'),
               'fallidos', count(*) filter (where c.estado = 'fallo'),
               'pendientes', count(*) filter (where c.estado = 'pendiente'))
        from public.avisos_revision_tandas t
        left join public.avisos_revision_casos c on c.dia = t.dia
       where t.dia = (select max(dia) from public.avisos_revision_tandas)
       group by t.dia, t.terminada_en, t.ultimo_intento, t.error))
$$;
revoke all on function public.avisos_revision_resumen() from public, anon, authenticated;
grant execute on function public.avisos_revision_resumen() to service_role;

-- pg_get_functiondef no trae los permisos: se dejan como estaban.
revoke all on function public.tareas_programadas_estado() from public, anon;
grant execute on function public.tareas_programadas_estado() to authenticated, service_role;

-- ─── 9. pg_cron ─────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'avisos-revision-nocturna';
    perform cron.schedule('avisos-revision-nocturna', '*/3 * * * *', $cron$ select public.avisos_revision_disparar(); $cron$);
  end if;
end;
$$;

commit;

do $$ begin raise notice 'avisos_revision_nocturna: aplicada'; end $$;

-- VERIFICACIÓN (solo lectura):
--   select jobname, schedule, active from cron.job where jobname = 'avisos-revision-nocturna';
--   select * from public.avisos_revision_tandas order by dia desc limit 7;
--   select dia, estado, count(*) from public.avisos_revision_casos group by 1, 2 order by 1 desc, 2;
