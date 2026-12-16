set client_encoding = 'UTF8';
-- Deshace supabase/migrations/20261231100000_logs_drive.sql.
-- Los ficheros ya guardados en Drive › LOGS se quedan donde están.
set lock_timeout = '5s';
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'logs-drive-semanal';
  end if;
end;
$$;
drop function if exists public.logs_drive_disparar(date, boolean);
drop function if exists public.logs_drive_lote(text, date, int, int);
drop function if exists public.logs_drive_contar(text, date);
drop function if exists public.logs_drive_hay_fuente(text);
drop function if exists public.logs_drive_consulta(text);
drop function if exists public.logs_drive_ventana(date);
