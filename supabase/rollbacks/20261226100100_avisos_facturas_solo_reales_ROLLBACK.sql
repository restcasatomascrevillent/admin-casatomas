set client_encoding = 'UTF8';
-- Deshace 20261226100000_avisos_facturas_solo_reales: quita los cuatro añadidos (marcados con 20261226100000)
-- de las definiciones que hay en la base. Después: select public.facturas_generar_alertas();
begin;
set local lock_timeout = '5s';
do $patch$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.facturas_alertas_candidatas(date)'::regprocedure);
  if position('20261226100000' in v_def) > 0 then
    v_def := regexp_replace(v_def, '\n       -- 20261226100000: rebote\.[^\n]*\n       and not exists \(select 1 from compras cx\n[^\n]*\n[^\n]*\n[^\n]*\)', '');
    v_def := regexp_replace(v_def, '\n       -- 20261226100000: sin CIF[^\n]*\n[^\n]*\n       and d\.importe_prov >= 50', '');
    if position('20261226100000' in v_def) > 0 then
      raise exception 'rollback: no he podido quitar todo de facturas_alertas_candidatas';
    end if;
    execute v_def;
  end if;

  v_def := pg_get_functiondef('public.facturas_alertas_candidatas_extra(date)'::regprocedure);
  if position('20261226100000' in v_def) > 0 then
    v_def := regexp_replace(v_def, '\n       -- 20261226100000: rebote\.[^\n]*\n       and not exists \(select 1 from c cx\n[^\n]*\n[^\n]*\n[^\n]*\)', '');
    if position('20261226100000' in v_def) > 0 then
      raise exception 'rollback: no he podido quitar todo de facturas_alertas_candidatas_extra';
    end if;
    execute v_def;
  end if;

  v_def := pg_get_functiondef('public.avisos_telegram_hay_pendientes()'::regprocedure);
  if position('20261226100000' in v_def) > 0 then
    v_def := replace(v_def,
      'or (n.tipo = ''facturas_precio_sube'' and coalesce((n.datos ->> ''impacto_mes'')::numeric, 0) >= 5)) -- 20261226100000: subidas de 5 €/mes o más',
      'or n.tipo = ''facturas_precio_sube'')');
    execute v_def;
  end if;
end;
$patch$;
commit;
