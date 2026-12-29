set client_encoding = 'UTF8';
-- Deshace 20270109100000_avisos_revision_nocturna: se acaba la revisión de avisos de madrugada.
--   · Lo que la revisión ya corrigió o borró NO se deshace aquí: antes de pegar esto, deshaz desde el panel
--     (Tareas programadas › Revisión de avisos › «Deshacer») los casos que quieras recuperar, porque las copias
--     viven en avisos_revision_casos y esta vuelta atrás borra esa tabla.
--   · Tareas programadas deja de enseñar la tarea.
begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'avisos-revision-nocturna';
  end if;
end;
$$;

-- tareas_programadas_estado sin la tarea ni el resumen.
do $mig$
declare
  v_def text;
begin
  if to_regprocedure('public.tareas_programadas_estado()') is not null then
    v_def := replace(pg_get_functiondef('public.tareas_programadas_estado()'::regprocedure), E'\r', '');
    if position('avisos-revision-nocturna' in v_def) > 0 then
      v_def := replace(v_def, $a$'facturas-lectura-nocturna', 'avisos-revision-nocturna']$a$, $a$'facturas-lectura-nocturna']$a$);
      v_def := replace(v_def, $a$'lectura_facturas', v_lectura, 'revision_avisos', public.avisos_revision_resumen())$a$,
                              $a$'lectura_facturas', v_lectura)$a$);
      if position('avisos' in v_def) > 0 then
        raise exception 'rollback avisos_revision_nocturna: tareas_programadas_estado no tiene el texto esperado. No se ha cambiado nada.';
      end if;
      execute v_def;
      revoke all on function public.tareas_programadas_estado() from public, anon;
      grant execute on function public.tareas_programadas_estado() to authenticated, service_role;
    end if;
  end if;
end
$mig$;

drop function if exists public.avisos_revision_deshacer(bigint);
drop function if exists public.avisos_revision_resultados(date);
drop function if exists public.avisos_revision_ahora();
drop function if exists public.avisos_revision_disparar(boolean);
drop function if exists public.avisos_revision_cerrar(date, text);
drop function if exists public.avisos_revision_aplicar(bigint, jsonb);
drop function if exists public.avisos_revision_marcar_vistos(uuid[]);
drop function if exists public.avisos_revision_fallo(bigint, text);
drop function if exists public.avisos_revision_lote(date, integer);
drop function if exists public.avisos_revision_preparar(date);
drop function if exists public.avisos_revision_proveedores_parecidos(text, bigint);
drop function if exists public.avisos_revision_resumen();
drop function if exists public.avisos_revision_restaurar_fila(regclass, jsonb);
drop function if exists public.avisos_revision_respaldo(bigint);
drop table if exists public.avisos_revision_casos;
drop table if exists public.avisos_revision_tandas;
drop table if exists public.avisos_revision_config;

commit;

do $$ begin raise notice 'avisos_revision_nocturna: deshecha'; end $$;
