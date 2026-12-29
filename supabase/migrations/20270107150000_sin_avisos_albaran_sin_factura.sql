set client_encoding = 'UTF8';
-- ============================================================================
-- 20270107150000_sin_avisos_albaran_sin_factura · se acabaron los avisos «N albaranes sin factura»
-- ----------------------------------------------------------------------------
-- Petición del dueño (28/12/2026): que dejen de avisar de los albaranes sin factura y que
-- desaparezcan de los avisos (Análisis › Por revisar, campana, /avisos y resumen de Telegram).
-- Qué cambia:
--   1. facturas_alertas_candidatas: la regla 4 («albaranes sin factura de más de 35 días», un aviso
--      por proveedor) ya no produce nada. Se parchea la definición que hay en la base (como
--      20261221100000 y 20261226100100); si no está el texto esperado, falla y no toca nada.
--   2. Los avisos de ese tipo que estén vigentes caducan ya y quedan leídos (no se borran: se
--      limpian solos a los 90 días, como el resto).
-- Lo que NO cambia: la lista «Albaranes por revisar», el filtro «Albaranes sin factura» de
-- Documentos y la cuenta de albaranes sin factura de cada proveedor siguen igual; solo se quitan
-- los avisos. El resumen semanal de Telegram lee los avisos vigentes: al no haber ninguno, deja de
-- traer ese apartado sin tocar la Edge Function.
-- APLICAR (nunca `db push`) en el SQL Editor. Idempotente.
-- Deshacer: supabase/rollbacks/20270107150000_sin_avisos_albaran_sin_factura_ROLLBACK.sql
-- ============================================================================
begin;
set local lock_timeout = '5s';

do $patch$
declare
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.facturas_alertas_candidatas(date)'::regprocedure);
  if position('20270107150000' in v_def) > 0 then
    raise notice 'sin_avisos_albaran_sin_factura: candidatas ya parcheada';
  else
    v_new := regexp_replace(v_def,
      '(where fa\.tipo = ''albaran'' and fa\.facturado_en_id is null)(\r?\n\s*and fa\.fecha <= v_hoy - v_alb_d)',
      E'\\1\n'
      '       and false -- 20270107150000: sin avisos de albaranes sin factura (petición del dueño, 28/12/2026)\\2');
    if v_new = v_def then
      raise exception 'sin_avisos_albaran_sin_factura: no encuentro la regla de albaranes sin factura en facturas_alertas_candidatas. No se ha cambiado nada.';
    end if;
    execute v_new;
  end if;
end;
$patch$;

-- pg_get_functiondef no trae los permisos: se dejan como estaban (20261130120000).
revoke all on function public.facturas_alertas_candidatas(date) from public, anon, authenticated;
grant execute on function public.facturas_alertas_candidatas(date) to service_role;

-- Los que hay ahora mismo dejan de verse ya (sin esperar al siguiente facturas_generar_alertas).
update public.notificaciones_dashboard n
   set caduca_en = now(), leida = true
 where n.tipo = 'facturas_albaran_sin_factura'
   and (n.caduca_en is null or n.caduca_en > now());

do $$ begin raise notice 'sin_avisos_albaran_sin_factura: aplicada'; end $$;
commit;
