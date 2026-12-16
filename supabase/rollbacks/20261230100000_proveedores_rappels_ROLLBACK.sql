-- Deshace 20261230100000_proveedores_rappels (borra los rappels configurados).
-- Antes de aplicarlo en un entorno con datos: el chat de Facturas deja de enseñar
-- «si se cumple el rappel…» (sin la RPC sigue contestando el precio de factura).
begin;
drop function if exists public.rappels_agente(text[], text, date, boolean);
drop function if exists public.proveedores_rappel_borrar(bigint);
drop function if exists public.proveedores_rappel_guardar(jsonb);
drop function if exists public.proveedores_rappels_listado(bigint, date);
drop function if exists public.proveedores_rappel_estado(bigint, date);
drop function if exists public.proveedores_rappel_tramos(jsonb, text);
drop table if exists public.proveedores_rappels;
commit;
