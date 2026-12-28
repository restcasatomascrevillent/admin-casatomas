set client_encoding = 'UTF8';
-- ============================================================================
-- 20270107110000_avisos_subidas_exactas · que una subida de precio sea verdad y se vea siempre
-- ----------------------------------------------------------------------------
-- Caso (28/12/2026): Telegram avisó «Navaja sube un 40 % en Enchenta SLU» (28,17 €/kg el 18/12 frente a
-- 20,13 €/kg el 25/09) y el panel no lo enseñaba. No había subido: en las facturas del 13/11, 20/11 y
-- 30/11 ya se pagó a 23,75, 26,50 y 28,60 €, pero esas líneas se leyeron como «ud» y no como «kg», y la
-- subida solo compara compras con la misma unidad, así que se las saltó. En producción hay decenas de
-- líneas así (berberecho, bogavante, almeja, gamba roja, foie…). Y el panel no lo enseñaba porque las
-- subidas de menos de 10 €/mes entraban ya revisadas (campana apagada).
-- Qué cambia:
--   1. El origen: una línea leída como «ud» pasa a «kg» si ese producto de ese proveedor se compra casi
--      siempre al kilo (3 líneas o más, y al menos el triple que en «ud») y su precio es como el del kilo
--      (entre la mediana ÷ 1,6 y × 1,6). Al guardar (disparador, solo lo que entra o cambia de producto: una
--      unidad corregida a mano no se toca) y, una vez, lo que ya hay. Cada cambio queda copiado en
--      productos_factura_unidades_respaldo (migracion = 20270107110000) y el rollback lo restaura.
--   2. facturas_alertas_candidatas · subida (red de seguridad): no avisa si, DESPUÉS de la factura de
--      referencia, hay otra compra del mismo producto al mismo proveedor en OTRA unidad, a un precio
--      comparable (entre la mitad de la referencia y el doble del actual) y frente a la cual el precio
--      actual no supera el umbral de subida. Un formato distinto (caja frente a unidad) queda fuera.
--   3. facturas_generar_alertas: una subida suena en la campana cueste lo que cueste al mes (petición del
--      dueño, 28/12/2026: «que se muestre siempre aunque sea de céntimos»). Las bajadas siguen con el
--      mínimo, y las subidas agrupadas por proveedor siguen yendo en el aviso del proveedor. Telegram no
--      cambia (subidas de 5 €/mes o más).
-- 2 y 3 parchean la definición que hay en la base (como 20261226100000); si no está el texto esperado,
-- falla y no toca nada. No borra avisos: los que dejen de salir caducan al recalcular.
-- APLICAR (nunca `db push`). Idempotente. Después: select public.facturas_generar_alertas();
-- Deshacer: supabase/rollbacks/20270107110000_avisos_subidas_exactas_ROLLBACK.sql
-- ============================================================================
begin;
set local lock_timeout = '5s';


-- ─── 1. La unidad, por el historial del producto con ese proveedor ──────────
create or replace function public.productos_factura_unidad_por_historial(
  p_proveedor_id bigint, p_producto_id bigint, p_precio numeric)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  -- 20270107110000: 'kg' si este producto de este proveedor se compra casi siempre al kilo y a un precio
  -- como este; null si no hay motivo para tocar la unidad.
  with h as (
    select lower(btrim(coalesce(pf.unidad::text, ''))) as uni, pf.precio_unitario::numeric as p
      from public.productos_factura pf
      join public.facturas fa on fa.id = pf.factura_id
     where fa.proveedor_id = p_proveedor_id and pf.producto_id = p_producto_id
       and pf.cantidad > 0 and pf.precio_unitario > 0
  ),
  r as (
    select count(*) filter (where uni = 'kg') as n_kg,
           count(*) filter (where uni in ('ud', '')) as n_ud,
           (percentile_cont(0.5) within group (order by p) filter (where uni = 'kg'))::numeric as med
      from h
  )
  select case when r.n_kg >= 3 and r.n_kg >= 3 * r.n_ud and p_precio > 0
                   and p_precio between r.med / 1.6 and r.med * 1.6 then 'kg' end
    from r;
$$;
revoke all on function public.productos_factura_unidad_por_historial(bigint, bigint, numeric) from public, anon, authenticated;
grant execute on function public.productos_factura_unidad_por_historial(bigint, bigint, numeric) to service_role;

create or replace function public.productos_factura_unidad_historial()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prov bigint;
  v_uni  text;
begin
  -- 20270107110000. Solo lo que entra o cambia de producto; una unidad corregida a mano no pasa por aquí.
  if new.producto_id is null or lower(btrim(coalesce(new.unidad::text, ''))) not in ('ud', '')
     or coalesce(new.precio_unitario, 0) <= 0 or coalesce(new.cantidad, 0) <= 0 then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.producto_id is not distinct from new.producto_id then
    return new;
  end if;
  begin
    select fa.proveedor_id into v_prov from public.facturas fa where fa.id = new.factura_id;
    if v_prov is null then
      return new;
    end if;
    v_uni := public.productos_factura_unidad_por_historial(v_prov, new.producto_id, new.precio_unitario::numeric);
    if v_uni is not null then
      insert into public.productos_factura_unidades_respaldo (producto_id, factura_id, unidad_antes, unidad_despues, migracion)
      values (new.id, new.factura_id, new.unidad, v_uni, '20270107110000');
      new.unidad := v_uni;
    end if;
  exception when others then
    -- Guardar la factura va primero: si esto falla, la línea entra como se leyó.
    raise warning 'productos_factura_unidad_historial: %', sqlerrm;
  end;
  return new;
end;
$$;
revoke all on function public.productos_factura_unidad_historial() from public, anon, authenticated;

-- El nombre lo deja detrás de trg_productos_factura_asignar_producto (orden alfabético): ya hay producto.
drop trigger if exists trg_productos_factura_unidad_historial on public.productos_factura;
create trigger trg_productos_factura_unidad_historial
  before insert or update of producto_id on public.productos_factura
  for each row execute function public.productos_factura_unidad_historial();

-- Lo que ya hay (una vez): se copia antes de cambiar. Cambiar solo `unidad` no dispara el trigger de arriba.
do $datos$
declare
  v_n integer;
begin
  create temp table _unidad_cambiar on commit drop as
  with stats as (
    select fa.proveedor_id, pf.producto_id,
           count(*) filter (where lower(btrim(coalesce(pf.unidad::text, ''))) = 'kg') as n_kg,
           count(*) filter (where lower(btrim(coalesce(pf.unidad::text, ''))) in ('ud', '')) as n_ud,
           (percentile_cont(0.5) within group (order by pf.precio_unitario)
              filter (where lower(btrim(coalesce(pf.unidad::text, ''))) = 'kg'))::numeric as med
      from public.productos_factura pf
      join public.facturas fa on fa.id = pf.factura_id
     where fa.proveedor_id is not null and pf.producto_id is not null and pf.cantidad > 0 and pf.precio_unitario > 0
     group by 1, 2
  )
  select pf.id, pf.factura_id, pf.unidad
    from public.productos_factura pf
    join public.facturas fa on fa.id = pf.factura_id
    join stats s on s.proveedor_id = fa.proveedor_id and s.producto_id = pf.producto_id
   where lower(btrim(coalesce(pf.unidad::text, ''))) in ('ud', '')
     and pf.cantidad > 0 and pf.precio_unitario > 0
     and s.n_kg >= 3 and s.n_kg >= 3 * s.n_ud
     and pf.precio_unitario between s.med / 1.6 and s.med * 1.6;

  insert into public.productos_factura_unidades_respaldo (producto_id, factura_id, unidad_antes, unidad_despues, migracion)
  select c.id, c.factura_id, c.unidad, 'kg', '20270107110000' from _unidad_cambiar c;
  update public.productos_factura pf set unidad = 'kg' from _unidad_cambiar c where pf.id = c.id;
  get diagnostics v_n = row_count;
  drop table _unidad_cambiar;
  raise notice 'avisos_subidas_exactas: % líneas pasadas de «ud» a «kg»', v_n;
end;
$datos$;

-- ─── 2 y 3. Parches sobre las definiciones de la base ───────────────────────
do $patch$
declare
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.facturas_alertas_candidatas(date)'::regprocedure);
  if position('20270107110000' in v_def) > 0 then
    raise notice 'avisos_subidas_exactas: candidatas ya parcheada';
  else
    -- Se engancha detrás del tope ×2 y, si está, de la regla de rebote de 20261226100000.
    v_new := regexp_replace(v_def,
      '(and u\.precio <= r\.ref \* 2(?:\r?\n       -- 20261226100000: rebote\.[^\n]*\n       and not exists \(select 1 from compras cx\r?\n[^\n]*\n[^\n]*\n[^\n]*0\.98\))?)(\r?\n  \),)',
      E'\\1\n'
      '       -- 20270107110000: otra unidad. Si después de la referencia ya se compró a este precio (o casi) con la unidad leída de otra forma, no es una subida.\n'
      '       and not exists (select 1 from compras cy\n'
      '                        where cy.proveedor_id = u.proveedor_id and cy.nom_n = u.nom_n and cy.med <> u.med and cy.loc = u.loc\n'
      '                          and cy.factura_id <> u.factura_id and cy.fecha <= u.fecha and cy.fecha > r.fecha_ref\n'
      '                          and cy.precio >= r.ref / 2 and cy.precio <= u.precio * 2\n'
      '                          and u.precio <= cy.precio * (1 + v_sub_pct / 100))\\2');
    if v_new = v_def then
      raise exception 'avisos_subidas_exactas: no encuentro la regla de subida en facturas_alertas_candidatas. No se ha cambiado nada.';
    end if;
    execute v_new;
  end if;

  -- ─── 3. facturas_generar_alertas: las subidas, siempre a la campana ────────
  v_def := pg_get_functiondef('public.facturas_generar_alertas(date)'::regprocedure);
  if position('20270107110000' in v_def) > 0 then
    raise notice 'avisos_subidas_exactas: generar_alertas ya parcheada';
  else
    v_new := replace(v_def,
      'where a.tipo in (''facturas_precio_sube'', ''facturas_precio_baja'')',
      'where a.tipo in (''facturas_precio_baja'') -- 20270107110000: las subidas suenan siempre');
    if v_new = v_def then
      raise exception 'avisos_subidas_exactas: no encuentro el mínimo de la campana en facturas_generar_alertas. No se ha cambiado nada.';
    end if;
    execute v_new;
  end if;
end;
$patch$;

-- pg_get_functiondef no trae los permisos: se dejan como estaban.
revoke all on function public.facturas_alertas_candidatas(date) from public, anon, authenticated;
grant execute on function public.facturas_alertas_candidatas(date) to service_role;
revoke all on function public.facturas_generar_alertas(date) from public, anon, authenticated;
grant execute on function public.facturas_generar_alertas(date) to service_role;

do $$ begin raise notice 'avisos_subidas_exactas: aplicada'; end $$;
commit;
