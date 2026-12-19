set client_encoding = 'UTF8';
-- Deshace supabase/migrations/20270102100000_chat_ia_revision_diaria.sql.
-- Borra las revisiones guardadas (las conversaciones del chat no se tocan).
set lock_timeout = '5s';
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'chat-ia-revision-diaria';
  end if;
end;
$$;
drop function if exists public.chat_ia_revision_disparar(date, boolean);
drop function if exists public.chat_ia_revision_pendientes(date, integer);
drop table if exists public.chat_ia_revision_dias;
drop table if exists public.chat_ia_revisiones;
drop function if exists public.chat_ia_revisiones_decision();
