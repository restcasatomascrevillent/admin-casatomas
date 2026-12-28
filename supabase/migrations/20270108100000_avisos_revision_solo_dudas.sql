set client_encoding = 'UTF8';
-- ============================================================================
-- 20270108100000_avisos_revision_solo_dudas · «197 documentos con avisos sin revisar»
-- ----------------------------------------------------------------------------
-- Petición del dueño (28/12/2026): la cifra de «N documentos con avisos sin revisar» (campana,
-- Telegram y resumen semanal) cuenta documentos en los que no hay nada que hacer.
-- SELECT en producción (28/12): de 197, 68 solo llevan notas informativas (el local se ha supuesto,
-- el CIF se ha corregido con el de la ficha, no trae número y se guarda con uno provisional) y 24
-- más son albaranes que ya están dentro de una factura (lo que cuenta es la factura). Quedan 105.
-- Regla nueva, en un sitio: facturas_aviso_pide_revision(tipo, facturado_en_id, alertas):
--   · un albarán ya facturado no cuenta;
--   · un documento cuenta solo si tiene algún aviso que NO sea informativo.
-- Informativos: extraccion_historica (ya no contaba), local_supuesto, cif_corregido,
-- cif_corregido_ficha y numero_ausente. Todo lo demás (descuadres, totales sin leer, precios
-- raros, páginas que faltan, sin fecha…) sigue contando.
-- Se parchean las tres funciones sobre la definición que hay en la base, a continuación de la
-- condición de 20261221100000 (facturas_aviso_accionable); si no está ese texto, falla y no toca nada.
-- No borra ni cambia ningún documento ni sus avisos: en la ficha se siguen viendo todos.
-- Después: select public.facturas_generar_alertas();
-- Deshacer: supabase/rollbacks/20270108100000_avisos_revision_solo_dudas_ROLLBACK.sql
-- Test: node scripts/test-avisos-solo-dudas.mjs
-- ============================================================================
begin;
set local lock_timeout = '5s';

create or replace function public.facturas_aviso_pide_revision(
  p_tipo text,
  p_facturado_en_id bigint,
  p_alertas jsonb
) returns boolean
language sql
immutable
parallel safe
set search_path = public, pg_temp
as $$
  select not (p_tipo = 'albaran' and p_facturado_en_id is not null)
     and jsonb_typeof(p_alertas) = 'array'
     and exists (select 1 from jsonb_array_elements(p_alertas) a
                  where coalesce(a ->> 'codigo', '') not in
                        ('extraccion_historica', 'local_supuesto', 'cif_corregido', 'cif_corregido_ficha', 'numero_ausente'))
$$;

revoke all on function public.facturas_aviso_pide_revision(text, bigint, jsonb) from public, anon, authenticated;

comment on function public.facturas_aviso_pide_revision(text, bigint, jsonb) is
  '¿Tiene este documento algo que revisar de verdad? No si es un albarán ya facturado ni si todos sus avisos son informativos (local supuesto, CIF corregido, sin número). 20270108100000.';

do $mig$
declare
  v_ancla constant text := 'public.facturas_aviso_accionable(fa.import_clave, fa.fecha, v_hoy)';
  v_nuevo constant text := v_ancla || E'\n       and public.facturas_aviso_pide_revision(fa.tipo::text, fa.facturado_en_id, fa.alertas_validacion)';
  v_firma text;
  v_def text;
  v_nueva text;
begin
  foreach v_firma in array array['public.facturas_alertas_candidatas(date)', 'public.facturas_alertas_tras_verificar(bigint[])',
                                 'public.avisos_telegram_datos_semanal(date)'] loop
    if to_regprocedure(v_firma) is null then
      if v_firma like '%semanal%' then continue; end if;
      raise exception '% no existe; no se toca nada', v_firma;
    end if;
    v_def := pg_get_functiondef(v_firma::regprocedure);
    if position('facturas_aviso_pide_revision' in v_def) > 0 then
      continue; -- ya aplicada
    end if;
    v_nueva := replace(v_def, v_ancla, v_nuevo);
    if v_nueva = v_def then
      raise exception '% no tiene el texto esperado del filtro de avisos (falta 20261221100000); no se toca', v_firma;
    end if;
    execute v_nueva;
  end loop;
end
$mig$;

commit;
