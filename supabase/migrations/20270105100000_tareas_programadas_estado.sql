set client_encoding = 'UTF8';
-- ============================================================================
-- 20270105100000_tareas_programadas_estado — Super Admin › Tickets › Tareas programadas (19/12/2026)
-- ----------------------------------------------------------------------------
-- Petición del dueño: «En Tickets del superadmin pon una subpestaña de tareas programadas donde aparezcan las de
-- retrospectivo de IA, la subida de logs y audit a Drive, la revisión de logs diaria y añade una más (que por ahora no
-- haga nada) que sea control de fotos carta vinos».
--
-- public.tareas_programadas_estado(): solo lectura y solo para el super admin. Devuelve, para cada tarea de pg_cron
-- que sale en la pantalla, si existe, si está activa, su horario, la última ejecución, las ejecuciones y fallos de los
-- últimos 7 días y el último fallo; y además el último resultado «de verdad» de cada tarea:
--   · chat-ia-revision-diaria  → último día de chat_ia_revision_dias (revisadas / total, terminado, error);
--   · procesar-logs-web        → la tanda diaria a Linear (web_logs_config.linear_tanda_hora y
--                                web_logs_estado.linear_tanda_ultimo_dia) y el último proceso correcto o error;
--   · logs-drive-semanal       → solo pg_cron (la subida en sí queda en Drive › LOGS).
-- «Control de fotos de la carta y vinos» todavía no hace nada: no tiene tarea en pg_cron, la pantalla la muestra
-- como «sin activar».
--
-- No cambia ninguna tarea ni dato. Cada tabla se lee solo si existe, así que se puede aplicar antes o después de las
-- migraciones de la revisión del chat IA y de Logs. Sin pg_cron (PGlite) devuelve las tareas como «no existe».
-- CÓMO SE APLICA: en PRODUCCIÓN (haqmmdfdzzatdnrrcgez) cuando el dueño acepte la release; se pega en el SQL Editor.
-- Idempotente. Tiene que terminar en «tareas_programadas_estado: aplicada».
-- Deshacer: supabase/rollbacks/20270105100000_tareas_programadas_estado_ROLLBACK.sql
-- Pruebas:  npm run test:tareas-programadas:db (PGlite)
-- ============================================================================
begin;

do $$
begin
  if to_regprocedure('public.is_super_admin(uuid)') is null then
    raise exception 'tareas_programadas_estado: falta is_super_admin(uuid). No se ha cambiado nada.';
  end if;
end;
$$;

create or replace function public.tareas_programadas_estado()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_jobs    text[] := array['chat-ia-revision-diaria', 'logs-drive-semanal', 'procesar-logs-web'];
  v_nombre  text;
  v_job     record;
  v_ultima  record;
  v_fallo   record;
  v_total   integer;
  v_fallos  integer;
  v_tareas  jsonb := '{}'::jsonb;
  v_item    jsonb;
  v_cron    boolean := to_regclass('cron.job') is not null;
  v_detalle boolean := to_regclass('cron.job_run_details') is not null;
  v_ia      jsonb;
  v_logs    jsonb;
begin
  if not coalesce(public.is_super_admin(auth.uid()), false) then
    raise exception 'Solo el super admin puede ver las tareas programadas.' using errcode = '42501';
  end if;

  foreach v_nombre in array v_jobs loop
    v_item := jsonb_build_object('existe', false);
    if v_cron then
      execute 'select jobid, schedule, active from cron.job where jobname = $1 order by jobid desc limit 1'
        into v_job using v_nombre;
      if v_job.jobid is not null then
        v_item := jsonb_build_object('existe', true, 'activa', v_job.active, 'horario', v_job.schedule);
        if v_detalle then
          execute 'select start_time, end_time, status, left(return_message, 300) as mensaje
                     from cron.job_run_details where jobid = $1 order by start_time desc nulls last limit 1'
            into v_ultima using v_job.jobid;
          execute 'select count(*)::int, count(*) filter (where status = ''failed'')::int
                     from cron.job_run_details where jobid = $1 and start_time > now() - interval ''7 days'''
            into v_total, v_fallos using v_job.jobid;
          execute 'select start_time, left(return_message, 300) as mensaje
                     from cron.job_run_details where jobid = $1 and status = ''failed''
                    order by start_time desc nulls last limit 1'
            into v_fallo using v_job.jobid;
          v_item := v_item || jsonb_build_object(
            'ultima', case when v_ultima.start_time is null then null else jsonb_build_object(
              'inicio', v_ultima.start_time, 'fin', v_ultima.end_time, 'estado', v_ultima.status, 'mensaje', v_ultima.mensaje) end,
            'ejecuciones_7d', coalesce(v_total, 0),
            'fallos_7d', coalesce(v_fallos, 0),
            'ultimo_fallo', case when v_fallo.start_time is null then null else jsonb_build_object(
              'inicio', v_fallo.start_time, 'mensaje', v_fallo.mensaje) end);
        end if;
      end if;
    end if;
    v_tareas := v_tareas || jsonb_build_object(v_nombre, v_item);
  end loop;

  -- Revisión diaria del chat IA: el último día con revisión.
  if to_regclass('public.chat_ia_revision_dias') is not null then
    execute 'select to_jsonb(d) from (select dia, total, revisadas, ultimo_intento, terminado_en, error
               from public.chat_ia_revision_dias order by dia desc limit 1) d'
      into v_ia;
  end if;

  -- Revisión diaria de los logs: la tanda a Linear y el último proceso.
  if to_regclass('public.web_logs_estado') is not null then
    execute 'select jsonb_build_object(
               ''ultimo_ok'', e.ultimo_proceso_ok,
               ''ultimo_fin'', e.ultimo_proceso_fin,
               ''ultimo_error'', left(e.ultimo_error, 300))
             from public.web_logs_estado e limit 1'
      into v_logs;
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'web_logs_estado' and column_name = 'linear_tanda_ultimo_dia') then
      execute 'select coalesce($1, ''{}''::jsonb) || jsonb_build_object(''tanda_ultimo_dia'', linear_tanda_ultimo_dia)
                 from public.web_logs_estado limit 1'
        into v_logs using v_logs;
    end if;
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'web_logs_config' and column_name = 'linear_tanda_hora') then
      execute 'select coalesce($1, ''{}''::jsonb) || jsonb_build_object(''tanda_hora'', linear_tanda_hora)
                 from public.web_logs_config limit 1'
        into v_logs using v_logs;
    end if;
  end if;

  return jsonb_build_object(
    'ahora', now(),
    'cron', v_cron,
    'tareas', v_tareas,
    'revision_ia', v_ia,
    'logs_diarios', v_logs);
end;
$$;

comment on function public.tareas_programadas_estado() is
  'Super Admin › Tickets › Tareas programadas (20270105100000): estado de las tareas de pg_cron que salen en la pantalla y su último resultado. Solo lectura, solo super admin.';

revoke all on function public.tareas_programadas_estado() from public, anon;
grant execute on function public.tareas_programadas_estado() to authenticated, service_role;

commit;

do $$ begin raise notice 'tareas_programadas_estado: aplicada'; end $$;
