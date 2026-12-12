set client_encoding = 'UTF8';
-- Deshace supabase/migrations/20261228100000_limpieza_historial_cron.sql.
-- Lo ya borrado del historial de pg_cron no vuelve (eran ejecuciones de hace más de 7 días).
set lock_timeout = '5s';
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'cron-historial-limpieza';
  end if;
end;
$$;
drop function if exists public.cron_historial_limpiar(int, int, int);
