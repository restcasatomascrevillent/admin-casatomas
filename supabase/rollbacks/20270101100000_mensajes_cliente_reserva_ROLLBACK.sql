set client_encoding = 'UTF8';
-- Deshace supabase/migrations/20270101100000_mensajes_cliente_reserva.sql.
-- OJO: borra la conversación guardada (los correos ya enviados no se tocan:
-- siguen en el buzón del cliente y en Resend).
set lock_timeout = '5s';
drop table if exists public.mensajes_cliente_reserva;
