set client_encoding = 'UTF8';
-- ROLLBACK de 20261229100000_vinos_enlace_automatico
-- Deja como estaban (20261222140000 y 20261115200000) el disparador de las líneas, el cron de cada
-- minuto, el cron diario y margenes_guardar_vino, y quita las funciones del enlace automático.
-- Se QUEDAN (son datos): los enlaces que ya se pusieron solos (enlaces normales, origen 'estimado') y la
-- tabla de descartes (sin ella, al reaplicar se volverían a poner enlaces que alguien quitó a mano).
-- Para quitar también eso, los bloques comentados del final.
set lock_timeout = '5s';

create or replace function public.vinos_precio_compra_apuntar_lineas()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
-- 20261222140000_vinos_precio_compra
declare
  v_toca boolean := false;
begin
  if tg_op = 'INSERT' then
    select exists (select 1 from nuevas n join vino_producto vp on vp.producto_id = n.producto_id) into v_toca;
  elsif tg_op = 'DELETE' then
    select exists (select 1 from viejas o join vino_producto vp on vp.producto_id = o.producto_id) into v_toca;
  else
    select exists (
      select 1 from nuevas n join viejas o on o.id = n.id
       where (n.producto_id, n.factura_id, n.cantidad, n.total, n.importe_neto, n.precio_unitario, n.unidad, n.nombre,
              n.iva_pct, n.contenido_cantidad, n.contenido_unidad)
             is distinct from
             (o.producto_id, o.factura_id, o.cantidad, o.total, o.importe_neto, o.precio_unitario, o.unidad, o.nombre,
              o.iva_pct, o.contenido_cantidad, o.contenido_unidad)
         and exists (select 1 from vino_producto vp where vp.producto_id in (n.producto_id, o.producto_id)))
      into v_toca;
  end if;
  if v_toca then
    insert into public.vinos_precio_compra_cola default values;
  end if;
  return null;
end;
$$;
revoke all on function public.vinos_precio_compra_apuntar_lineas() from public, anon, authenticated;

create or replace function public.vinos_precio_compra_refrescar_pendiente(p_espera interval default interval '1 minute')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
-- 20261222140000_vinos_precio_compra
declare
  v_ultimo  timestamptz;
  v_primero timestamptz;
  v_lock    text;
  v_res     jsonb;
begin
  if not pg_try_advisory_xact_lock(hashtext('vinos_precio_compra_refrescar')) then
    return jsonb_build_object('hecho', false, 'motivo', 'en_curso');
  end if;
  select max(creado), min(creado) into v_ultimo, v_primero from vinos_precio_compra_cola;
  if v_ultimo is null then
    return jsonb_build_object('hecho', false, 'motivo', 'nada');
  end if;
  -- El OCR mete las líneas poco a poco: se espera a que acabe, pero no más de 10 min.
  if v_ultimo > now() - p_espera and v_primero > now() - interval '10 minutes' then
    return jsonb_build_object('hecho', false, 'motivo', 'esperando');
  end if;
  v_lock := current_setting('lock_timeout', true);
  begin
    perform set_config('lock_timeout', '3s', true);
    delete from vinos_precio_compra_cola where creado <= v_ultimo;
    v_res := public.vinos_precio_compra_refrescar();
    perform set_config('lock_timeout', coalesce(v_lock, '0'), true);
    return jsonb_build_object('hecho', true, 'resultado', v_res);
  exception when lock_not_available or query_canceled or deadlock_detected then
    -- Se deshace el intento (la cola se conserva) y se reintenta en la siguiente vuelta.
    return jsonb_build_object('hecho', false, 'motivo', 'cedido', 'error', left(sqlerrm, 300));
  end;
end;
$$;
revoke all on function public.vinos_precio_compra_refrescar_pendiente(interval) from public, anon, authenticated;
grant execute on function public.vinos_precio_compra_refrescar_pendiente(interval) to service_role;

create or replace function public.margenes_guardar_vino(p_vino_id text, p_producto_id bigint, p_nota text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
-- 20261115200000_analisis_margenes_carta
begin
  perform margenes_exigir_edicion();
  if not exists (select 1 from "Vinos" where id = p_vino_id) then
    raise exception 'El vino no existe' using errcode = 'P0002';
  end if;
  if p_producto_id is null then
    delete from vino_producto where vino_id = p_vino_id;
    return jsonb_build_object('ok', true, 'mapeado', false);
  end if;
  if not exists (select 1 from productos_catalogo where id = p_producto_id) then
    raise exception 'El producto % no existe', p_producto_id using errcode = 'P0002';
  end if;
  insert into vino_producto (vino_id, producto_id, origen, nota, updated_at, updated_by)
  values (p_vino_id, p_producto_id, 'manual', nullif(left(btrim(coalesce(p_nota, '')), 300), ''), now(), auth.uid())
  on conflict (vino_id) do update
    set producto_id = excluded.producto_id, origen = 'manual', nota = excluded.nota,
        updated_at = now(), updated_by = auth.uid();
  update margenes_carta_revision set sin_mapear_motivo = null, updated_at = now(), updated_by = auth.uid()
   where tipo = 'vino' and articulo_id = p_vino_id and sin_mapear_motivo is not null;
  return jsonb_build_object('ok', true, 'mapeado', true);
end;
$$;
revoke all on function public.margenes_guardar_vino(text, bigint, text) from public, anon;
grant execute on function public.margenes_guardar_vino(text, bigint, text) to authenticated, service_role;

do $$
begin
  if to_regclass('cron.job') is null then
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'vinos-precio-compra-diario') then
    perform cron.unschedule('vinos-precio-compra-diario');
  end if;
  perform cron.schedule('vinos-precio-compra-diario', '47 5 * * *',
    $c$set local statement_timeout = '60s'; select public.vinos_precio_compra_refrescar();$c$);
end;
$$;

drop function if exists public.vinos_enlace_automatico(boolean);
drop function if exists public.vinos_enlace_automatico_propuestas();
drop function if exists public.vinos_enlace_litros(text, numeric, text);
drop function if exists public.vinos_enlace_uvas();
drop function if exists public.vinos_enlace_palabras(text);
-- drop table if exists public.vino_producto_descartes;

-- Quitar también los enlaces que se pusieron solos (y no se han tocado después a mano):
-- delete from public.vino_producto
--  where origen = 'estimado' and (nota like 'Enlazado solo al llegar%' or nota like 'Añada nueva, enlazada sola%');
