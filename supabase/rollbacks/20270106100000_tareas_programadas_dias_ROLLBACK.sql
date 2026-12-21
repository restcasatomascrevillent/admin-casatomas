set client_encoding = 'UTF8';
-- Deshace 20270106100000_tareas_programadas_dias: quita la tarea de cada hora, las funciones y el resumen guardado.
-- No toca ninguna otra tarea ni el historial de pg_cron.
begin;
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'tareas-programadas-resumen';
  end if;
end;
$$;
drop function if exists public.tareas_programadas_calendario(date, date);
drop function if exists public.tareas_programadas_resumir(int);
drop table if exists public.tareas_programadas_dias;
commit;
do $$ begin raise notice 'tareas_programadas_dias: deshecha'; end $$;
