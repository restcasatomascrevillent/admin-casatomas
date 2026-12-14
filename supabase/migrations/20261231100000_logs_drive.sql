set client_encoding = 'UTF8';
-- ===========================================================================
-- LOGS SEMANALES EN GOOGLE DRIVE (14/12/2026)
-- ===========================================================================
-- Petición del dueño: «crear en su Drive una carpeta de LOGS, para que en
-- Auditoría se pueda consultar directamente desde el admin, con años / mes /
-- semana dentro».
--
-- La función logs-drive guarda cada lunes la semana anterior (lunes 00:00 a
-- lunes 00:00, hora de Madrid) en Drive › LOGS › 2026 › 12 Diciembre ›
-- Semana 2026-12-07, con los mismos cuatro ficheros JSON Lines que la tarea
-- de Claude «Logs semanales de Casa Tomás»:
--   tareas-programadas.log  cron.job_run_details (+ jobname)   start_time
--   auditoria.log           public.audit_log                    created_at
--   web.log                 public.web_eventos de la web        ocurrido_en
--   admin.log               public.web_eventos del resto        ocurrido_en
-- web.log = proyecto 'casa-tomas-story'; admin.log = todos los demás, para
-- que ningún evento se quede fuera.
--
-- QUÉ CREA
--   public.logs_drive_lote(fuente, semana, desde, limite): un lote de líneas
--     ya en JSON (texto), ordenadas por fecha e id. Solo service_role.
--   public.logs_drive_contar(fuente, semana): cuántas filas tiene esa semana
--     (la función comprueba que ha subido exactamente esas). Solo service_role.
--   public.logs_drive_disparar(p_semana, p_forzar): llama a logs-drive una vez
--     por fichero (Vault: project_url y ocr_trabajos_secret, como Telegram).
--   pg_cron «logs-drive-semanal»: minuto 5 de cada hora del domingo y del
--     lunes (UTC); solo dispara el lunes a las 00:05 de Madrid. Tan pronto
--     porque el historial de pg_cron solo guarda 7 u 8 días: a esa hora aún
--     está entera la semana anterior.
--
-- Solo lee: no borra ni cambia nada de los logs.
-- CÓMO SE APLICA: en PRODUCCIÓN (haqmmdfdzzatdnrrcgez) cuando el dueño acepte
-- la release; se pega en el SQL Editor. Sin pg_cron (PGlite) no programa nada.
-- Deshacer: supabase/rollbacks/20261231100000_logs_drive_ROLLBACK.sql
-- ===========================================================================
set lock_timeout = '5s';

-- Lunes 00:00 de Madrid de esa semana → instantes (UTC) de inicio y fin.
create or replace function public.logs_drive_ventana(p_semana date)
returns table (desde timestamptz, hasta timestamptz)
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_semana is null or extract(isodow from p_semana) <> 1 then
    raise exception 'logs_drive: la semana tiene que empezar en lunes (%)', p_semana;
  end if;
  desde := p_semana::timestamp at time zone 'Europe/Madrid';
  hasta := (p_semana + 7)::timestamp at time zone 'Europe/Madrid';
  return next;
end;
$$;
revoke all on function public.logs_drive_ventana(date) from public, anon, authenticated;
grant execute on function public.logs_drive_ventana(date) to service_role;

-- Consulta (sin ejecutar) de una fuente: columnas «linea» (la fila en JSON) y «n» (su orden por fecha e id, desde 1).
create or replace function public.logs_drive_consulta(p_fuente text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  return case p_fuente
    when 'tareas' then
      'select (to_jsonb(d) || jsonb_build_object(''jobname'', j.jobname))::text as linea,
              row_number() over (order by d.start_time, d.runid) as n
         from cron.job_run_details d left join cron.job j using (jobid)
        where d.start_time >= $1 and d.start_time < $2'
    when 'auditoria' then
      'select to_jsonb(a)::text as linea, row_number() over (order by a.created_at, a.id) as n
         from public.audit_log a
        where a.created_at >= $1 and a.created_at < $2'
    when 'web' then
      'select to_jsonb(e)::text as linea, row_number() over (order by e.ocurrido_en, e.id) as n
         from public.web_eventos e
        where e.ocurrido_en >= $1 and e.ocurrido_en < $2 and e.proyecto = ''casa-tomas-story'''
    when 'admin' then
      'select to_jsonb(e)::text as linea, row_number() over (order by e.ocurrido_en, e.id) as n
         from public.web_eventos e
        where e.ocurrido_en >= $1 and e.ocurrido_en < $2 and e.proyecto <> ''casa-tomas-story'''
    else null
  end;
end;
$$;
revoke all on function public.logs_drive_consulta(text) from public, anon, authenticated;

-- ¿Existe la tabla de esa fuente? (sin pg_cron no hay tareas programadas)
create or replace function public.logs_drive_hay_fuente(p_fuente text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case p_fuente
    when 'tareas' then to_regclass('cron.job_run_details') is not null and to_regclass('cron.job') is not null
    when 'auditoria' then to_regclass('public.audit_log') is not null
    when 'web' then to_regclass('public.web_eventos') is not null
    when 'admin' then to_regclass('public.web_eventos') is not null
    else false
  end;
$$;
revoke all on function public.logs_drive_hay_fuente(text) from public, anon, authenticated;

create or replace function public.logs_drive_contar(p_fuente text, p_semana date)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sql text := public.logs_drive_consulta(p_fuente);
  v     record;
  n     bigint;
begin
  if v_sql is null then
    raise exception 'logs_drive: fuente desconocida %', p_fuente;
  end if;
  select * into v from public.logs_drive_ventana(p_semana);
  if not public.logs_drive_hay_fuente(p_fuente) then
    return 0;
  end if;
  execute format('select count(*) from (%s) t', v_sql) into n using v.desde, v.hasta;
  return n;
end;
$$;
revoke all on function public.logs_drive_contar(text, date) from public, anon, authenticated;
grant execute on function public.logs_drive_contar(text, date) to service_role;

-- Un lote: { filas, texto } con las líneas separadas por «\n» (sin salto final).
create or replace function public.logs_drive_lote(p_fuente text, p_semana date, p_desde int default 0, p_limite int default 5000)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sql   text := public.logs_drive_consulta(p_fuente);
  v       record;
  v_filas int;
  v_texto text;
begin
  if v_sql is null then
    raise exception 'logs_drive: fuente desconocida %', p_fuente;
  end if;
  if p_desde is null or p_desde < 0 or p_limite is null or p_limite < 1 or p_limite > 20000 then
    raise exception 'logs_drive: lote no válido (desde %, limite %)', p_desde, p_limite;
  end if;
  select * into v from public.logs_drive_ventana(p_semana);
  if not public.logs_drive_hay_fuente(p_fuente) then
    return jsonb_build_object('filas', 0, 'texto', '');
  end if;
  execute format(
    'select count(*)::int, coalesce(string_agg(linea, chr(10) order by n), '''')
       from (%s) t where n > $3 and n <= $3 + $4', v_sql)
    into v_filas, v_texto
    using v.desde, v.hasta, p_desde, p_limite;
  return jsonb_build_object('filas', v_filas, 'texto', v_texto);
end;
$$;
revoke all on function public.logs_drive_lote(text, date, int, int) from public, anon, authenticated;
grant execute on function public.logs_drive_lote(text, date, int, int) to service_role;

-- Llama a logs-drive (una petición por fichero). Sin p_semana: la semana anterior,
-- y solo el lunes de 00:00 a 00:59 de Madrid (salvo p_forzar).
create or replace function public.logs_drive_disparar(p_semana date default null, p_forzar boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ahora   timestamp := now() at time zone 'Europe/Madrid';
  v_semana  date := p_semana;
  v_url     text;
  v_secreto text;
  f         text;
begin
  if v_semana is null then
    if not coalesce(p_forzar, false) and (extract(isodow from v_ahora) <> 1 or extract(hour from v_ahora) <> 0) then
      return 'no_toca';
    end if;
    v_semana := v_ahora::date - (extract(isodow from v_ahora)::int - 1) - 7;
  end if;
  perform public.logs_drive_ventana(v_semana); -- valida que sea lunes

  if to_regclass('vault.decrypted_secrets') is null or not exists (select 1 from pg_namespace where nspname = 'net') then
    return 'sin_vault';
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''project_url'' limit 1' into v_url;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''ocr_trabajos_secret'' limit 1' into v_secreto;
  if coalesce(v_url, '') = '' or coalesce(v_secreto, '') = '' then
    return 'sin_vault';
  end if;
  foreach f in array array['tareas', 'auditoria', 'web', 'admin'] loop
    execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 150000)'
      using rtrim(v_url, '/') || '/functions/v1/logs-drive',
            jsonb_build_object('Content-Type', 'application/json', 'x-ocr-secret', v_secreto),
            jsonb_build_object('accion', 'exportar', 'semana', v_semana::text, 'fuente', f);
  end loop;
  return 'llamada ' || v_semana::text;
end;
$$;
revoke all on function public.logs_drive_disparar(date, boolean) from public, anon, authenticated;
grant execute on function public.logs_drive_disparar(date, boolean) to service_role;

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'logs-drive-semanal';
    perform cron.schedule('logs-drive-semanal', '5 * * * 0,1', $cron$ select public.logs_drive_disparar(); $cron$);
  end if;
end;
$$;

do $$ begin raise notice 'logs_drive: aplicada'; end $$;
