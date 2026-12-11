set client_encoding = 'UTF8';
-- ===========================================================================
-- BOTÓN «VER CARTEL» EN LAS NOVEDADES (11/12/2026)
-- ===========================================================================
-- Un cuarto tipo de botón, `ver_foto`, que en la web abre en grande una foto
-- propia de la novedad (pensado para carteles altos, como el menú de
-- Nochevieja). La foto se sube desde el gestor web al bucket `novedades`
-- (mismas políticas de Storage que la foto de la tarjeta).
--
-- QUÉ CAMBIA (aditiva: el panel y la web de producción siguen igual)
--   1. novedades.foto_boton_url text (NULL si no hay «Ver cartel»).
--   2. novedades_botones_validos admite también "ver_foto" (sigue: como
--      mucho 2 y sin repetir).
--   3. Nuevo CHECK novedades_ver_foto_con_foto: con "ver_foto" en botones,
--      foto_boton_url es una URL https de como mucho 1000 caracteres.
--
-- COMPATIBILIDAD
--   La web de producción hace select("*") e ignora la columna y el tipo
--   nuevos (parsearBotonesNovedad descarta los tipos que no conoce). El panel
--   de producción no envía foto_boton_url. El panel nuevo solo envía la clave
--   si la novedad tiene o tenía «Ver cartel». Por eso puede ir antes que el
--   código.
--
-- CANDADOS: ADD COLUMN sin DEFAULT no reescribe; los CHECK recorren menos de
-- 200 filas. `lock_timeout = 5s`.
--
-- CÓMO SE APLICA: primero en la DEMO (sfonaclosuafvlhutkon). En PRODUCCIÓN
-- (haqmmdfdzzatdnrrcgez) solo después de que el dueño acepte la release y lo
-- pida. Prueba local: npm run test:novedades-foto:db
-- Deshacer: supabase/rollbacks/20261226100000_novedades_boton_foto_ROLLBACK.sql
-- ===========================================================================

begin;
set local lock_timeout = '5s';

alter table public.novedades add column if not exists foto_boton_url text;

comment on column public.novedades.foto_boton_url is
  'Foto que abre el botón «Ver cartel» (ver_foto) en la web, entera y a buen tamaño. URL https pública '
  '(bucket novedades). NULL si la novedad no tiene ver_foto.';

alter table public.novedades
  drop constraint if exists novedades_ver_foto_con_foto,
  drop constraint if exists novedades_botones_validos;

alter table public.novedades
  add constraint novedades_botones_validos check (
    case when jsonb_typeof(botones) = 'array' then
      coalesce(
        jsonb_array_length(botones) <= 2
        and botones <@ '["llamar", "ver_menu", "ver_plato", "ver_foto"]'::jsonb
        and (jsonb_array_length(botones) < 2 or botones->0 <> botones->1),
        false)
    else false end
  ),
  add constraint novedades_ver_foto_con_foto check (
    not coalesce(botones ? 'ver_foto', false)
    or coalesce(foto_boton_url like 'https://%' and length(foto_boton_url) <= 1000, false)
  );

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'novedades' and column_name = 'foto_boton_url'
      and data_type = 'text' and is_nullable = 'YES'
  ) then
    raise exception 'novedades.foto_boton_url no ha quedado como text que admite NULL';
  end if;
  if (select count(*) from pg_catalog.pg_constraint
      where conrelid = 'public.novedades'::regclass and contype = 'c'
        and conname in ('novedades_botones_validos', 'novedades_ver_foto_con_foto')) <> 2 then
    raise exception 'Faltan CHECK de novedades';
  end if;
end $$;

commit;

-- ===========================================================================
-- VERIFICACIÓN (solo lectura)
--   select column_name, data_type, is_nullable from information_schema.columns
--    where table_schema = 'public' and table_name = 'novedades' and column_name = 'foto_boton_url';
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--    where conrelid = 'public.novedades'::regclass
--      and conname in ('novedades_botones_validos', 'novedades_ver_foto_con_foto');
-- ===========================================================================
