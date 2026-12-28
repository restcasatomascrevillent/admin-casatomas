set client_encoding = 'UTF8';
-- ============================================================================
-- 20270107100000_facturas_lectura_nocturna — Facturas: la lectura pasa a la madrugada (28/12/2026)
-- ----------------------------------------------------------------------------
-- Pablo (28/12/2026): «La tarea de lectura de facturas la vamos a dejar para las madrugadas (03:00) como tarea
-- programada que también deberá aparecer en tareas programadas; en el caso de fallar tiene 3 reintentos; en el caso de
-- fallar los 3 llamará por API a Claude para revisar el porqué y si se puede solucionar se volverá a intentar subir.
-- No aparecerán los fallos de lectura en tickets peticiones».
-- Motivo: el 28/12/2026, de 18:27 a 18:46, 19 facturas subidas de golpe saturaron la base de datos y frenaron el panel.
--
-- QUÉ HACE
--   1. ocr_trabajos: dos estados nuevos («programado» = subido y en espera; «revisando» = esperando el diagnóstico de
--      Claude) y las columnas de la lectura nocturna. facturas_lectura_config.nocturna (true) es el interruptor: con
--      false todo vuelve a leerse al momento, como antes.
--   2. Subir un documento lo deja «programado» (lo decide procesar-factura con ocr_lectura_modo()). No se lee nada.
--   3. pg_cron «facturas-lectura-nocturna» (01:00 y 02:00 UTC = 03:00 de Madrid en verano y en invierno) llama a
--      ocr_nocturna_iniciar(): marca la tanda de esa noche y da paso al primer documento. Los demás van DE UNO EN UNO
--      (ocr_nocturna_avanzar: al terminar uno entra el siguiente; además lo empuja el cron de cada minuto
--      reanudar-trabajos-ocr, que también arranca la tanda si el cron de las 03:00 no llegó a salir).
--   4. Reintentos: un documento de la tanda que falla (lo que sea: lectura, guardado, límite de 15 minutos) NO queda
--      «fallido»: vuelve a la cola y se reintenta hasta 3 veces, esperando 1, 2 y 3 minutos. Las páginas ya leídas no
--      se vuelven a leer (no se paga dos veces).
--   5. Si falla también el tercer reintento, pasa a «revisando» y se llama a la función ocr-trabajo (modo «revisar»),
--      que pregunta a Claude por el motivo. Si Claude dice que tiene arreglo, se intenta UNA vez más (reintentar, o
--      releer el documento entero); si no, queda «fallido» con la explicación en revision_ia.
--   6. Tickets: se quitan los disparadores que creaban tickets automáticos («Lectura fallida» y «Revisar factura…»).
--      Los que ya existen no se borran: el panel deja de enseñarlos.
--   7. tareas_programadas_estado(): añade la tarea «facturas-lectura-nocturna» y el resumen de la última tanda.
--   8. ocr_nocturna_leer_ahora(): el super admin puede lanzar la tanda sin esperar a las 03:00.
--
-- Compatibilidad: con esta migración aplicada y las funciones sin desplegar, todo sigue leyéndose al momento (la
-- función vieja no pregunta el modo). Con las funciones nuevas y sin esta migración, también.
-- CÓMO SE APLICA: en PRODUCCIÓN (haqmmdfdzzatdnrrcgez), pegada en el SQL Editor. Idempotente.
-- Tiene que terminar en «facturas_lectura_nocturna: aplicada».
-- Después hay que desplegar las funciones procesar-factura y ocr-trabajo.
-- Deshacer: supabase/rollbacks/20270107100000_facturas_lectura_nocturna_ROLLBACK.sql
-- Pruebas:  npm run test:lectura-nocturna:db (PGlite)
-- ============================================================================
begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.ocr_trabajos') is null or to_regclass('public.ocr_trabajo_paginas') is null then
    raise exception 'facturas_lectura_nocturna: faltan ocr_trabajos u ocr_trabajo_paginas. No se ha cambiado nada.';
  end if;
  if to_regprocedure('public.ocr_despachar(uuid)') is null
     or to_regprocedure('public.ocr_trabajo_ficheros_presentes(uuid)') is null
     or to_regprocedure('public.reanudar_trabajos_ocr()') is null
     or to_regprocedure('public.url_funcion_edge(text)') is null then
    raise exception 'facturas_lectura_nocturna: faltan funciones de la cola de lectura (20261213010000). No se ha cambiado nada.';
  end if;
  if to_regprocedure('public.is_super_admin(uuid)') is null then
    raise exception 'facturas_lectura_nocturna: falta is_super_admin(uuid). No se ha cambiado nada.';
  end if;
end;
$$;

-- ─── 1. Estados y columnas ──────────────────────────────────────────────────
alter table public.ocr_trabajos drop constraint if exists ocr_trabajos_estado;
alter table public.ocr_trabajos add constraint ocr_trabajos_estado check (estado in
  ('pendiente', 'pagina1', 'paginas', 'consolidando', 'completado', 'duplicado', 'fallido', 'cancelado',
   'programado', 'revisando'));

alter table public.ocr_trabajos
  add column if not exists nocturna_dia       date,
  add column if not exists fallos_nocturnos   smallint not null default 0,
  add column if not exists no_antes_de        timestamptz,
  add column if not exists ultimo_error       text,
  add column if not exists releer_todo        boolean not null default false,
  add column if not exists revision_ia        jsonb,
  add column if not exists revision_pedida_at timestamptz,
  add column if not exists revision_intentos  smallint not null default 0;

comment on column public.ocr_trabajos.nocturna_dia is
  'Lectura nocturna: día (Madrid) de la tanda que le dio paso. NULL = aún espera a las 03:00, o se leyó al momento.';
comment on column public.ocr_trabajos.fallos_nocturnos is
  'Lectura nocturna: veces que ha fallado. Hasta 3 se reintenta solo; al cuarto fallo lo revisa Claude.';
comment on column public.ocr_trabajos.revision_ia is
  'Lectura nocturna: diagnóstico de Claude tras fallar los 3 reintentos (causa, explicacion, solucionable, accion).';

create index if not exists ocr_trabajos_nocturna_idx on public.ocr_trabajos (created_at)
  where estado in ('programado', 'revisando');
create index if not exists ocr_trabajos_nocturna_dia_idx on public.ocr_trabajos (nocturna_dia)
  where nocturna_dia is not null;

create table if not exists public.facturas_lectura_config (
  id             boolean primary key default true check (id),
  nocturna       boolean not null default true,
  actualizado_en timestamptz not null default now()
);
comment on table public.facturas_lectura_config is
  'Una fila. nocturna = true: lo que se sube espera a las 03:00 (20270107100000). false: se lee al momento.';
insert into public.facturas_lectura_config (id) values (true) on conflict (id) do nothing;
alter table public.facturas_lectura_config enable row level security;
revoke all on public.facturas_lectura_config from public, anon, authenticated;
grant select, update on public.facturas_lectura_config to service_role;

-- ─── 2. ¿Cómo se lee lo que se sube ahora? (lo pregunta procesar-factura) ───
create or replace function public.ocr_lectura_modo()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when coalesce((select c.nocturna from public.facturas_lectura_config c limit 1), true)
              then 'nocturna' else 'inmediata' end;
$$;
revoke all on function public.ocr_lectura_modo() from public, anon, authenticated;
grant execute on function public.ocr_lectura_modo() to service_role;

-- ─── 3. La cola de la noche: de uno en uno ──────────────────────────────────
create or replace function public.ocr_nocturna_avanzar()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  c_max_revisiones constant integer := 2;
  t         public.ocr_trabajos%rowtype;
  r         record;
  v_url     text;
  v_secreto text;
  v_p1      text;
  n         integer := 0;
begin
  -- Solo un proceso mueve la cola a la vez; el que no entra no espera.
  if not pg_try_advisory_xact_lock(hashtextextended('ocr_nocturna_avanzar', 0)) then
    return 0;
  end if;

  -- A. Documentos que esperan el diagnóstico de Claude: se pide (y se repite una vez si no contesta en 4 minutos).
  if exists (select 1 from public.ocr_trabajos where estado = 'revisando') then
    v_url := public.url_funcion_edge('ocr-trabajo');
    select s.decrypted_secret into v_secreto
      from vault.decrypted_secrets s where s.name = 'ocr_trabajos_secret' limit 1;
    for r in
      select id, revision_intentos from public.ocr_trabajos
       where estado = 'revisando'
         and (revision_pedida_at is null or revision_pedida_at < now() - interval '4 minutes')
       order by created_at
       limit 5
       for update skip locked
    loop
      if r.revision_intentos >= c_max_revisiones or v_url is null or coalesce(v_secreto, '') = '' then
        update public.ocr_trabajos
           set estado = 'fallido', terminado_at = now(), lease_hasta = null,
               error = coalesce(ultimo_error, error),
               revision_ia = jsonb_build_object(
                 'solucionable', false, 'accion', 'ninguna', 'causa', 'sin_revision',
                 'explicacion', 'No se ha podido consultar a Claude para revisar el fallo.',
                 'revisado_en', now())
         where id = r.id;
      else
        perform net.http_post(
          url := v_url,
          headers := jsonb_build_object('Content-Type', 'application/json', 'x-ocr-secret', v_secreto),
          body := jsonb_build_object('modo', 'revisar', 'trabajo_id', r.id),
          timeout_milliseconds := 10000);
        update public.ocr_trabajos
           set revision_pedida_at = now(), revision_intentos = revision_intentos + 1
         where id = r.id;
      end if;
      n := n + 1;
    end loop;
  end if;

  -- B. Con un documento leyéndose o guardándose (de la noche o no), el siguiente espera.
  if exists (select 1 from public.ocr_trabajos where estado in ('pendiente', 'pagina1', 'paginas', 'consolidando')) then
    return n;
  end if;

  -- C. El siguiente de la tanda: primero los que no han fallado, por orden de subida.
  loop
    select * into t
      from public.ocr_trabajos
     where estado = 'programado' and nocturna_dia is not null
       and coalesce(no_antes_de, now()) <= now()
     order by fallos_nocturnos, created_at
     limit 1
     for update skip locked;
    exit when not found;

    if not public.ocr_trabajo_ficheros_presentes(t.id) then
      update public.ocr_trabajos
         set estado = 'fallido', terminado_at = now(), lease_hasta = null,
             error = 'Los ficheros de este documento ya no están en el servidor: hay que volver a subirlo.'
       where id = t.id;
      n := n + 1;
      continue;
    end if;

    -- Las páginas ya leídas se conservan (no se vuelven a pagar), salvo que Claude haya pedido releerlo entero.
    update public.ocr_trabajo_paginas
       set estado = 'pendiente', intentos = 0, error = null, lease_hasta = null,
           despachada_at = null, no_antes_de = now()
     where trabajo_id = t.id and (t.releer_todo or estado <> 'completada');
    select estado into v_p1 from public.ocr_trabajo_paginas where trabajo_id = t.id and numero = 1;
    update public.ocr_trabajos
       set estado = case when v_p1 = 'completada' then 'paginas' else 'pagina1' end,
           error = null, resultado = null, terminado_at = null, lease_hasta = null,
           consolidar_despachado_at = null, intentos_consolidacion = 0,
           contexto_p1 = case when t.releer_todo then null else contexto_p1 end,
           ronda_relectura = case when t.releer_todo then 0 else ronda_relectura end,
           releer_todo = false, no_antes_de = null,
           limite_at = now() + interval '15 minutes'
     where id = t.id;
    perform public.ocr_despachar(t.id);
    n := n + 1;
    exit;
  end loop;
  return n;
end;
$function$;
comment on function public.ocr_nocturna_avanzar() is
  'Lectura nocturna de facturas (20270107100000): pide a Claude los diagnósticos pendientes y da paso al siguiente documento de la tanda si no hay ninguno en marcha. Solo service_role.';
revoke all on function public.ocr_nocturna_avanzar() from public, anon, authenticated;
grant execute on function public.ocr_nocturna_avanzar() to service_role;

-- Arranque de la tanda (pg_cron a las 03:00 de Madrid; p_forzar: a cualquier hora).
create or replace function public.ocr_nocturna_iniciar(p_forzar boolean default false)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  v_ahora timestamp := now() at time zone 'Europe/Madrid';
  v_n     integer;
begin
  -- De 03:00 a 05:59: lo que se suba a esas horas entra en la tanda en marcha.
  if not coalesce(p_forzar, false) and extract(hour from v_ahora) not between 3 and 5 then
    return 'fuera de hora';
  end if;
  update public.ocr_trabajos
     set nocturna_dia = v_ahora::date
   where estado = 'programado' and nocturna_dia is null;
  get diagnostics v_n = row_count;
  perform public.ocr_nocturna_avanzar();
  return v_n || ' documentos';
end;
$function$;
revoke all on function public.ocr_nocturna_iniciar(boolean) from public, anon, authenticated;
grant execute on function public.ocr_nocturna_iniciar(boolean) to service_role;

-- El super admin lanza la tanda sin esperar a las 03:00 (botón de Tareas programadas).
create or replace function public.ocr_nocturna_leer_ahora()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  v_n integer;
begin
  if not coalesce(public.is_super_admin(auth.uid()), false) then
    raise exception 'Solo el super admin puede lanzar la lectura de facturas.' using errcode = '42501';
  end if;
  select count(*) into v_n from public.ocr_trabajos where estado = 'programado' and nocturna_dia is null;
  perform public.ocr_nocturna_iniciar(true);
  return jsonb_build_object('ok', true, 'documentos', v_n);
end;
$function$;
revoke all on function public.ocr_nocturna_leer_ahora() from public, anon;
grant execute on function public.ocr_nocturna_leer_ahora() to authenticated, service_role;

-- ─── 4. Un fallo de la tanda no es el final: 3 reintentos y después Claude ──
create or replace function public.ocr_trabajos_fallo_nocturno()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tal_cual public.ocr_trabajos%rowtype := new;
begin
  if new.estado = 'fallido' and old.estado in ('pendiente', 'pagina1', 'paginas', 'consolidando')
     and old.nocturna_dia is not null then
    new.fallos_nocturnos := old.fallos_nocturnos + 1;
    new.ultimo_error := left(coalesce(nullif(btrim(new.error), ''), nullif(btrim(old.error), ''), '(sin mensaje)'), 2000);
    -- Ya lo revisó Claude (este era el intento de después) o no quedan sus ficheros: fallo definitivo.
    if old.revision_ia is not null or not public.ocr_trabajo_ficheros_presentes(new.id) then
      return new;
    end if;
    if new.fallos_nocturnos <= 3 then
      new.estado := 'programado';
      new.no_antes_de := now() + make_interval(mins => new.fallos_nocturnos);
    else
      new.estado := 'revisando';
      new.revision_pedida_at := null;
      new.revision_intentos := 0;
    end if;
    new.error := new.ultimo_error;
    new.resultado := null;
    new.terminado_at := null;
    new.lease_hasta := null;
  end if;
  return new;
exception when others then
  -- Nunca debe impedir que el fallo quede apuntado: sin reintento, queda «fallido» como antes.
  raise warning 'ocr_trabajos_fallo_nocturno: %', sqlerrm;
  return v_tal_cual;
end;
$$;
revoke all on function public.ocr_trabajos_fallo_nocturno() from public, anon, authenticated;

drop trigger if exists trg_ocr_trabajos_fallo_nocturno on public.ocr_trabajos;
create trigger trg_ocr_trabajos_fallo_nocturno before update of estado on public.ocr_trabajos
  for each row execute function public.ocr_trabajos_fallo_nocturno();

-- Cuando un documento deja de estar en marcha, entra el siguiente de la tanda sin esperar al cron de cada minuto.
create or replace function public.ocr_trabajos_nocturna_siguiente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    if old.estado in ('pendiente', 'pagina1', 'paginas', 'consolidando')
       and new.estado not in ('pendiente', 'pagina1', 'paginas', 'consolidando')
       and exists (select 1 from public.ocr_trabajos
                    where estado in ('programado', 'revisando') and nocturna_dia is not null) then
      perform public.ocr_nocturna_avanzar();
    end if;
  exception when others then
    -- Nunca debe impedir que un documento termine: el cron de cada minuto lo reintenta.
    raise warning 'ocr_trabajos_nocturna_siguiente: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.ocr_trabajos_nocturna_siguiente() from public, anon, authenticated;

drop trigger if exists trg_ocr_trabajos_nocturna_siguiente on public.ocr_trabajos;
create trigger trg_ocr_trabajos_nocturna_siguiente after update of estado on public.ocr_trabajos
  for each row execute function public.ocr_trabajos_nocturna_siguiente();

-- ─── 5. El diagnóstico de Claude (lo guarda la función ocr-trabajo, modo «revisar») ──
create or replace function public.ocr_nocturna_aplicar_revision(p_trabajo_id uuid, p_revision jsonb)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  t        public.ocr_trabajos%rowtype;
  v_accion text := coalesce(p_revision ->> 'accion', 'ninguna');
  v_rev    jsonb := coalesce(p_revision, '{}'::jsonb) || jsonb_build_object('revisado_en', now());
  v_estado text;
begin
  select * into t from public.ocr_trabajos where id = p_trabajo_id for update;
  if not found or t.estado <> 'revisando' then
    return null;
  end if;
  if coalesce((p_revision ->> 'solucionable')::boolean, false)
     and v_accion in ('reintentar', 'releer')
     and public.ocr_trabajo_ficheros_presentes(t.id) then
    v_estado := 'programado';
    update public.ocr_trabajos
       set estado = 'programado', revision_ia = v_rev, releer_todo = (v_accion = 'releer'), no_antes_de = now()
     where id = t.id;
  else
    v_estado := 'fallido';
    update public.ocr_trabajos
       set estado = 'fallido', revision_ia = v_rev, terminado_at = now(), lease_hasta = null,
           error = coalesce(ultimo_error, error)
     where id = t.id;
  end if;
  perform public.ocr_nocturna_avanzar();
  return v_estado;
end;
$function$;
revoke all on function public.ocr_nocturna_aplicar_revision(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ocr_nocturna_aplicar_revision(uuid, jsonb) to service_role;

-- ─── 6. El cron de cada minuto empuja la cola de la noche ───────────────────
--     Se añade un paso al final de reanudar_trabajos_ocr sin tocar el resto (mismo método que 20261212520000).
do $mig$
declare
  v_def text;
  a     text := E'  return n;\nend;';
begin
  v_def := replace(pg_get_functiondef('public.reanudar_trabajos_ocr()'::regprocedure), E'\r', '');
  if position('ocr_nocturna_avanzar' in v_def) > 0 then
    return; -- ya aplicado
  end if;
  if (length(v_def) - length(replace(v_def, a, ''))) <> length(a) then
    raise exception 'facturas_lectura_nocturna: reanudar_trabajos_ocr no acaba como se esperaba. No se ha cambiado nada.';
  end if;
  v_def := replace(v_def, a, $b$  -- 6. Lectura nocturna (20270107100000): arranca la tanda si el cron de las 03:00 no salió y da paso al siguiente.
  if exists (select 1 from public.ocr_trabajos where estado = 'programado' and nocturna_dia is null)
     and extract(hour from (now() at time zone 'Europe/Madrid')) between 3 and 5 then
    perform public.ocr_nocturna_iniciar(false);
  end if;
  if exists (select 1 from public.ocr_trabajos where estado in ('programado', 'revisando') and nocturna_dia is not null) then
    n := n + public.ocr_nocturna_avanzar();
  end if;
  return n;
end;$b$);
  execute v_def;
end
$mig$;

-- ─── 7. Tickets: fuera los automáticos de documentos ────────────────────────
--     (Las funciones se quedan; los tickets que ya existen no se borran: el panel deja de enseñarlos.)
drop trigger if exists trg_ocr_trabajos_ticket_fallo on public.ocr_trabajos;
do $$
begin
  if to_regclass('public.facturas') is not null then
    drop trigger if exists trg_facturas_ticket_revision on public.facturas;
  end if;
end;
$$;

-- ─── 8. Tareas programadas: la tarea nueva y su último resultado ────────────
create or replace function public.tareas_programadas_estado()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_jobs    text[] := array['chat-ia-revision-diaria', 'logs-drive-semanal', 'procesar-logs-web', 'facturas-lectura-nocturna'];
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
  v_dia     date;
  v_tanda   jsonb;
  v_lectura jsonb;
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

  -- Lectura nocturna de facturas (20270107100000): lo que espera a las 03:00 y cómo fue la última tanda.
  select max(nocturna_dia) into v_dia from public.ocr_trabajos where nocturna_dia is not null;
  if v_dia is not null then
    select jsonb_build_object(
             'dia', v_dia,
             'total', count(*),
             'leidas', count(*) filter (where estado = 'completado'),
             'duplicadas', count(*) filter (where estado = 'duplicado'),
             'fallidas', count(*) filter (where estado = 'fallido'),
             'canceladas', count(*) filter (where estado = 'cancelado'),
             'en_cola', count(*) filter (where estado in ('programado', 'revisando', 'pendiente', 'pagina1', 'paginas', 'consolidando')),
             'reintentos', coalesce(sum(fallos_nocturnos), 0),
             'revisadas_ia', count(*) filter (where revision_ia is not null),
             'ultimo_fin', max(terminado_at))
      into v_tanda
      from public.ocr_trabajos where nocturna_dia = v_dia;
  end if;
  v_lectura := jsonb_build_object(
    'nocturna', public.ocr_lectura_modo() = 'nocturna',
    'esperando', (select count(*) from public.ocr_trabajos where estado = 'programado' and nocturna_dia is null),
    'tanda', v_tanda);

  return jsonb_build_object(
    'ahora', now(),
    'cron', v_cron,
    'tareas', v_tareas,
    'revision_ia', v_ia,
    'logs_diarios', v_logs,
    'lectura_facturas', v_lectura);
end;
$$;

comment on function public.tareas_programadas_estado() is
  'Super Admin › Tickets › Tareas programadas (20270105100000, 20270107100000): estado de las tareas de pg_cron que salen en la pantalla y su último resultado. Solo lectura, solo super admin.';

revoke all on function public.tareas_programadas_estado() from public, anon;
grant execute on function public.tareas_programadas_estado() to authenticated, service_role;

-- ─── 9. pg_cron: 03:00 de Madrid (01:00 UTC en verano, 02:00 UTC en invierno) ──
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'facturas-lectura-nocturna';
    perform cron.schedule('facturas-lectura-nocturna', '0 1,2 * * *', $cron$ select public.ocr_nocturna_iniciar(); $cron$);
  end if;
end;
$$;

commit;

do $$ begin raise notice 'facturas_lectura_nocturna: aplicada'; end $$;
