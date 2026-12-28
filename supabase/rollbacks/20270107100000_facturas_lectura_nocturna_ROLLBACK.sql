set client_encoding = 'UTF8';
-- Deshace 20270107100000_facturas_lectura_nocturna: todo vuelve a leerse al momento de subirlo.
--   · Lo que estuviera esperando a las 03:00 pasa a la cola normal y se lee ya (de 2 en 2, como antes).
--   · Lo que esperaba el diagnóstico de Claude queda «fallido» (se puede reintentar desde el panel).
--   · Vuelven los tickets automáticos de documentos («Lectura fallida» y «Revisar factura…»).
--   · Para que Tareas programadas deje de pedir la tarea nueva, vuelve a aplicar después
--     supabase/migrations/20270105100000_tareas_programadas_estado.sql.
-- Antes hay que desplegar las funciones procesar-factura y ocr-trabajo de la versión anterior, o poner
-- facturas_lectura_config.nocturna = false y esperar a que no quede nada «programado».
begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'facturas-lectura-nocturna';
  end if;
end;
$$;

drop trigger if exists trg_ocr_trabajos_fallo_nocturno on public.ocr_trabajos;
drop trigger if exists trg_ocr_trabajos_nocturna_siguiente on public.ocr_trabajos;

-- reanudar_trabajos_ocr sin el paso 6.
do $mig$
declare
  v_def text;
  v_ini integer;
  v_fin integer;
begin
  v_def := replace(pg_get_functiondef('public.reanudar_trabajos_ocr()'::regprocedure), E'\r', '');
  v_ini := position('  -- 6. Lectura nocturna (20270107100000)' in v_def);
  if v_ini > 0 then
    v_fin := position(E'  return n;\nend;' in substr(v_def, v_ini));
    if v_fin = 0 then
      raise exception 'rollback lectura nocturna: reanudar_trabajos_ocr no acaba como se esperaba. No se ha cambiado nada.';
    end if;
    execute substr(v_def, 1, v_ini - 1) || substr(v_def, v_ini + v_fin - 1);
  end if;
end
$mig$;

update public.ocr_trabajos
   set estado = 'fallido', terminado_at = now(), error = coalesce(ultimo_error, error)
 where estado = 'revisando';
update public.ocr_trabajos
   set estado = 'pendiente', limite_at = now() + interval '15 minutes'
 where estado = 'programado';

alter table public.ocr_trabajos drop constraint if exists ocr_trabajos_estado;
alter table public.ocr_trabajos add constraint ocr_trabajos_estado check (estado in
  ('pendiente', 'pagina1', 'paginas', 'consolidando', 'completado', 'duplicado', 'fallido', 'cancelado'));

drop function if exists public.ocr_nocturna_leer_ahora();
drop function if exists public.ocr_nocturna_aplicar_revision(uuid, jsonb);
drop function if exists public.ocr_nocturna_iniciar(boolean);
drop function if exists public.ocr_nocturna_avanzar();
drop function if exists public.ocr_trabajos_fallo_nocturno();
drop function if exists public.ocr_trabajos_nocturna_siguiente();
drop function if exists public.ocr_lectura_modo();
drop table if exists public.facturas_lectura_config;
drop index if exists public.ocr_trabajos_nocturna_idx;
drop index if exists public.ocr_trabajos_nocturna_dia_idx;
alter table public.ocr_trabajos
  drop column if exists nocturna_dia, drop column if exists fallos_nocturnos, drop column if exists no_antes_de,
  drop column if exists ultimo_error, drop column if exists releer_todo, drop column if exists revision_ia,
  drop column if exists revision_pedida_at, drop column if exists revision_intentos;

-- Tickets automáticos de documentos, como estaban.
do $$
begin
  if to_regprocedure('public.ocr_trabajos_ticket_fallo()') is not null then
    drop trigger if exists trg_ocr_trabajos_ticket_fallo on public.ocr_trabajos;
    create trigger trg_ocr_trabajos_ticket_fallo after update of estado on public.ocr_trabajos
      for each row execute function public.ocr_trabajos_ticket_fallo();
  end if;
  if to_regprocedure('public.facturas_ticket_revision()') is not null and to_regclass('public.facturas') is not null then
    drop trigger if exists trg_facturas_ticket_revision on public.facturas;
    create trigger trg_facturas_ticket_revision after insert or update of proveedor_id, fecha, total, alertas_validacion on public.facturas
      for each row execute function public.facturas_ticket_revision();
  end if;
end;
$$;

-- La cola normal da paso a lo que esperaba.
do $$
begin
  if to_regprocedure('public.ocr_despachar_cola()') is not null then
    perform public.ocr_despachar_cola();
  end if;
end;
$$;
commit;
do $$ begin raise notice 'facturas_lectura_nocturna: deshecha'; end $$;
