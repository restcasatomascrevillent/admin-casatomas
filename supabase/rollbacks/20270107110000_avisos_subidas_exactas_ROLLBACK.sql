set client_encoding = 'UTF8';
-- Deshace 20270107110000_avisos_subidas_exactas: quita el disparador y las funciones de la unidad, devuelve a
-- las líneas la unidad que tenían (productos_factura_unidades_respaldo) y quita los dos parches (marcados con
-- 20270107110000) de las definiciones que hay en la base. Después: select public.facturas_generar_alertas();
begin;
set local lock_timeout = '5s';
do $patch$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.facturas_alertas_candidatas(date)'::regprocedure);
  if position('20270107110000' in v_def) > 0 then
    v_def := regexp_replace(v_def, '\r?\n       -- 20270107110000: otra unidad\.[^\n]*\n       and not exists \(select 1 from compras cy\r?\n[^\n]*\n[^\n]*\n[^\n]*\n[^\n]*v_sub_pct / 100\)\)', '');
    if position('20270107110000' in v_def) > 0 then
      raise exception 'rollback: no he podido quitar la regla de facturas_alertas_candidatas';
    end if;
    execute v_def;
  end if;

  v_def := pg_get_functiondef('public.facturas_generar_alertas(date)'::regprocedure);
  if position('20270107110000' in v_def) > 0 then
    v_def := replace(v_def,
      'where a.tipo in (''facturas_precio_baja'') -- 20270107110000: las subidas suenan siempre',
      'where a.tipo in (''facturas_precio_sube'', ''facturas_precio_baja'')');
    if position('20270107110000' in v_def) > 0 then
      raise exception 'rollback: no he podido quitar el cambio de facturas_generar_alertas';
    end if;
    execute v_def;
  end if;
end;
$patch$;
revoke all on function public.facturas_generar_alertas(date) from public, anon, authenticated;
grant execute on function public.facturas_generar_alertas(date) to service_role;

drop trigger if exists trg_productos_factura_unidad_historial on public.productos_factura;
drop function if exists public.productos_factura_unidad_historial();
drop function if exists public.productos_factura_unidad_por_historial(bigint, bigint, numeric);

-- Las unidades, como estaban (solo si la línea sigue con la unidad que se le puso).
with r as (
  update public.productos_factura_unidades_respaldo b
     set revertida_at = now()
   where b.migracion = '20270107110000' and b.revertida_at is null
  returning b.producto_id, b.unidad_antes, b.unidad_despues
)
update public.productos_factura pf
   set unidad = r.unidad_antes
  from r
 where pf.id = r.producto_id and pf.unidad is not distinct from r.unidad_despues;
revoke all on function public.facturas_alertas_candidatas(date) from public, anon, authenticated;
grant execute on function public.facturas_alertas_candidatas(date) to service_role;
commit;
