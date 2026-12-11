set client_encoding = 'UTF8';
-- Rollback de 20261226100000_novedades_boton_foto.sql: quita el botón «Ver
-- cartel» (ver_foto) de las novedades que lo tengan, vuelve al CHECK de tres
-- tipos y borra la columna foto_boton_url.
--
-- Se pierde qué foto abría cada «Ver cartel». Guardarlo antes si hace falta:
--   select id, titulo, botones, foto_boton_url from public.novedades
--    where foto_boton_url is not null or botones ? 'ver_foto';
-- Las fotos siguen en el bucket `novedades` (no se borran).
-- Revertir antes el panel (el nuevo envía foto_boton_url si la novedad tiene
-- «Ver cartel»). La web no hace falta: ignora la columna si no está.
begin;
set local lock_timeout = '5s';
alter table public.novedades drop constraint if exists novedades_ver_foto_con_foto;
update public.novedades set botones = botones - 'ver_foto' where botones ? 'ver_foto';
alter table public.novedades drop constraint if exists novedades_botones_validos;
alter table public.novedades
  add constraint novedades_botones_validos check (
    case when jsonb_typeof(botones) = 'array' then
      coalesce(
        jsonb_array_length(botones) <= 2
        and botones <@ '["llamar", "ver_menu", "ver_plato"]'::jsonb
        and (jsonb_array_length(botones) < 2 or botones->0 <> botones->1),
        false)
    else false end
  );
alter table public.novedades drop column if exists foto_boton_url;
commit;
