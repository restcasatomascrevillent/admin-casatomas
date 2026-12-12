set client_encoding = 'UTF8';
-- ===========================================================================
-- LIMPIEZA DEL HISTORIAL DE TAREAS PROGRAMADAS (12/12/2026) · CAS-42
-- ===========================================================================
-- pg_cron guarda cada ejecución en cron.job_run_details y nunca la borra. La
-- tabla no tiene más índice que runid, así que el vigilante de Telegram
-- (cada 15 min, una consulta por tarea vigilada) y la lectura de fallos de
-- Logs recorren TODO el historial desde octubre. Con la base de datos cargada
-- (11/12, 10:43 y 11:13) esas consultas pasaron del statement_timeout.
--
-- QUÉ CAMBIA
--   public.cron_historial_limpiar(p_dias, p_lote, p_lotes): borra por lotes
--   las ejecuciones terminadas hace más de p_dias días (7 por defecto, lo que
--   recomienda Supabase). Como mucho p_lote * p_lotes filas por llamada
--   (200.000), para que el primer atraso se vaya en unas horas sin cargar
--   la base de datos de golpe.
--   pg_cron «cron-historial-limpieza», cada hora en el minuto 23.
--
-- COMPATIBILIDAD: nadie lee más de 3 días atrás (vigilante: 3 días; Logs: su
-- cursor, de minutos). Sin pg_cron (PGlite) solo crea la función.
--
-- CÓMO SE APLICA: primero en la DEMO (sfonaclosuafvlhutkon). En PRODUCCIÓN
-- (haqmmdfdzzatdnrrcgez) solo después de que el dueño acepte la release y lo
-- pida.
-- Deshacer: supabase/rollbacks/20261228100000_limpieza_historial_cron_ROLLBACK.sql
-- ===========================================================================
set lock_timeout = '5s';

create or replace function public.cron_historial_limpiar(p_dias int default 7, p_lote int default 10000, p_lotes int default 20)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total bigint := 0;
  v_n     bigint;
begin
  if to_regclass('cron.job_run_details') is null then
    return 0;
  end if;
  if p_dias is null or p_dias < 1 or p_lote is null or p_lote < 1 or p_lotes is null or p_lotes < 1 then
    raise exception 'cron_historial_limpiar: parámetros no válidos (dias %, lote %, lotes %)', p_dias, p_lote, p_lotes;
  end if;
  for i in 1 .. p_lotes loop
    execute 'delete from cron.job_run_details where runid in (
               select runid from cron.job_run_details
                where coalesce(end_time, start_time) < now() - make_interval(days => $1)
                order by runid limit $2)'
      using p_dias, p_lote;
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;
    exit when v_n < p_lote;
  end loop;
  return v_total;
end;
$$;
revoke all on function public.cron_historial_limpiar(int, int, int) from public, anon, authenticated;
grant execute on function public.cron_historial_limpiar(int, int, int) to service_role;

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'cron-historial-limpieza';
    perform cron.schedule('cron-historial-limpieza', '23 * * * *', $cron$ select public.cron_historial_limpiar(); $cron$);
  end if;
end;
$$;

do $$ begin raise notice 'limpieza_historial_cron: aplicada'; end $$;
