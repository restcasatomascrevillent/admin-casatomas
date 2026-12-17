-- Vuelta atrás de 20261217100000_ia_precios_sonnet_opus.sql: quita las tarifas
-- de claude-sonnet-5-5, claude-opus-5-5 y anthropic-web-search. Las filas de
-- ia_uso ya registradas conservan su coste_usd; las nuevas de esos modelos
-- quedarían con coste NULL (modelo sin tarifa).
begin;

delete from public.ia_precios
 where modelo in ('claude-sonnet-5-5', 'claude-opus-5-5', 'anthropic-web-search');

commit;
