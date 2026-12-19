set client_encoding = 'UTF8';
-- Deshace supabase/migrations/20270101100000_mensajes_reserva.sql.
-- OJO: borra los mensajes guardados (los correos siguen en los buzones y en Resend).
-- Antes, vuelve a desplegar resend-webhook, emails-reserva y reservas-web sin este cambio
-- (o quita el secreto RESERVAS_REPLY_DOMAIN): sin la columna simplemente no ponen reply_to.
begin;
set local lock_timeout = '5s';
do $$
begin
  if to_regclass('public.avisos_telegram_reservas') is not null then
    delete from public.avisos_telegram_reservas where evento = 'respuesta';
    alter table public.avisos_telegram_reservas drop constraint if exists avisos_telegram_reservas_evento_check;
    alter table public.avisos_telegram_reservas add constraint avisos_telegram_reservas_evento_check
      check (evento in ('nueva', 'aceptada', 'confirmada', 'cancelada'));
  end if;
end;
$$;
-- seccion_aviso como la dejó 20261212720000 (sin 'reserva_mensaje').
create or replace function public.seccion_aviso(p_tipo text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_tipo in (
      'reserva_nueva', 'reserva_cancelada', 'reserva_confirmada', 'reserva_sin_asignar', 'solicitud_pendiente',
      'propuesta_aceptada', 'propuesta_rechazada', 'propuesta_fallida',
      'email_fallido', 'mesa_borrada_con_asignaciones'
    ) then 'reservas'
    when p_tipo like 'facturas\_%' or p_tipo in ('subida_precio', 'original_sin_drive') then 'facturas'
    when p_tipo like 'instagram\_%' then 'marketing'
    else 'solo_super_admin'
  end
$$;
revoke all on function public.seccion_aviso(text) from public, anon;
grant execute on function public.seccion_aviso(text) to authenticated, service_role;
drop function if exists public.mensajes_reserva_asignar(uuid, uuid);
drop table if exists public.mensajes_reserva;
drop index if exists public.reservas_token_respuesta_key;
alter table public.reservas drop column if exists token_respuesta;
commit;
