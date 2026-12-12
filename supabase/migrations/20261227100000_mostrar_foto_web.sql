set client_encoding = 'UTF8';
-- ===========================================================================
-- INTERRUPTOR «FOTO EN LA WEB» POR PLATO Y VINO (11/12/2026)
-- ===========================================================================
-- El dueño quiere activar o quitar la foto de un plato o vino concreto de la
-- web sin borrarla (hasta ahora solo había «Quitar foto», que borra el
-- fichero, o el interruptor global de fotos de platos).
--
-- QUÉ CAMBIA (aditiva)
--   "Platos".mostrar_foto_web y "Vinos".mostrar_foto_web: boolean NOT NULL
--   DEFAULT true. true = la web enseña la foto (lo de siempre); false = la
--   web la trata como si no tuviera foto. La foto sigue guardada.
--
-- COMPATIBILIDAD
--   La web y el panel de producción no conocen la columna: la ignoran y
--   siguen enseñando todas las fotos. Por eso puede ir antes que el código.
--   El panel nuevo, sin la columna, deja el interruptor deshabilitado.
--
-- CANDADOS: ADD COLUMN con DEFAULT constante no reescribe la tabla (PG 11+).
-- No toca RLS ni GRANTs: la columna hereda los permisos de la tabla (la web
-- la lee con la anon key igual que imagen_url).
--
-- CÓMO SE APLICA: primero en la DEMO (sfonaclosuafvlhutkon). En PRODUCCIÓN
-- (haqmmdfdzzatdnrrcgez) solo después de que el dueño acepte la release y lo
-- pida.
-- Deshacer: supabase/rollbacks/20261227100000_mostrar_foto_web_ROLLBACK.sql
-- ===========================================================================
set lock_timeout = '5s';

alter table public."Platos" add column if not exists mostrar_foto_web boolean not null default true;
alter table public."Vinos" add column if not exists mostrar_foto_web boolean not null default true;

comment on column public."Platos".mostrar_foto_web is
  'false = la web no enseña la foto del plato (sigue guardada en imagen_url). Interruptor «Foto en la web» del panel.';
comment on column public."Vinos".mostrar_foto_web is
  'false = la web no enseña la foto del vino (sigue guardada en imagen_url). Interruptor «Foto en la web» del panel.';
