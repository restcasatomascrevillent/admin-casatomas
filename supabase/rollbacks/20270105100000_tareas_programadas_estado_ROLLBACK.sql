-- Deshace 20270105100000_tareas_programadas_estado: quita la función de lectura. No toca ninguna tarea ni dato.
drop function if exists public.tareas_programadas_estado();
do $$ begin raise notice 'tareas_programadas_estado: deshecha'; end $$;
