-- Deshace 20270103100000_conocimiento_facturas (borra las tarifas, documentos y notas guardados).
-- Antes de aplicarlo: el chat de Facturas deja de tener comparar_tarifas, oportunidades_tarifas y
-- buscar_conocimiento (la Edge Function contesta con un error en esas herramientas hasta volver a la
-- versión anterior) y la pestaña Facturas › Conocimiento se queda vacía.
begin;
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'conocimiento-recomparar';
  end if;
end;
$$;
drop function if exists public.conocimiento_buscar_agente(text, integer);
drop function if exists public.conocimiento_oportunidades_agente(text, integer);
drop function if exists public.conocimiento_comparar_producto_agente(text, date);
drop function if exists public.conocimiento_borrar(uuid);
drop function if exists public.conocimiento_actualizar(uuid, jsonb);
drop function if exists public.conocimiento_recomparar_todas();
drop function if exists public.conocimiento_recomparar(uuid);
drop function if exists public.conocimiento_recomparar_interno(uuid);
drop function if exists public.conocimiento_guardar_documento_agente(jsonb);
drop function if exists public.conocimiento_guardar_tarifa_agente(jsonb);
drop function if exists public.conocimiento_palabras(text);
drop function if exists public.conocimiento_proveedor_id(text);
delete from public.chat_presupuestos where session_id = 'conocimiento';
drop table if exists public.conocimiento_fragmentos;
drop table if exists public.conocimiento_tarifa_lineas;
drop table if exists public.conocimiento_fuentes;
commit;
