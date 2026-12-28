set client_encoding = 'UTF8';
-- ============================================================================
-- 20270108100000_avisos_revision_solo_dudas · «197 documentos con avisos sin revisar»
-- ----------------------------------------------------------------------------
-- Petición del dueño (28/12/2026): la cifra de «N documentos con avisos sin revisar» (campana,
-- Telegram y resumen semanal) cuenta documentos en los que no hay nada que hacer.
-- SELECT en producción (28/12): de 197, 68 solo llevan notas informativas (el local se ha supuesto,
-- el CIF se ha corregido con el de la ficha, no trae número y se guarda con uno provisional), 24 son
-- albaranes que ya están dentro de una factura (lo que cuenta es la factura), 17 son albaranes sin
-- total impreso o sin precios (no hay nada que comprobar hasta que llegue la factura) y 11 son
-- facturas de suministros (luz, agua, teléfono, banco, ITV) con el total leído pero con líneas de
-- consumo que no suman. El dueño decidió por tarjeta que ninguno de esos cuente.
-- Regla nueva, en un sitio: facturas_aviso_pide_revision(tipo, facturado_en_id, alertas, total, proveedor_id):
--   · un albarán ya facturado, o sin total, no cuenta;
--   · una factura con total de un proveedor marcado como suministro no cuenta;
--   · un documento cuenta solo si tiene algún aviso que NO sea informativo.
-- Informativos: extraccion_historica (ya no contaba), local_supuesto, cif_corregido,
-- cif_corregido_ficha y numero_ausente. Todo lo demás (descuadres, totales sin leer en facturas,
-- precios raros, páginas que faltan, sin fecha…) sigue contando.
-- proveedores.es_suministro (nuevo, false por defecto): se marca aquí por CIF a los ocho que hoy
-- dan esos avisos. Para añadir otro: update proveedores set es_suministro = true where id = …;
-- Se parchean las tres funciones sobre la definición que hay en la base, a continuación de la
-- condición de 20261221100000 (facturas_aviso_accionable); si no está ese texto, falla y no toca nada.
-- No borra ni cambia ningún documento ni sus avisos: en la ficha se siguen viendo todos.
-- Después: select public.facturas_generar_alertas();
-- Deshacer: supabase/rollbacks/20270108100000_avisos_revision_solo_dudas_ROLLBACK.sql
-- Test: node scripts/test-avisos-solo-dudas.mjs
-- ============================================================================
begin;
set local lock_timeout = '5s';

alter table public.proveedores add column if not exists es_suministro boolean not null default false;
comment on column public.proveedores.es_suministro is
  'Suministro (luz, agua, teléfono, banco…): sus facturas detallan consumos que no suman el total, así que no cuentan en «documentos con avisos sin revisar». 20270108100000.';

update public.proveedores
   set es_suministro = true
 where not es_suministro
   and cif_normalizado in ('A08000143',  -- Banco de Sabadell
                           'A53223764',  -- Hidraqua
                           'F03013257',  -- Cooperativa Eléctrica San Francisco de Asís
                           'A93135218',  -- Avatel
                           'A82009812',  -- Orange
                           'B31737422',  -- Acciona Green Energy
                           'A72599418',  -- SITVAL (ITV)
                           'A95000295'); -- TotalEnergies Clientes

create or replace function public.facturas_aviso_pide_revision(
  p_tipo text,
  p_facturado_en_id bigint,
  p_alertas jsonb,
  p_total numeric,
  p_proveedor_id bigint
) returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select not (p_tipo = 'albaran' and (p_facturado_en_id is not null or p_total is null))
     and not (p_tipo <> 'albaran' and p_total is not null
              and exists (select 1 from public.proveedores pv where pv.id = p_proveedor_id and pv.es_suministro))
     and jsonb_typeof(p_alertas) = 'array'
     and exists (select 1 from jsonb_array_elements(p_alertas) a
                  where coalesce(a ->> 'codigo', '') not in
                        ('extraccion_historica', 'local_supuesto', 'cif_corregido', 'cif_corregido_ficha', 'numero_ausente'))
$$;

revoke all on function public.facturas_aviso_pide_revision(text, bigint, jsonb, numeric, bigint) from public, anon, authenticated;

comment on function public.facturas_aviso_pide_revision(text, bigint, jsonb, numeric, bigint) is
  '¿Tiene este documento algo que revisar de verdad? No si es un albarán ya facturado o sin total, ni una factura con total de un proveedor de suministros, ni si todos sus avisos son informativos (local supuesto, CIF corregido, sin número). 20270108100000.';

do $mig$
declare
  v_ancla constant text := 'public.facturas_aviso_accionable(fa.import_clave, fa.fecha, v_hoy)';
  v_nuevo constant text := v_ancla || E'\n       and public.facturas_aviso_pide_revision(fa.tipo::text, fa.facturado_en_id, fa.alertas_validacion, fa.total, fa.proveedor_id)';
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
