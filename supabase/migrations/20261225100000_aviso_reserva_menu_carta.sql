set client_encoding = 'UTF8';
-- ===========================================================================
-- 20261225100000_aviso_reserva_menu_carta — la «Reserva nueva» de la campana dice si es de menú o de carta
-- ===========================================================================
-- Petición (Pablo, 25/11/2026): el aviso de nueva reserva debe indicar si es de menú o de carta, en la campana
-- del panel y en Telegram. El dato ya está en la reserva (menu_cerrado, menu_del_dia): no hay columnas nuevas.
--
-- QUÉ HACE: `fn_aviso_reserva_nueva_cancelada` añade al texto de «Reserva nueva» (solo ese; «Reserva cancelada» no
-- cambia) «· menú cerrado», «· menú del día» o «· carta». «carta» solo martes a jueves en la comida (antes de las
-- 17:00), donde el alta obliga a elegir entre menú del día y carta. Si la reserva no dice nada, el texto es el de antes.
-- El resto de la función es idéntico a 20261213050000. Los avisos ya creados no se tocan.
--
-- APLICAR (nunca `db push`): demo primero (sfonaclosuafvlhutkon), producción solo con el «sí» del dueño.
-- Idempotente. Tiene que terminar en «aviso_reserva_menu_carta: aplicada».
-- Deshacer: supabase/rollbacks/20261225100000_aviso_reserva_menu_carta_ROLLBACK.sql
-- Pruebas: npm run test:aviso-reserva-menu-carta:db (PGlite).
-- ===========================================================================
begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.fn_aviso_reserva_nueva_cancelada()') is null then
    raise exception 'aviso_reserva_menu_carta: falta 20261213050000_avisos_sin_reserva_confirmada.sql. No se ha cambiado nada.';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'reservas' and column_name in ('menu_cerrado', 'menu_del_dia')) < 2 then
    raise exception 'aviso_reserva_menu_carta: faltan reservas.menu_cerrado / menu_del_dia (20261122190000, 20261122100000). No se ha cambiado nada.';
  end if;
end;
$$;

create or replace function public.fn_aviso_reserva_nueva_cancelada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tipo text;
  v_titulo text;
  v_detalle text;
begin
  if tg_op = 'INSERT' then
    if coalesce(new.canal, '') not in ('web', 'telefono') then
      return new;
    end if;
    if new.estado = 'cancelada' then
      return new;
    end if;
    v_tipo := 'reserva_nueva';
    v_titulo := 'Reserva nueva';
  elsif tg_op = 'UPDATE' then
    -- 18/11/2026: la «Reserva nueva» es para verificarla. Si deja de estar pendiente, ya no hay nada que
    -- verificar: sus avisos sin revisar quedan revisados. Nunca impide guardar la reserva.
    if old.estado = 'pendiente' and new.estado is distinct from 'pendiente' then
      begin
        update public.notificaciones_dashboard
           set leida = true
         where tipo = 'reserva_nueva'
           and referencia_tipo = 'reserva'
           and referencia_id = new.id
           and leida = false;
      exception when others then
        raise warning 'fn_aviso_reserva_nueva_cancelada: no se pudo revisar el aviso de reserva nueva (%)', sqlerrm;
      end;
    end if;

    if new.estado = 'cancelada' and old.estado is distinct from 'cancelada' then
      v_tipo := 'reserva_cancelada';
      v_titulo := 'Reserva cancelada';
    -- 20/11/2026 (CAS-24): ya no hay aviso «Confirmada por el cliente». En avisos de reservas solo las
    -- que hay que verificar (azul) y las canceladas (rojo).
    else
      return new;
    end if;
  else
    return new;
  end if;

  v_detalle := coalesce(nullif(btrim(new.nombre), ''), 'Cliente') || ' · ' ||
    to_char(new.fecha, 'DD/MM') || ' ' || to_char(new.hora, 'HH24:MI') || ' · ' ||
    new.numero_comensales || ' pers.' ||
    -- 25/11/2026 (Pablo): la «Reserva nueva» dice si es de menú o de carta. Sin dato, como antes.
    --   menú cerrado → «menú cerrado»; menú del día → «menú del día»; martes a jueves en la comida
    --   (antes de las 17:00, donde el alta obliga a elegir) sin menú → «carta»; el resto, nada.
    case when v_tipo = 'reserva_nueva' then
      case
        when coalesce(new.menu_cerrado, false) then ' · menú cerrado'
        when coalesce(new.menu_del_dia, false) then ' · menú del día'
        when extract(isodow from new.fecha) in (2, 3, 4) and new.hora < time '17:00' then ' · carta'
        else ''
      end
    else '' end ||
    case new.canal
      when 'web' then ' · web'
      when 'telefono' then ' · teléfono'
      when 'manual' then ' · manual'
      when 'presencial' then ' · en local'
      else ''
    end ||
    -- 16/11/2026: quién la canceló (lo acaba de apuntar trg_reservas_cancelada_por, que es BEFORE).
    case
      when v_tipo = 'reserva_cancelada' and new.cancelada_por = 'cliente' then ' · la canceló el cliente'
      when v_tipo = 'reserva_cancelada' and new.cancelada_por = 'restaurante' then ' · la canceló el restaurante'
      else ''
    end;

  -- Un aviso nunca debe impedir guardar la reserva.
  begin
    insert into public.notificaciones_dashboard (tipo, titulo, mensaje, referencia_id, referencia_tipo, prioridad)
    values (v_tipo, v_titulo, v_detalle, new.id, 'reserva', 'normal');
  exception when others then
    raise warning 'fn_aviso_reserva_nueva_cancelada: no se pudo crear el aviso (%)', sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.fn_aviso_reserva_nueva_cancelada() from public, anon, authenticated;

do $$ begin raise notice 'aviso_reserva_menu_carta: aplicada'; end $$;

commit;
