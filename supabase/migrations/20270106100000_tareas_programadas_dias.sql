set client_encoding = 'UTF8';
-- ============================================================================
-- 20270106100000_tareas_programadas_dias — Auditoría › Control: las tareas programadas, día a día (21/12/2026)
-- ----------------------------------------------------------------------------
-- Pablo (21/12/2026): «quiero que en el control de auditoría salga también la ejecución de las tareas programadas y
-- cómo ha terminado y qué ha hecho».
--
-- pg_cron apunta cada ejecución en cron.job_run_details, pero ese historial se borra a los 7 días
-- (20261228100000_limpieza_historial_cron) y hay tareas que corren cada minuto. Para que el calendario de Control
-- pueda enseñar cualquier mes, se guarda UN RESUMEN POR TAREA Y DÍA (día de Madrid):
--   public.tareas_programadas_dias: cuántas veces corrió, cuántas fallaron, primera y última ejecución, cómo acabó la
--   última, el último mensaje y el último fallo, y lo que tardó de media.
--   public.tareas_programadas_resumir(p_dias): recalcula los últimos p_dias días desde cron.job_run_details.
--   pg_cron «tareas-programadas-resumen», cada hora en el minuto 53.
--   public.tareas_programadas_calendario(p_desde, p_hasta): lo que lee el panel (solo super admin). Antes de
--   contestar pone al día hoy y ayer, y añade lo que hizo la revisión diaria del chat IA esos días.
--
-- Al aplicarla resume de una vez los 7 días de historial que haya. De antes no queda nada que recuperar.
-- No cambia ninguna tarea. Sin pg_cron (PGlite) crea todo y no programa nada.
-- CÓMO SE APLICA: en PRODUCCIÓN (haqmmdfdzzatdnrrcgez), pegada en el SQL Editor. Idempotente.
-- Tiene que terminar en «tareas_programadas_dias: aplicada».
-- Deshacer: supabase/rollbacks/20270106100000_tareas_programadas_dias_ROLLBACK.sql
-- Pruebas:  npm run test:tareas-programadas-dias:db (PGlite)
-- ============================================================================
begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.is_super_admin(uuid)') is null then
    raise exception 'tareas_programadas_dias: falta is_super_admin(uuid). No se ha cambiado nada.';
  end if;
end;
$$;

create table if not exists public.tareas_programadas_dias (
  dia              date        not null,
  tarea            text        not null check (char_length(tarea) between 1 and 200),
  horario          text,
  ejecuciones      integer     not null default 0,
  fallos           integer     not null default 0,
  primera          timestamptz,
  ultima           timestamptz,
  ultimo_estado    text,
  ultimo_mensaje   text,
  ultimo_fallo_en  timestamptz,
  ultimo_fallo     text,
  segundos_media   numeric(10, 2),
  actualizado_en   timestamptz not null default now(),
  primary key (dia, tarea)
);
comment on table public.tareas_programadas_dias is
  'Resumen por tarea de pg_cron y día de Madrid (20270106100000). Lo escribe tareas_programadas_resumir(); el panel lo lee con tareas_programadas_calendario().';

-- Solo se llega por las funciones: sin políticas, nadie la lee ni la escribe desde la API.
alter table public.tareas_programadas_dias enable row level security;
revoke all on public.tareas_programadas_dias from public, anon, authenticated;
grant select on public.tareas_programadas_dias to service_role;

create or replace function public.tareas_programadas_resumir(p_dias int default 2)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer := 0;
begin
  if p_dias is null or p_dias < 0 or p_dias > 31 then
    raise exception 'tareas_programadas_resumir: días no válidos (%)', p_dias;
  end if;
  if to_regclass('cron.job_run_details') is null or to_regclass('cron.job') is null then
    return 0;
  end if;
  execute $sql$
    insert into public.tareas_programadas_dias as t
      (dia, tarea, horario, ejecuciones, fallos, primera, ultima, ultimo_estado, ultimo_mensaje,
       ultimo_fallo_en, ultimo_fallo, segundos_media, actualizado_en)
    select (d.start_time at time zone 'Europe/Madrid')::date as dia,
           coalesce(j.jobname, 'tarea ' || d.jobid) as tarea,
           max(j.schedule),
           count(*)::int,
           (count(*) filter (where d.status = 'failed'))::int,
           min(d.start_time),
           max(d.start_time),
           (array_agg(d.status order by d.start_time desc, d.runid desc))[1],
           left((array_agg(d.return_message order by d.start_time desc, d.runid desc))[1], 300),
           max(d.start_time) filter (where d.status = 'failed'),
           left((array_agg(d.return_message order by d.start_time desc, d.runid desc) filter (where d.status = 'failed'))[1], 300),
           round(avg(extract(epoch from (d.end_time - d.start_time))) filter (where d.end_time is not null)::numeric, 2),
           now()
      from cron.job_run_details d
      left join cron.job j on j.jobid = d.jobid
     where d.start_time >= (((now() at time zone 'Europe/Madrid')::date - $1)::timestamp at time zone 'Europe/Madrid')
     group by 1, 2
    on conflict (dia, tarea) do update set
      horario = coalesce(excluded.horario, t.horario),
      -- El historial de un día puede estar ya medio borrado: nunca se resume a menos de lo que ya constaba.
      ejecuciones = greatest(t.ejecuciones, excluded.ejecuciones),
      fallos = greatest(t.fallos, excluded.fallos),
      primera = least(t.primera, excluded.primera),
      ultima = greatest(t.ultima, excluded.ultima),
      ultimo_estado = case when excluded.ultima >= coalesce(t.ultima, excluded.ultima) then excluded.ultimo_estado else t.ultimo_estado end,
      ultimo_mensaje = case when excluded.ultima >= coalesce(t.ultima, excluded.ultima) then excluded.ultimo_mensaje else t.ultimo_mensaje end,
      ultimo_fallo_en = greatest(t.ultimo_fallo_en, excluded.ultimo_fallo_en),
      ultimo_fallo = case when excluded.ultimo_fallo_en is not null
                           and excluded.ultimo_fallo_en >= coalesce(t.ultimo_fallo_en, excluded.ultimo_fallo_en)
                          then excluded.ultimo_fallo else t.ultimo_fallo end,
      segundos_media = coalesce(excluded.segundos_media, t.segundos_media),
      actualizado_en = now()
  $sql$ using p_dias;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.tareas_programadas_resumir(int) from public, anon, authenticated;
grant execute on function public.tareas_programadas_resumir(int) to service_role;

create or replace function public.tareas_programadas_calendario(p_desde date, p_hasta date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dias jsonb;
  v_ia   jsonb := '[]'::jsonb;
begin
  if not coalesce(public.is_super_admin(auth.uid()), false) then
    raise exception 'Solo el super admin puede ver las tareas programadas.' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 62 then
    raise exception 'tareas_programadas_calendario: rango no válido (% a %)', p_desde, p_hasta;
  end if;
  -- Hoy y ayer, al día (el resto lo mantiene la tarea de cada hora).
  if p_hasta >= (now() at time zone 'Europe/Madrid')::date - 1 then
    perform public.tareas_programadas_resumir(1);
  end if;

  select coalesce(jsonb_agg(to_jsonb(t) - 'actualizado_en' order by t.dia, t.tarea), '[]'::jsonb)
    into v_dias
    from public.tareas_programadas_dias t
   where t.dia between p_desde and p_hasta;

  -- Lo que hizo la revisión diaria del chat IA: el día en que trabajó (no el día que revisaba).
  if to_regclass('public.chat_ia_revision_dias') is not null then
    execute $sql$
      select coalesce(jsonb_agg(jsonb_build_object(
               'dia', (coalesce(r.terminado_en, r.ultimo_intento) at time zone 'Europe/Madrid')::date,
               'dia_revisado', r.dia, 'total', r.total, 'revisadas', r.revisadas,
               'terminado', r.terminado_en is not null, 'error', left(r.error, 300)) order by r.dia), '[]'::jsonb)
        from public.chat_ia_revision_dias r
       where (coalesce(r.terminado_en, r.ultimo_intento) at time zone 'Europe/Madrid')::date between $1 and $2
    $sql$ into v_ia using p_desde, p_hasta;
  end if;

  return jsonb_build_object('dias', v_dias, 'revision_ia', v_ia);
end;
$$;
comment on function public.tareas_programadas_calendario(date, date) is
  'Auditoría › Control (20270106100000): resumen por tarea programada y día entre dos fechas. Solo super admin.';
revoke all on function public.tareas_programadas_calendario(date, date) from public, anon;
grant execute on function public.tareas_programadas_calendario(date, date) to authenticated, service_role;

-- Tarea de cada hora y primer resumen con todo el historial que haya (7 días).
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'tareas-programadas-resumen';
    perform cron.schedule('tareas-programadas-resumen', '53 * * * *', $cron$ select public.tareas_programadas_resumir(2); $cron$);
  end if;
  perform public.tareas_programadas_resumir(8);
end;
$$;

commit;

do $$ begin raise notice 'tareas_programadas_dias: aplicada'; end $$;
