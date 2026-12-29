set client_encoding = 'UTF8';
-- Deshace 20270108100000_avisos_revision_solo_dudas: «N documentos con avisos sin revisar» vuelve a
-- contar los avisos informativos, los albaranes ya facturados o sin total y los suministros.
-- Después: select public.facturas_generar_alertas();
begin;

do $rb$
declare
  v_firma text;
  v_def text;
  v_nueva text;
begin
  foreach v_firma in array array['public.facturas_alertas_candidatas(date)', 'public.facturas_alertas_tras_verificar(bigint[])', 'public.avisos_telegram_datos_semanal(date)'] loop
    if to_regprocedure(v_firma) is null then
      continue;
    end if;
    v_def := pg_get_functiondef(v_firma::regprocedure);
    v_nueva := regexp_replace(v_def, '\s+and public\.facturas_aviso_pide_revision\(fa\.tipo::text, fa\.facturado_en_id, fa\.alertas_validacion, fa\.total, fa\.proveedor_id\)', '', 'g');
    if v_nueva <> v_def then
      execute v_nueva;
    end if;
  end loop;
end
$rb$;

drop function if exists public.facturas_aviso_pide_revision(text, bigint, jsonb, numeric, bigint);
alter table public.proveedores drop column if exists es_suministro;

commit;
