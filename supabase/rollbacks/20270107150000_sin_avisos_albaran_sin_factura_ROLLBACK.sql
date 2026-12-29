set client_encoding = 'UTF8';
-- Deshace 20270107150000_sin_avisos_albaran_sin_factura: facturas_alertas_candidatas vuelve a
-- proponer los avisos de albaranes sin factura. Los avisos reaparecen en el siguiente
-- facturas_generar_alertas() (cada mañana, o: select public.facturas_generar_alertas();).
begin;
set local lock_timeout = '5s';
do $patch$
declare
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.facturas_alertas_candidatas(date)'::regprocedure);
  if position('20270107150000' in v_def) = 0 then
    raise notice 'sin_avisos_albaran_sin_factura: no estaba aplicada';
  else
    v_new := regexp_replace(v_def, '\n[^\n\r]*and false -- 20270107150000[^\n\r]*', '');
    if v_new = v_def or position('20270107150000' in v_new) > 0 then
      raise exception 'sin_avisos_albaran_sin_factura (rollback): no he podido quitar el parche. No se ha cambiado nada.';
    end if;
    execute v_new;
  end if;
end;
$patch$;
revoke all on function public.facturas_alertas_candidatas(date) from public, anon, authenticated;
grant execute on function public.facturas_alertas_candidatas(date) to service_role;
commit;
do $$ begin raise notice 'sin_avisos_albaran_sin_factura: deshecha'; end $$;
