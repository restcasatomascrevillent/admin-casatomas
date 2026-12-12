set client_encoding = 'UTF8';
-- ============================================================================
-- 20261226100000_avisos_facturas_solo_reales · que solo salten los avisos de facturas que importan
-- ----------------------------------------------------------------------------
-- Revisión de los avisos de producción (10/12/2026). Lo que sobraba:
--   · Telegram: de 9 subidas enviadas, 6 cuestan menos de 5 €/mes (harina +0,82 €/mes, limas 1,44,
--     pimiento 1,43, ajo 3,64, yema 4,05, tomate 4,48). Iban porque 20261222100000 mandaba TODA subida,
--     aunque no sonara en la campana.
--   · Rebotes: el berberecho de Casimiro avisó tres veces de «sube» a 32 € (09/11, 19/11, 04/12) porque una
--     factura intermedia lo trajo a 21 €; la centolla 25 → 20 → 25, la ostra 2,15 ↔ 2,80. Volver a un precio
--     ya pagado en los últimos 90 días no es una subida nueva (ni bajar a uno ya pagado, una bajada nueva).
--   · «Proveedor nuevo» de nombres mal leídos sin CIF («MARCAS» = D. Primeras Marcas, «Pescados y Mariscos
--     Once de Enero» = Once de Enero Artesanos del Mar) y de importes de calderilla (Caja Rural, 12,10 €).
-- Qué cambia (se parchea la definición que hay en la base, como 20261221100000; si no está el texto
-- esperado, falla y no toca nada):
--   1. facturas_alertas_candidatas · subida: no avisa si en los 90 días anteriores ya se pagó ese precio o
--      más (2 % de margen) al mismo proveedor.
--   2. facturas_alertas_candidatas_extra · bajada: lo mismo al revés.
--   3. facturas_alertas_candidatas · proveedor nuevo: solo con CIF y con al menos 50 € en sus documentos.
--   4. avisos_telegram_hay_pendientes: una subida que no suena en la campana solo va a Telegram si cuesta
--      al menos 5 €/mes (misma regla que logica.ts → SUBIDA_TELEGRAM_MIN_EUR_MES).
-- No borra avisos: los que dejen de salir caducan en el siguiente facturas_generar_alertas().
-- APLICAR (nunca `db push`): demo primero; producción solo con el «sí» del dueño. Idempotente.
-- Después: select public.facturas_generar_alertas();
-- Deshacer: supabase/rollbacks/20261226100000_avisos_facturas_solo_reales_ROLLBACK.sql
-- ============================================================================
begin;
set local lock_timeout = '5s';

do $patch$
declare
  v_def text;
  v_new text;
begin
  -- ─── 1 y 3. facturas_alertas_candidatas ────────────────────────────────────
  v_def := pg_get_functiondef('public.facturas_alertas_candidatas(date)'::regprocedure);
  if position('20261226100000' in v_def) > 0 then
    raise notice 'avisos_facturas_solo_reales: candidatas ya parcheada';
  else
    v_new := regexp_replace(v_def,
      '(and u\.precio <= r\.ref \* 2)(\r?\n  \),)',
      E'\\1\n'
      '       -- 20261226100000: rebote. Si en los 90 días anteriores ya se pagó este precio o más, no es una subida nueva.\n'
      '       and not exists (select 1 from compras cx\n'
      '                        where cx.proveedor_id = u.proveedor_id and cx.nom_n = u.nom_n and cx.med = u.med and cx.loc = u.loc\n'
      '                          and cx.factura_id <> u.factura_id and cx.fecha <= u.fecha and cx.fecha >= u.fecha - v_ref_d\n'
      '                          and cx.precio >= u.precio * 0.98)\\2');
    if v_new = v_def then
      raise exception 'avisos_facturas_solo_reales: no encuentro la regla de subida en facturas_alertas_candidatas. No se ha cambiado nada.';
    end if;
    v_def := v_new;
    v_new := regexp_replace(v_def,
      '(where d\.rn = 1 and d\.fecha > v_hoy - v_nuevo_d and d\.fecha <= v_hoy)(\r?\n  \),)',
      E'\\1\n'
      '       -- 20261226100000: sin CIF casi siempre es un proveedor conocido mal leído; con menos de 50 € no merece aviso.\n'
      '       and exists (select 1 from proveedores px where px.id = d.proveedor_id and nullif(btrim(px.cif), '''') is not null)\n'
      '       and d.importe_prov >= 50\\2');
    if v_new = v_def then
      raise exception 'avisos_facturas_solo_reales: no encuentro la regla de proveedor nuevo en facturas_alertas_candidatas. No se ha cambiado nada.';
    end if;
    execute v_new;
  end if;

  -- ─── 2. facturas_alertas_candidatas_extra (bajadas) ───────────────────────
  v_def := pg_get_functiondef('public.facturas_alertas_candidatas_extra(date)'::regprocedure);
  if position('20261226100000' in v_def) > 0 then
    raise notice 'avisos_facturas_solo_reales: candidatas_extra ya parcheada';
  else
    v_new := regexp_replace(v_def,
      '(and u\.precio >= r\.ref / 2)(\r?\n  \),)',
      E'\\1\n'
      '       -- 20261226100000: rebote. Si en los 90 días anteriores ya se pagó este precio o menos, no es una bajada nueva.\n'
      '       and not exists (select 1 from c cx\n'
      '                        where cx.proveedor_id = u.proveedor_id and cx.nom_n = u.nom_n and cx.med = u.med\n'
      '                          and cx.factura_id <> u.factura_id and cx.fecha <= u.fecha and cx.fecha >= u.fecha - v_ref_d\n'
      '                          and cx.precio <= u.precio * 1.02)\\2');
    if v_new = v_def then
      raise exception 'avisos_facturas_solo_reales: no encuentro la regla de bajada en facturas_alertas_candidatas_extra. No se ha cambiado nada.';
    end if;
    execute v_new;
  end if;

  -- ─── 4. avisos_telegram_hay_pendientes ─────────────────────────────────────
  v_def := pg_get_functiondef('public.avisos_telegram_hay_pendientes()'::regprocedure);
  if position('20261226100000' in v_def) > 0 then
    raise notice 'avisos_facturas_solo_reales: hay_pendientes ya parcheada';
  else
    v_new := replace(v_def,
      'or n.tipo = ''facturas_precio_sube'')',
      'or (n.tipo = ''facturas_precio_sube'' and coalesce((n.datos ->> ''impacto_mes'')::numeric, 0) >= 5)) -- 20261226100000: subidas de 5 €/mes o más');
    if v_new = v_def then
      raise exception 'avisos_facturas_solo_reales: no encuentro la regla de subidas en avisos_telegram_hay_pendientes. No se ha cambiado nada.';
    end if;
    execute v_new;
  end if;
end;
$patch$;

-- pg_get_functiondef no trae los permisos: se dejan como estaban.
revoke all on function public.avisos_telegram_hay_pendientes() from public, anon, authenticated;
grant execute on function public.avisos_telegram_hay_pendientes() to service_role;

do $$ begin raise notice 'avisos_facturas_solo_reales: aplicada'; end $$;
commit;
