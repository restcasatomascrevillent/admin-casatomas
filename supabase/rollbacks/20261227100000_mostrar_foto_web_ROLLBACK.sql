set client_encoding = 'UTF8';
-- Deshace supabase/migrations/20261227100000_mostrar_foto_web.sql.
-- Se pierde qué fotos estaban quitadas de la web: todas vuelven a verse.
-- Revertir ANTES el panel y la web (piden la columna por nombre o la escriben).
set lock_timeout = '5s';
alter table public."Platos" drop column if exists mostrar_foto_web;
alter table public."Vinos" drop column if exists mostrar_foto_web;
