set client_encoding = 'UTF8';
-- ===========================================================================
-- 20270101100000_mensajes_reserva · Los clientes responden a los correos de
-- reserva y el personal los lee y contesta desde el panel (17/12/2026)
-- ===========================================================================
-- Petición del dueño: «que los clientes puedan responder a los correos de
-- reservas y que esas respuestas lleguen al panel de admin, donde el personal
-- las lea y las conteste sin salir de la interfaz».
--
-- Cómo encaja:
--   · Cada correo de reserva sale con reply_to = reserva-<token>@<RESERVAS_REPLY_DOMAIN>
--     (subdominio con recepción de Resend). El token es aleatorio (128 bits),
--     se guarda en la reserva y no dice nada de ella (ni id ni teléfono).
--   · Resend recibe la respuesta y avisa a resend-webhook (email.received), que
--     pide el texto a Resend, busca la reserva por el token y la guarda aquí. Si
--     el token no es de ninguna reserva, se guarda igual «sin asignar».
--   · El personal la lee en la ficha (pestaña «Mensajes») y contesta con la
--     función mensajes-reserva, que la guarda como 'saliente'.
--
-- Qué añade:
--   1. reservas.token_respuesta: aleatorio, único. Las reservas que ya existen
--      reciben el suyo al aplicar (sin disparar sus triggers).
--   2. Tabla mensajes_reserva (entrantes y salientes). resend_email_id único:
--      un webhook repetido no duplica el mensaje.
--   3. RLS: leer con permiso de lectura de Reservas; marcar leído y asignar a
--      una reserva (solo leido y reserva_id) con permiso de edición. Insertar y
--      borrar solo la service_role (las funciones). Nada para anon.
--   4. mensajes_reserva_asignar(id, reserva_id): asigna un «sin asignar» a una
--      reserva (permiso de edición; solo entrantes sin reserva).
--   5. seccion_aviso: el aviso 'reserva_mensaje' es de la sección Reservas.
--   6. Telegram › Reservas: avisos_telegram_reservas admite el evento
--      'respuesta' (lo apunta resend-webhook si Telegram está activo).
--
-- No borra ni cambia datos existentes (solo añade token_respuesta). Idempotente.
-- APLICAR: demo (sfonaclosuafvlhutkon) primero; producción solo con la release
-- aceptada. Antes de desplegar resend-webhook, emails-reserva y reservas-web nuevas
-- (sin la columna funcionan igual, solo sin reply_to).
-- Rollback: supabase/rollbacks/20270101100000_mensajes_reserva_ROLLBACK.sql
-- Test:     npm run test:mensajes-reserva:db
-- ===========================================================================

begin;
set local lock_timeout = '5s';

-- ─── 1. Token de respuesta de cada reserva ──────────────────────────────────
-- Con DEFAULT volátil al añadir la columna, Postgres rellena cada fila con su
-- propio token al reescribir la tabla, SIN disparar los triggers de reservas
-- (auditoría, updated_at, Telegram): un UPDATE masivo los dispararía todos.
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'reservas' and column_name = 'token_respuesta') then
    alter table public.reservas
      add column token_respuesta text not null default replace(gen_random_uuid()::text, '-', '');
  end if;
end;
$$;
create unique index if not exists reservas_token_respuesta_key on public.reservas (token_respuesta);
comment on column public.reservas.token_respuesta is
  'Token aleatorio del reply_to de sus correos (reserva-<token>@<RESERVAS_REPLY_DOMAIN>): enlaza la respuesta del cliente con la reserva sin exponer su id (20270101100000).';

-- ─── 2. Mensajes ────────────────────────────────────────────────────────────
create table if not exists public.mensajes_reserva (
  id uuid primary key default gen_random_uuid(),
  -- Vacío = «sin asignar» (token desconocido); se asigna desde el panel.
  reserva_id uuid references public.reservas(id) on delete set null,
  direccion text not null check (direccion in ('entrante', 'saliente')),
  estado text not null default 'recibido' check (estado in ('recibido', 'enviado', 'fallido')),
  de text,
  para text,
  asunto text not null default '',
  -- Lo que escribió el cliente (o el personal), sin la parte citada.
  texto text,
  -- La parte citada del correo original, aparte (se puede desplegar en el panel).
  texto_citado text,
  -- HTML saneado (sin scripts, manejadores, iframes ni formularios) y sin la cita.
  html_saneado text,
  resend_email_id text unique,
  message_id text,
  in_reply_to text,
  referencias text,
  error text,
  leido boolean not null default false,
  enviado_por uuid,
  enviado_por_email text,
  created_at timestamptz not null default now(),
  constraint mensajes_reserva_direccion_estado check (
    (direccion = 'entrante' and estado = 'recibido')
    or (direccion = 'saliente' and estado in ('enviado', 'fallido'))
  )
);

create index if not exists mensajes_reserva_reserva_idx on public.mensajes_reserva (reserva_id, created_at);
create index if not exists mensajes_reserva_sin_leer_idx on public.mensajes_reserva (reserva_id) where direccion = 'entrante' and not leido;
create index if not exists mensajes_reserva_sin_asignar_idx on public.mensajes_reserva (created_at) where reserva_id is null;

comment on table public.mensajes_reserva is
  'Correos con los clientes de las reservas (20270101100000): respuestas recibidas por Resend (entrante) y contestaciones del panel (saliente). reserva_id vacío = sin asignar.';

alter table public.mensajes_reserva enable row level security;
revoke all on public.mensajes_reserva from public, anon, authenticated;
grant select on public.mensajes_reserva to authenticated;
grant update (leido, reserva_id) on public.mensajes_reserva to authenticated;
grant all on public.mensajes_reserva to service_role;

drop policy if exists mensajes_reserva_select on public.mensajes_reserva;
create policy mensajes_reserva_select on public.mensajes_reserva
  as permissive for select to authenticated
  using ((select public.can_read_section('reservas')));

drop policy if exists mensajes_reserva_update on public.mensajes_reserva;
create policy mensajes_reserva_update on public.mensajes_reserva
  as permissive for update to authenticated
  using ((select public.can_write_section('reservas')) and direccion = 'entrante')
  with check ((select public.can_write_section('reservas')) and direccion = 'entrante');

drop policy if exists mensajes_reserva_service_role on public.mensajes_reserva;
create policy mensajes_reserva_service_role on public.mensajes_reserva
  as permissive for all to service_role using (true) with check (true);

-- ─── 3. Asignar un «sin asignar» a una reserva ──────────────────────────────
-- Solo entrantes sin reserva: un mensaje ya asignado no se mueve de sitio por
-- error. Con permiso de edición en Reservas. Devuelve true si lo asignó.
create or replace function public.mensajes_reserva_asignar(p_mensaje uuid, p_reserva uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if not (select public.can_write_section('reservas')) then
    raise exception 'mensajes_reserva_asignar: sin permiso de edición en Reservas' using errcode = '42501';
  end if;
  if not exists (select 1 from public.reservas r where r.id = p_reserva) then
    raise exception 'mensajes_reserva_asignar: la reserva no existe';
  end if;
  update public.mensajes_reserva
     set reserva_id = p_reserva
   where id = p_mensaje and reserva_id is null and direccion = 'entrante';
  get diagnostics n = row_count;
  return n > 0;
end;
$$;
revoke all on function public.mensajes_reserva_asignar(uuid, uuid) from public, anon;
grant execute on function public.mensajes_reserva_asignar(uuid, uuid) to authenticated, service_role;

-- ─── 4. Aviso «reserva_mensaje» de la sección Reservas ──────────────────────
-- Misma función que 20261212720000 con 'reserva_mensaje' (el aviso de la campana
-- cuando un cliente responde). Sin esto lo vería solo el super admin.
-- Panel: src/lib/avisos.ts (tiposDeSeccion) repite la lista.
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
      'email_fallido', 'mesa_borrada_con_asignaciones',
      'reserva_mensaje'
    ) then 'reservas'
    when p_tipo like 'facturas\_%' or p_tipo in ('subida_precio', 'original_sin_drive') then 'facturas'
    when p_tipo like 'instagram\_%' then 'marketing'
    else 'solo_super_admin'
  end
$$;
revoke all on function public.seccion_aviso(text) from public, anon;
grant execute on function public.seccion_aviso(text) to authenticated, service_role;

-- ─── 5. Telegram › Reservas: evento 'respuesta' ─────────────────────────────
do $$
begin
  if to_regclass('public.avisos_telegram_reservas') is not null then
    alter table public.avisos_telegram_reservas drop constraint if exists avisos_telegram_reservas_evento_check;
    alter table public.avisos_telegram_reservas add constraint avisos_telegram_reservas_evento_check
      check (evento in ('nueva', 'aceptada', 'confirmada', 'cancelada', 'respuesta'));
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
