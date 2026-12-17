set client_encoding = 'UTF8';
-- ============================================================================
-- 20270102100000_chat_ia_revision_diaria — Revisión diaria del chat IA de Facturas
-- ----------------------------------------------------------------------------
-- Petición del dueño (17/12/2026): «Genera una tarea todos los días programada que vea las preguntas a la IA que le
-- han hecho y revise si ha funcionado bien y ha dado una respuesta correcta o no».
--
-- Cada mañana (a partir de las 07:00 de Madrid) la Edge Function revisar-chat-ia coge las respuestas del copiloto de
-- Facturas del día anterior (mensajes_chat), REPITE las consultas que hizo la IA (mismas herramientas y argumentos,
-- para tener los datos reales y no fiarse de lo que dijo) y otra IA, más estricta, valora cada respuesta:
-- correcta, mejorable, incorrecta o fallo técnico, con el motivo y lo que debería haber contestado.
--
-- 1. chat_ia_revisiones: una fila por respuesta revisada (única por mensaje). El dueño la confirma («Sí, está mal») o
--    la descarta («Está bien») desde Facturas › Análisis › Revisión IA: solo la columna `decision`; quién y cuándo los
--    pone un trigger. Los confirmados son los que pasan a la batería de evaluación del chat.
-- 2. chat_ia_revision_dias: un día por fila (cuántas había, cuántas revisadas, cuándo terminó o el último error).
-- 3. chat_ia_revision_pendientes(dia, limite): las respuestas de ese día (Madrid) sin revisar, con su pregunta, los
--    turnos anteriores, la traza de herramientas, el 👍/👎 y si el usuario volvió a preguntar enseguida.
-- 4. chat_ia_revision_disparar(dia, forzar) + pg_cron «chat-ia-revision-diaria» (cada 10 min): solo actúa desde las
--    07:00 de Madrid, una vez terminado el día no vuelve a llamar, y no se pisa con una revisión en marcha (9 min).
--    Si un día tiene muchas preguntas, cada llamada revisa un lote y la siguiente sigue donde se quedó.
--    Vault: project_url y ocr_trabajos_secret (los mismos que logs-drive y Telegram).
--
-- Solo lee las conversaciones: no cambia nada del chat ni de las facturas.
-- CÓMO SE APLICA: en PRODUCCIÓN (haqmmdfdzzatdnrrcgez) cuando el dueño acepte la release; se pega en el SQL Editor.
-- Sin pg_cron (PGlite) no programa nada. Idempotente. Tiene que terminar en «chat_ia_revision_diaria: aplicada».
-- Deshacer: supabase/rollbacks/20270102100000_chat_ia_revision_diaria_ROLLBACK.sql
-- Pruebas:  npm run test:chat-ia-revision:db (PGlite)
-- ============================================================================
begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.mensajes_chat') is null or to_regclass('public.chat_feedback') is null
     or to_regprocedure('public.can_read_section(text)') is null or to_regprocedure('public.can_write_section(text)') is null then
    raise exception 'chat_ia_revision_diaria: faltan mensajes_chat, chat_feedback (20261123200000) o can_read_section / can_write_section. No se ha cambiado nada.';
  end if;
end;
$$;

-- ─── 1. Revisiones ──────────────────────────────────────────────────────────
create table if not exists public.chat_ia_revisiones (
  id                 bigint generated always as identity primary key,
  mensaje_id         uuid not null unique,
  pregunta_id        uuid,
  conversacion_id    uuid,
  dia                date not null,
  preguntado_en      timestamptz,
  pregunta           text not null check (char_length(pregunta) <= 16000),
  respuesta          text not null check (char_length(respuesta) <= 40000),
  herramientas       jsonb not null default '[]'::jsonb check (jsonb_typeof(herramientas) = 'array'),
  veredicto          text not null check (veredicto in ('correcta', 'mejorable', 'incorrecta', 'fallo_tecnico', 'sin_valorar')),
  tipo_fallo         text check (tipo_fallo is null or char_length(tipo_fallo) <= 40),
  motivo             text check (motivo is null or char_length(motivo) <= 2000),
  respuesta_correcta text check (respuesta_correcta is null or char_length(respuesta_correcta) <= 4000),
  confianza          numeric(3, 2) check (confianza is null or confianza between 0 and 1),
  senales            jsonb not null default '{}'::jsonb check (jsonb_typeof(senales) = 'object'),
  modelo_revisor     text check (modelo_revisor is null or char_length(modelo_revisor) <= 80),
  decision           text not null default 'pendiente' check (decision in ('pendiente', 'confirmado', 'descartado')),
  decidido_por       uuid,
  decidido_at        timestamptz,
  created_at         timestamptz not null default now()
);

comment on table public.chat_ia_revisiones is
  'Revisión diaria del copiloto de Facturas (20270102100000): una fila por respuesta, con el veredicto de revisar-chat-ia y la decisión del dueño.';
comment on column public.chat_ia_revisiones.senales is
  'Pistas sin IA: valoracion (👍 1 / 👎 -1), comentario, repregunta (volvió a preguntar en < 3 min), aviso (error / sin_datos), datos_cambiados.';

create index if not exists chat_ia_revisiones_dia on public.chat_ia_revisiones (dia desc, veredicto);

create or replace function public.chat_ia_revisiones_decision()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.decision is distinct from old.decision then
    new.decidido_por := case when new.decision = 'pendiente' then null else auth.uid() end;
    new.decidido_at  := case when new.decision = 'pendiente' then null else now() end;
  end if;
  return new;
end;
$$;
revoke all on function public.chat_ia_revisiones_decision() from public, anon, authenticated;

drop trigger if exists trg_chat_ia_revisiones_decision on public.chat_ia_revisiones;
create trigger trg_chat_ia_revisiones_decision before update on public.chat_ia_revisiones
  for each row execute function public.chat_ia_revisiones_decision();

-- ─── 2. Días revisados ──────────────────────────────────────────────────────
create table if not exists public.chat_ia_revision_dias (
  dia             date primary key,
  total           integer not null default 0,
  revisadas       integer not null default 0,
  ultimo_intento  timestamptz,
  terminado_en    timestamptz,
  error           text check (error is null or char_length(error) <= 1000)
);

comment on table public.chat_ia_revision_dias is
  'Un día por fila de la revisión diaria del chat IA (20270102100000): terminado_en = no queda nada por revisar.';

-- ─── 3. RLS y permisos ──────────────────────────────────────────────────────
alter table public.chat_ia_revisiones enable row level security;
alter table public.chat_ia_revision_dias enable row level security;

drop policy if exists chat_ia_revisiones_select on public.chat_ia_revisiones;
create policy chat_ia_revisiones_select on public.chat_ia_revisiones for select to authenticated
  using ((select public.can_read_section('facturas')));
drop policy if exists chat_ia_revisiones_update on public.chat_ia_revisiones;
create policy chat_ia_revisiones_update on public.chat_ia_revisiones for update to authenticated
  using ((select public.can_write_section('facturas')))
  with check ((select public.can_write_section('facturas')));
drop policy if exists chat_ia_revision_dias_select on public.chat_ia_revision_dias;
create policy chat_ia_revision_dias_select on public.chat_ia_revision_dias for select to authenticated
  using ((select public.can_read_section('facturas')));

revoke all on public.chat_ia_revisiones, public.chat_ia_revision_dias from anon, authenticated;
grant select on public.chat_ia_revisiones, public.chat_ia_revision_dias to authenticated;
grant update (decision) on public.chat_ia_revisiones to authenticated;
grant all on public.chat_ia_revisiones, public.chat_ia_revision_dias to service_role;

do $$
begin
  if to_regprocedure('private.sesion_panel_permitida()') is not null then
    drop policy if exists "acceso_panel_no_bloqueado" on public.chat_ia_revisiones;
    create policy "acceso_panel_no_bloqueado" on public.chat_ia_revisiones as restrictive for all to authenticated
      using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
    drop policy if exists "acceso_panel_no_bloqueado" on public.chat_ia_revision_dias;
    create policy "acceso_panel_no_bloqueado" on public.chat_ia_revision_dias as restrictive for all to authenticated
      using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
  end if;
end;
$$;

-- ─── 4. Lo que queda por revisar de un día ──────────────────────────────────
-- Una respuesta = un mensaje `assistant` cuyo mensaje anterior en la conversación es del usuario (su pregunta).
-- Devuelve { total, pendientes, lote: [...] } con el lote en orden de hora.
create or replace function public.chat_ia_revision_pendientes(p_dia date, p_limite integer default 12)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ventana as (
    select (p_dia::timestamp at time zone 'Europe/Madrid') as desde,
           ((p_dia + 1)::timestamp at time zone 'Europe/Madrid') as hasta
  ),
  convs as (
    select distinct mc.conversacion_id
      from public.mensajes_chat mc, ventana v
     where mc.conversacion_id is not null and mc.created_at >= v.desde and mc.created_at < v.hasta
  ),
  m as (
    select mc.id, mc.conversacion_id, mc.role, mc.content, mc.adjuntos, mc.created_at,
           row_number() over w as n,
           lag(mc.id) over w as prev_id, lag(mc.role) over w as prev_role,
           lag(mc.content) over w as prev_content, lag(mc.created_at) over w as prev_at,
           lead(mc.role) over w as next_role, lead(mc.content) over w as next_content, lead(mc.created_at) over w as next_at
      from public.mensajes_chat mc
     where mc.conversacion_id in (select conversacion_id from convs)
    window w as (partition by mc.conversacion_id order by mc.created_at, mc.id)
  ),
  respuestas as (
    select m.*
      from m, ventana v
     where m.role = 'assistant' and m.prev_role = 'user'
       and m.created_at >= v.desde and m.created_at < v.hasta
       and coalesce(btrim(m.prev_content), '') <> ''
  ),
  pendientes as (
    select r.* from respuestas r
     where not exists (select 1 from public.chat_ia_revisiones x where x.mensaje_id = r.id)
  ),
  lote as (
    select p.* from pendientes p order by p.created_at, p.id limit greatest(1, least(coalesce(p_limite, 12), 50))
  )
  select jsonb_build_object(
    'total', (select count(*) from respuestas),
    'pendientes', (select count(*) from pendientes),
    'lote', coalesce((
      select jsonb_agg(jsonb_build_object(
               'mensaje_id', l.id,
               'pregunta_id', l.prev_id,
               'conversacion_id', l.conversacion_id,
               'preguntado_en', l.prev_at,
               'respondido_en', l.created_at,
               'pregunta', left(l.prev_content, 16000),
               'respuesta', left(l.content, 40000),
               'adjuntos', coalesce(l.adjuntos, '[]'::jsonb),
               -- Los 6 mensajes anteriores a la pregunta (el hilo), recortados.
               'historial', coalesce((
                  select jsonb_agg(jsonb_build_object('rol', h.role, 'contenido', left(h.content, 1500)) order by h.n)
                    from m h
                   where h.conversacion_id = l.conversacion_id and h.n between l.n - 7 and l.n - 2), '[]'::jsonb),
               'siguiente', case when l.next_role = 'user'
                                 then jsonb_build_object('contenido', left(l.next_content, 1500),
                                                         'segundos', extract(epoch from (l.next_at - l.created_at))::int)
                            end,
               'feedback', (select jsonb_agg(jsonb_build_object('valoracion', f.valoracion, 'comentario', f.comentario))
                              from public.chat_feedback f where f.mensaje_id = l.id)
             ) order by l.created_at, l.id)
        from lote l), '[]'::jsonb)
  )
$$;
revoke all on function public.chat_ia_revision_pendientes(date, integer) from public, anon, authenticated;
grant execute on function public.chat_ia_revision_pendientes(date, integer) to service_role;

-- ─── 5. Disparo diario ──────────────────────────────────────────────────────
-- Sin día: el de ayer (Madrid) y solo desde las 07:00. Devuelve qué ha hecho:
-- no_toca · hecho · en_curso · sin_vault · llamada AAAA-MM-DD.
create or replace function public.chat_ia_revision_disparar(p_dia date default null, p_forzar boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ahora   timestamp := now() at time zone 'Europe/Madrid';
  v_dia     date := p_dia;
  v_fila    public.chat_ia_revision_dias%rowtype;
  v_url     text;
  v_secreto text;
begin
  if v_dia is null then
    if not coalesce(p_forzar, false) and extract(hour from v_ahora) < 7 then
      return 'no_toca';
    end if;
    v_dia := v_ahora::date - 1;
  end if;

  select * into v_fila from public.chat_ia_revision_dias where dia = v_dia;
  if not coalesce(p_forzar, false) then
    if v_fila.terminado_en is not null then return 'hecho'; end if;
    if v_fila.ultimo_intento is not null and v_fila.ultimo_intento > now() - interval '9 minutes' then return 'en_curso'; end if;
  end if;

  if to_regclass('vault.decrypted_secrets') is null or not exists (select 1 from pg_namespace where nspname = 'net') then
    return 'sin_vault';
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''project_url'' limit 1' into v_url;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''ocr_trabajos_secret'' limit 1' into v_secreto;
  if coalesce(v_url, '') = '' or coalesce(v_secreto, '') = '' then
    return 'sin_vault';
  end if;

  insert into public.chat_ia_revision_dias (dia, ultimo_intento) values (v_dia, now())
  on conflict (dia) do update set ultimo_intento = excluded.ultimo_intento;

  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 150000)'
    using rtrim(v_url, '/') || '/functions/v1/revisar-chat-ia',
          jsonb_build_object('Content-Type', 'application/json', 'x-ocr-secret', v_secreto),
          jsonb_build_object('accion', 'revisar', 'dia', v_dia::text);
  return 'llamada ' || v_dia::text;
end;
$$;
revoke all on function public.chat_ia_revision_disparar(date, boolean) from public, anon, authenticated;
grant execute on function public.chat_ia_revision_disparar(date, boolean) to service_role;

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'chat-ia-revision-diaria';
    perform cron.schedule('chat-ia-revision-diaria', '*/10 * * * *', $cron$ select public.chat_ia_revision_disparar(); $cron$);
  end if;
end;
$$;

do $$ begin raise notice 'chat_ia_revision_diaria: aplicada'; end $$;

commit;

-- VERIFICACIÓN (solo lectura):
--   select jobname, schedule, active from cron.job where jobname = 'chat-ia-revision-diaria';
--   select * from public.chat_ia_revision_dias order by dia desc limit 7;
--   select dia, veredicto, count(*) from public.chat_ia_revisiones group by 1, 2 order by 1 desc, 2;
