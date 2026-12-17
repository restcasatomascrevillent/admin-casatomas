set client_encoding = 'UTF8';
-- ===========================================================================
-- 20270101100000_mensajes_cliente_reserva · Escribir al cliente desde la
-- reserva y ver su respuesta (17/12/2026)
-- ===========================================================================
-- Petición del dueño: «que desde la visión de una reserva se pueda poner en
-- contacto con el cliente y enviarle un correo para notificarle… ¿habría
-- posibilidad de ver la respuesta por un iframe?».
--
-- Qué añade:
--   1. Tabla mensajes_cliente_reserva: la conversación por correo de cada
--      reserva.
--        · 'saliente': lo que el personal escribe desde la ficha (función
--          correo-cliente-reserva). Sale por Resend con un «Responder a»
--          propio de la reserva (reserva-<id>@<dominio de respuestas>).
--        · 'entrante': la respuesta del cliente. Resend la recibe en ese
--          dominio y avisa a resend-webhook (evento email.received), que la
--          guarda aquí y deja un aviso en la campana.
--      resend_id es único: si Resend repite el evento, no se duplica.
--   2. RLS: ver con permiso de lectura de Reservas; marcar como leída con
--      permiso de edición (solo la columna leido_at). Insertar solo la
--      service_role (las funciones), así nadie se inventa un mensaje desde el
--      navegador.
--
-- No cambia tablas ni funciones existentes. Idempotente.
-- Rollback: supabase/rollbacks/20270101100000_mensajes_cliente_reserva_ROLLBACK.sql
-- Test:     npm run test:mensajes-cliente:db
-- ===========================================================================

begin;
set local lock_timeout = '5s';

create table if not exists public.mensajes_cliente_reserva (
  id uuid primary key default gen_random_uuid(),
  reserva_id uuid not null references public.reservas(id) on delete cascade,
  direccion text not null check (direccion in ('saliente', 'entrante')),
  estado text not null check (estado in ('enviado', 'fallido', 'recibido')),
  asunto text not null default '',
  -- Texto plano (lo que escribió el personal o el texto de la respuesta).
  texto text,
  -- HTML tal cual se mandó o se recibió. El panel lo pinta en un iframe aislado.
  html text,
  remitente text,
  destinatario text,
  -- Id de Resend: del envío (saliente) o del correo recibido (entrante).
  resend_id text unique,
  error text,
  enviado_por uuid,
  enviado_por_email text,
  leido_at timestamptz,
  creado_at timestamptz not null default now(),
  constraint mensajes_cliente_reserva_direccion_estado check (
    (direccion = 'saliente' and estado in ('enviado', 'fallido'))
    or (direccion = 'entrante' and estado = 'recibido')
  )
);

create index if not exists mensajes_cliente_reserva_reserva_idx
  on public.mensajes_cliente_reserva (reserva_id, creado_at);
create index if not exists mensajes_cliente_reserva_sin_leer_idx
  on public.mensajes_cliente_reserva (reserva_id)
  where direccion = 'entrante' and leido_at is null;

alter table public.mensajes_cliente_reserva enable row level security;

revoke all on public.mensajes_cliente_reserva from anon, authenticated;
grant select on public.mensajes_cliente_reserva to authenticated;
grant update (leido_at) on public.mensajes_cliente_reserva to authenticated;
grant all on public.mensajes_cliente_reserva to service_role;

drop policy if exists mensajes_cliente_reserva_select on public.mensajes_cliente_reserva;
create policy mensajes_cliente_reserva_select on public.mensajes_cliente_reserva
  as permissive for select to authenticated
  using ((select public.can_read_section('reservas')));

drop policy if exists mensajes_cliente_reserva_marcar_leido on public.mensajes_cliente_reserva;
create policy mensajes_cliente_reserva_marcar_leido on public.mensajes_cliente_reserva
  as permissive for update to authenticated
  using ((select public.can_write_section('reservas')) and direccion = 'entrante')
  with check ((select public.can_write_section('reservas')) and direccion = 'entrante');

drop policy if exists mensajes_cliente_reserva_service_role on public.mensajes_cliente_reserva;
create policy mensajes_cliente_reserva_service_role on public.mensajes_cliente_reserva
  as permissive for all to service_role using (true) with check (true);

comment on table public.mensajes_cliente_reserva is
  'Correos entre el personal y el cliente de una reserva: los que se escriben desde la ficha (saliente) y sus respuestas recibidas por Resend (entrante).';

commit;
