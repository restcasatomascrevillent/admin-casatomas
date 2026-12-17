-- ============================================================================
-- 20261217100000_ia_precios_sonnet_opus — fase 2 de OpenAI → Anthropic (17/12/2026)
-- ----------------------------------------------------------------------------
-- Tarifas de los modelos de Claude que entran en la fase 2 (modelo por función
-- en supabase/functions/_shared/ia/config.ts):
--
--   · claude-sonnet-5-5 (OCR, chat-web, visión…): 2 $ entrada / 10 $ salida por
--     millón; cache leída 0,10 $ y escrita a 5 min 1,25x (2,50 $).
--   · claude-opus-5-5 (chat-facturas, vinos): 4 $ / 20 $; cache leída 0,20 $ y
--     escrita a 5 min 1,25x (5,00 $).
--   · anthropic-web-search: pseudo-modelo de la búsqueda web de Claude, como
--     openai-web-search-call: ia_uso solo guarda tokens, así que cada búsqueda
--     se registra como 1.000 "tokens" de input a 10 $/1M → 0,01 $ por búsqueda
--     (tarifa pública: 10 $ / 1.000 búsquedas). Los tokens de los resultados
--     van en la fila del modelo, a su tarifa.
-- Tarifas públicas sin verificar contra factura (verificado_en NULL).
-- Idempotente: on conflict actualiza la fila.
--
-- Vuelta atrás: supabase/rollbacks/20261217100000_ia_precios_sonnet_opus_ROLLBACK.sql
-- ============================================================================
begin;

insert into public.ia_precios
  (modelo, usd_por_m_input, usd_por_m_cached, usd_por_m_cache_write,
   usd_por_m_output, notas, fuente, verificado_en)
values
  ('claude-sonnet-5-5', 2.000000, 0.100000, 2.500000, 10.000000,
   'Anthropic, Claude Sonnet 5.5 (fase 2 de la migración desde OpenAI: OCR, chat-web, visión). cache_write = escritura de 5 min (1,25x).',
   'Tabla de modelos de Anthropic (Claude Sonnet 5.5), consultada 2026-12-17',
   null),
  ('claude-opus-5-5', 4.000000, 0.200000, 5.000000, 20.000000,
   'Anthropic, Claude Opus 5.5 (fase 2 de la migración desde OpenAI: chat-facturas, vinos). cache_write = escritura de 5 min (1,25x).',
   'Tabla de modelos de Anthropic (Claude Opus 5.5), consultada 2026-12-17',
   null),
  ('anthropic-web-search', 10.000000, null, null, 0.000000,
   'Pseudo-modelo: 1 búsqueda web de Claude = 1.000 tokens de input → 0,01 $/búsqueda. Lo registra _shared/ia/cliente.ts.',
   'Tarifa pública de la herramienta web_search de Anthropic (10 $/1.000 búsquedas)',
   null)
on conflict (modelo) do update set
  usd_por_m_input       = excluded.usd_por_m_input,
  usd_por_m_cached      = excluded.usd_por_m_cached,
  usd_por_m_cache_write = excluded.usd_por_m_cache_write,
  usd_por_m_output      = excluded.usd_por_m_output,
  notas                 = excluded.notas,
  fuente                = excluded.fuente,
  actualizado_en        = now();

commit;
