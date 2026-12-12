set client_encoding = 'UTF8';
-- ============================================================================
-- 20261229100000_vinos_enlace_automatico · Carta de vinos (12/12/2026)
-- ----------------------------------------------------------------------------
-- Petición del dueño: «cuando siguen subiendo facturas y aparece un vino nuevo, ese vino, si coincide
-- con alguno de la carta, que se ponga el precio de compra con el margen y demás».
--
-- Hasta ahora el precio de compra de un vino de la carta (tarjeta de la carta, Márgenes › Coste vinos,
-- avisos de margen) solo salía si el vino estaba ENLAZADO (vino_producto) con el producto que se compra.
-- Los enlaces se pusieron una vez a mano (15/11) y luego uno a uno desde «Coste vinos». Un vino que
-- entra nuevo en las facturas, o la añada nueva de uno que ya estaba (el OCR la guarda como otro
-- producto: «Viña X 2022» frente a «Viña X 2021»), se quedaba sin enlazar y sin precio.
--
-- QUÉ HACE
-- 1. vinos_enlace_palabras(nombre): las palabras que identifican un vino, sin añada, formato (75 cl,
--    magnum, botella, caja…), números sueltos ni «de/la/el…». Se compara por PALABRAS, no por parecido:
--    «Pago de Carraovejas» NO se enlaza con «Pago de Carraovejas El Anejón».
-- 2. vino_producto_descartes: parejas vino–producto que alguien ha QUITADO o CAMBIADO a mano. El enlace
--    automático no las vuelve a poner nunca. margenes_guardar_vino las apunta (y borra el descarte de
--    la pareja que se elige a mano).
-- 3. vinos_enlace_automatico_propuestas(): lo que se enlazaría, con dos reglas:
--    · «nuevo»: vino de la carta (activado, del restaurante, con precio) SIN enlace, y un producto de
--      categoría vino/cava/champán/espumoso, COMPRADO en Casa Tomás, del MISMO formato y con las MISMAS
--      palabras (solo pueden sobrar nombres de uva: «Lagar de Cervera» = «Lagar de Cervera Albariño»).
--      Si encaja más de un vino distinto, no se enlaza (ambiguo: lo decide una persona en Coste vinos).
--      Si un producto encaja exacto con un vino y «solo por la uva» con otro, se queda con el exacto.
--    · «añada»: vino YA enlazado (a mano o no) con un producto A, y otro producto B con las mismas
--      palabras que A (solo cambia la añada o cómo está escrito), mismo formato, y comprado DESPUÉS que
--      la última compra de A: el enlace pasa a B (la nota dice cuál era el anterior).
--    En las dos: nunca una pareja descartada.
-- 4. vinos_enlace_automatico(p_simular): aplica las propuestas (origen 'estimado', nota «Enlazado solo
--    …» / «Añada nueva…»; quita el «sin enlazar porque…» de Márgenes). Con p_simular = true solo dice
--    lo que haría. Solo service_role (cron) o el editor SQL.
-- 5. Cuándo corre:
--    · Las líneas nuevas de un producto de vino SIN enlace también apuntan en vinos_precio_compra_cola
--      (antes solo las de productos enlazados), y el cron de cada minuto (vinos_precio_compra_
--      refrescar_pendiente), cuando acaba la carga, primero enlaza y después recalcula los precios.
--    · El cron diario (5:47) también enlaza antes de recalcular (por si un producto se clasifica como
--      vino más tarde).
--    Como el enlace es el de siempre, el precio de compra, el multiplicador, el margen, el estado y
--    los avisos de «Coste vinos», de la tarjeta de la carta y del chat salen solos.
--
-- No cambia datos al aplicarla: al final solo ENSEÑA lo que enlazaría (simulación). Para enlazar ya:
--   select public.vinos_enlace_automatico();
-- (o esperar a la siguiente factura con vinos / a la pasada de las 5:47).
--
-- APLICAR (una a una, nunca `db push`): demo primero (sfonaclosuafvlhutkon); producción
-- (haqmmdfdzzatdnrrcgez) solo tras aceptar el PR de la release y con el «sí» del dueño.
-- Necesita 20261222140000_vinos_precio_compra y 20261207150000_coste_carta_vinos.
-- Reaplicable. Sin begin/commit.
-- Vuelta atrás: supabase/rollbacks/20261229100000_vinos_enlace_automatico_ROLLBACK.sql
-- Pruebas:      npm run test:vinos-enlace-automatico:db (PGlite)
-- ============================================================================
set lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.vinos_precio_compra_refrescar_pendiente(interval)') is null then
    raise exception '20261229100000: falta vinos_precio_compra (20261222140000). No se ha cambiado nada.';
  end if;
  if to_regprocedure('public.vinos_coste_nombre_base(text)') is null then
    raise exception '20261229100000: falta vinos_coste_nombre_base (20261207150000). No se ha cambiado nada.';
  end if;
  if to_regprocedure('public.envase_texto(text)') is null then
    raise exception '20261229100000: falta envase_texto (20261106400000). No se ha cambiado nada.';
  end if;
end;
$$;

-- ─── 1. Palabras de un vino ─────────────────────────────────────────────────
create or replace function public.vinos_enlace_palabras(p text)
returns text[]
language sql
immutable
set search_path = public
as $$
  -- 20261229100000_vinos_enlace_automatico. vinos_coste_nombre_base ya quita tildes, mayúsculas,
  -- signos y añadas; aquí, además, el formato y las palabras vacías. Ordenadas y sin repetir.
  select coalesce(array_agg(distinct w order by w), '{}')
    from regexp_split_to_table(
           regexp_replace(public.vinos_coste_nombre_base(p),
             '\m\d+( \d+)? ?(cl|ml|l|lt|lts|ltr|ltrs|litro|litros)\M', ' ', 'g'), ' +') as w
   where w <> ''
     and w !~ '^\d+$'
     and w not in ('de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'd', 'o', 'en', 'con', 'a', 'al',
                   'cl', 'ml', 'l', 'lt', 'lts', 'litro', 'litros', 'bot', 'bt', 'bs', 'botella', 'botellas',
                   'caja', 'cajas', 'cj', 'ud', 'uds', 'und', 'unidad', 'unidades', 'magnum', 'jeroboam',
                   'doble', 'estuche', 'do', 'doca', 'aop', 'vino', 'vinos', 'x')
$$;
revoke all on function public.vinos_enlace_palabras(text) from public, anon;
grant execute on function public.vinos_enlace_palabras(text) to authenticated, service_role;

-- Uvas: lo único que puede sobrar en un lado («Lagar de Cervera» = «Lagar de Cervera Albariño»).
create or replace function public.vinos_enlace_uvas()
returns text[]
language sql
immutable
as $$
  -- 20261229100000_vinos_enlace_automatico
  select array['albarino', 'verdejo', 'godello', 'treixadura', 'loureiro', 'tempranillo', 'garnacha',
               'monastrell', 'mencia', 'bobal', 'graciano', 'mazuelo', 'carinena', 'macabeo', 'viura',
               'xarello', 'parellada', 'malvasia', 'moscatel', 'palomino', 'chardonnay', 'sauvignon',
               'blanc', 'cabernet', 'merlot', 'syrah', 'pinot', 'noir', 'riesling', 'gewurztraminer',
               'hondarrabi', 'zuri', 'listan', 'prieto', 'tintilla', 'petit', 'verdot']::text[]
$$;
revoke all on function public.vinos_enlace_uvas() from public, anon;
grant execute on function public.vinos_enlace_uvas() to authenticated, service_role;

-- Litros del formato por el nombre (75 cl si no dice nada).
create or replace function public.vinos_enlace_litros(p_nombre text, p_envase_cantidad numeric default null, p_envase_unidad text default null)
returns numeric
language sql
immutable
set search_path = public
as $$
  -- 20261229100000_vinos_enlace_automatico
  select coalesce(case when p_envase_unidad = 'l' and p_envase_cantidad > 0 then p_envase_cantidad end,
                  (select et.volumen from public.envase_texto(p_nombre) et where et.unidad = 'l' and et.volumen > 0 limit 1),
                  0.75)
$$;
revoke all on function public.vinos_enlace_litros(text, numeric, text) from public, anon;
grant execute on function public.vinos_enlace_litros(text, numeric, text) to authenticated, service_role;

-- ─── 2. Descartes (parejas quitadas o cambiadas a mano) ─────────────────────
create table if not exists public.vino_producto_descartes (
  vino_id     text not null references public."Vinos"(id) on delete cascade,
  producto_id bigint not null references public.productos_catalogo(id) on delete cascade,
  creado      timestamptz not null default now(),
  creado_por  uuid,
  primary key (vino_id, producto_id)
);
comment on table public.vino_producto_descartes is
  'Parejas vino–producto que alguien quitó o cambió a mano: el enlace automático (20261229100000) no las vuelve a poner.';
alter table public.vino_producto_descartes enable row level security;
revoke all on public.vino_producto_descartes from public, anon, authenticated;
grant all on public.vino_producto_descartes to service_role;

-- Guardar o quitar el enlace a mano: igual que en 20261115200000, y además apunta el descarte del
-- producto que deja (si lo había) y borra el de la pareja que se elige.
create or replace function public.margenes_guardar_vino(p_vino_id text, p_producto_id bigint, p_nota text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
-- 20261115200000_analisis_margenes_carta + 20261229100000_vinos_enlace_automatico (descartes)
declare
  v_antes bigint;
begin
  perform margenes_exigir_edicion();
  if not exists (select 1 from "Vinos" where id = p_vino_id) then
    raise exception 'El vino no existe' using errcode = 'P0002';
  end if;
  select producto_id into v_antes from vino_producto where vino_id = p_vino_id;
  if v_antes is not null and v_antes is distinct from p_producto_id then
    insert into vino_producto_descartes (vino_id, producto_id, creado_por)
    values (p_vino_id, v_antes, auth.uid())
    on conflict (vino_id, producto_id) do update set creado = now(), creado_por = excluded.creado_por;
  end if;
  if p_producto_id is null then
    delete from vino_producto where vino_id = p_vino_id;
    return jsonb_build_object('ok', true, 'mapeado', false);
  end if;
  if not exists (select 1 from productos_catalogo where id = p_producto_id) then
    raise exception 'El producto % no existe', p_producto_id using errcode = 'P0002';
  end if;
  delete from vino_producto_descartes where vino_id = p_vino_id and producto_id = p_producto_id;
  insert into vino_producto (vino_id, producto_id, origen, nota, updated_at, updated_by)
  values (p_vino_id, p_producto_id, 'manual', nullif(left(btrim(coalesce(p_nota, '')), 300), ''), now(), auth.uid())
  on conflict (vino_id) do update
    set producto_id = excluded.producto_id, origen = 'manual', nota = excluded.nota,
        updated_at = now(), updated_by = auth.uid();
  update margenes_carta_revision set sin_mapear_motivo = null, updated_at = now(), updated_by = auth.uid()
   where tipo = 'vino' and articulo_id = p_vino_id and sin_mapear_motivo is not null;
  return jsonb_build_object('ok', true, 'mapeado', true);
end;
$$;
revoke all on function public.margenes_guardar_vino(text, bigint, text) from public, anon;
grant execute on function public.margenes_guardar_vino(text, bigint, text) to authenticated, service_role;

-- ─── 3. Propuestas ──────────────────────────────────────────────────────────
create or replace function public.vinos_enlace_automatico_propuestas()
returns table (
  regla text, vino_id text, vino text, producto_id bigint, producto text,
  anterior_id bigint, anterior text, ultima_compra date
)
language sql
stable
set search_path = public
as $$
  -- 20261229100000_vinos_enlace_automatico
  with
  -- Última compra de cada producto en Casa Tomás (mismas reglas de documento que Márgenes).
  compra as materialized (
    select pf.producto_id, max(fa.fecha) as ultima
      from productos_factura pf
      join facturas fa on fa.id = pf.factura_id
     where pf.producto_id is not null
       and pf.cantidad > 0 and pf.total > 0
       and fa.fecha is not null and fa.fecha <= current_date
       and fa.local is distinct from 'touza'
       and not (fa.tipo = 'albaran' and fa.facturado_en_id is not null)
       and coalesce(fa.total, 0) >= 0
     group by pf.producto_id
  ),
  prod as materialized (
    select pc.id, pc.nombre, c.ultima,
           (cp.nombre ~* 'vino|champ|cava|espum') is true as es_vino,
           public.vinos_enlace_palabras(pc.nombre) as palabras,
           public.vinos_enlace_litros(pc.nombre, pc.envase_cantidad, pc.envase_unidad) as litros
      from productos_catalogo pc
      join compra c on c.producto_id = pc.id
      left join categorias_producto cp on cp.id = pc.categoria_id
  ),
  carta as materialized (
    select v.id, v.nombre, public.vinos_enlace_palabras(v.nombre) as palabras,
           public.vinos_enlace_litros(v.nombre) as litros, vp.producto_id as enlazado
      from "Vinos" v
      left join vino_producto vp on vp.vino_id = v.id
     where v.activado and v.restaurante is true and v.precio_eur > 0
  ),
  -- ── Regla «nuevo»: vinos sin enlace ──
  par as (
    select w.id as vino_id, p.id as producto_id, p.palabras, p.litros, p.ultima,
           case when w.palabras = p.palabras then 1 else 2 end as rango
      from carta w
      join prod p on p.es_vino and abs(p.litros - w.litros) < 0.01
     where w.enlazado is null
       and cardinality(w.palabras) > 0
       and exists (select 1 from unnest(w.palabras) x where char_length(x) >= 4)
       and (w.palabras = p.palabras
            -- Lo que está en un lado y no en el otro son solo uvas, y en común hay algo más que uvas.
            or ((select coalesce(bool_and(x = any(public.vinos_enlace_uvas())), false)
                   from unnest(w.palabras || p.palabras) x
                  where not (x = any(w.palabras) and x = any(p.palabras)))
                and exists (select 1 from unnest(w.palabras) x
                             where x = any(p.palabras) and char_length(x) >= 4
                               and not x = any(public.vinos_enlace_uvas()))))
       and not exists (select 1 from vino_producto_descartes d where d.vino_id = w.id and d.producto_id = p.id)
  ),
  -- Un producto que encaja exacto con algún vino de la carta (enlazado o no) no se ofrece «por la uva»
  -- a otro.
  par2 as (
    select a.* from par a
     where a.rango = 1
        or not exists (select 1 from carta w2 where w2.id <> a.vino_id and w2.palabras = a.palabras
                                                  and abs(w2.litros - a.litros) < 0.01)
  ),
  mejor as (
    select p.*, min(p.rango) over (partition by p.vino_id) as rmin from par2 p
  ),
  nuevo as (
    select m.vino_id,
           (array_agg(m.producto_id order by m.ultima desc, m.producto_id desc))[1] as producto_id,
           max(m.ultima) as ultima
      from mejor m
     where m.rango = m.rmin
     group by m.vino_id
    -- Varios productos solo valen si son el mismo vino (mismas palabras): se coge el último comprado.
    having count(distinct m.palabras) = 1
  ),
  -- ── Regla «añada»: vinos enlazados con otro producto igual comprado después ──
  anada as (
    select distinct on (w.id) w.id as vino_id, b.id as producto_id, b.ultima, a.id as anterior_id
      from carta w
      join productos_catalogo a0 on a0.id = w.enlazado
      cross join lateral (
        select a0.id, public.vinos_enlace_palabras(a0.nombre) as palabras,
               public.vinos_enlace_litros(a0.nombre, a0.envase_cantidad, a0.envase_unidad) as litros,
               (select c.ultima from compra c where c.producto_id = a0.id) as ultima
      ) a
      join prod b on b.id <> a.id
                 and b.palabras = a.palabras
                 and abs(b.litros - a.litros) < 0.01
                 and (a.ultima is null or b.ultima > a.ultima)
     where cardinality(a.palabras) > 0
       and exists (select 1 from unnest(a.palabras) x where char_length(x) >= 4)
       and not exists (select 1 from vino_producto_descartes d where d.vino_id = w.id and d.producto_id = b.id)
     order by w.id, b.ultima desc, b.id desc
  )
  select 'nuevo'::text, w.id, w.nombre, n.producto_id, pc.nombre, null::bigint, null::text, n.ultima
    from nuevo n join carta w on w.id = n.vino_id join productos_catalogo pc on pc.id = n.producto_id
  union all
  select 'anada'::text, w.id, w.nombre, x.producto_id, pc.nombre, x.anterior_id, pa.nombre, x.ultima
    from anada x join carta w on w.id = x.vino_id
    join productos_catalogo pc on pc.id = x.producto_id
    join productos_catalogo pa on pa.id = x.anterior_id
$$;
revoke all on function public.vinos_enlace_automatico_propuestas() from public, anon, authenticated;
grant execute on function public.vinos_enlace_automatico_propuestas() to service_role;

-- ─── 4. Aplicar ─────────────────────────────────────────────────────────────
create or replace function public.vinos_enlace_automatico(p_simular boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
-- 20261229100000_vinos_enlace_automatico
declare
  r      record;
  v_nota text;
  v_res  jsonb := '[]'::jsonb;
begin
  for r in select * from public.vinos_enlace_automatico_propuestas() order by 1, 3 loop
    v_nota := case r.regla
      when 'nuevo' then format('Enlazado solo al llegar en las facturas (compra del %s).', to_char(r.ultima_compra, 'DD/MM/YYYY'))
      else left(format('Añada nueva, enlazada sola (compra del %s). Antes: %s.', to_char(r.ultima_compra, 'DD/MM/YYYY'), r.anterior), 300)
    end;
    v_res := v_res || jsonb_build_array(jsonb_build_object(
      'regla', r.regla, 'vino_id', r.vino_id, 'vino', r.vino, 'producto_id', r.producto_id, 'producto', r.producto,
      'anterior', r.anterior, 'ultima_compra', r.ultima_compra));
    if not p_simular then
      insert into vino_producto (vino_id, producto_id, origen, nota, updated_at, updated_by)
      values (r.vino_id, r.producto_id, 'estimado', v_nota, now(), null)
      on conflict (vino_id) do update
        set producto_id = excluded.producto_id, origen = 'estimado', nota = excluded.nota,
            updated_at = now(), updated_by = null;
      update margenes_carta_revision set sin_mapear_motivo = null, updated_at = now(), updated_by = null
       where tipo = 'vino' and articulo_id = r.vino_id and sin_mapear_motivo is not null;
    end if;
  end loop;
  return jsonb_build_object('simulado', p_simular, 'enlaces', jsonb_array_length(v_res), 'detalle', v_res);
end;
$$;
revoke all on function public.vinos_enlace_automatico(boolean) from public, anon, authenticated;
grant execute on function public.vinos_enlace_automatico(boolean) to service_role;

-- ─── 5. Cuándo corre ────────────────────────────────────────────────────────
-- Líneas de factura: como en 20261222140000, y además las de un producto de vino SIN enlace
-- (alta, o cambio de producto).
create or replace function public.vinos_precio_compra_apuntar_lineas()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
-- 20261222140000_vinos_precio_compra + 20261229100000_vinos_enlace_automatico (vinos sin enlace)
declare
  v_toca boolean := false;
begin
  if tg_op = 'INSERT' then
    select exists (select 1 from nuevas n join vino_producto vp on vp.producto_id = n.producto_id)
        or exists (select 1 from nuevas n
                     join productos_catalogo pc on pc.id = n.producto_id
                     join categorias_producto cp on cp.id = pc.categoria_id
                    where cp.nombre ~* 'vino|champ|cava|espum'
                      and not exists (select 1 from vino_producto vp where vp.producto_id = n.producto_id))
      into v_toca;
  elsif tg_op = 'DELETE' then
    select exists (select 1 from viejas o join vino_producto vp on vp.producto_id = o.producto_id) into v_toca;
  else
    select exists (
      select 1 from nuevas n join viejas o on o.id = n.id
       where (n.producto_id, n.factura_id, n.cantidad, n.total, n.importe_neto, n.precio_unitario, n.unidad, n.nombre,
              n.iva_pct, n.contenido_cantidad, n.contenido_unidad)
             is distinct from
             (o.producto_id, o.factura_id, o.cantidad, o.total, o.importe_neto, o.precio_unitario, o.unidad, o.nombre,
              o.iva_pct, o.contenido_cantidad, o.contenido_unidad)
         and exists (select 1 from vino_producto vp where vp.producto_id in (n.producto_id, o.producto_id)))
        or exists (
      select 1 from nuevas n join viejas o on o.id = n.id
        join productos_catalogo pc on pc.id = n.producto_id
        join categorias_producto cp on cp.id = pc.categoria_id
       where n.producto_id is distinct from o.producto_id
         and cp.nombre ~* 'vino|champ|cava|espum'
         and not exists (select 1 from vino_producto vp where vp.producto_id = n.producto_id))
      into v_toca;
  end if;
  if v_toca then
    insert into public.vinos_precio_compra_cola default values;
  end if;
  return null;
end;
$$;
revoke all on function public.vinos_precio_compra_apuntar_lineas() from public, anon, authenticated;

-- El cron de cada minuto: como en 20261222140000, y antes de recalcular, enlaza.
create or replace function public.vinos_precio_compra_refrescar_pendiente(p_espera interval default interval '1 minute')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
-- 20261222140000_vinos_precio_compra + 20261229100000_vinos_enlace_automatico (enlaza antes)
declare
  v_ultimo  timestamptz;
  v_primero timestamptz;
  v_lock    text;
  v_res     jsonb;
  v_enlace  jsonb;
begin
  if not pg_try_advisory_xact_lock(hashtext('vinos_precio_compra_refrescar')) then
    return jsonb_build_object('hecho', false, 'motivo', 'en_curso');
  end if;
  select max(creado), min(creado) into v_ultimo, v_primero from vinos_precio_compra_cola;
  if v_ultimo is null then
    return jsonb_build_object('hecho', false, 'motivo', 'nada');
  end if;
  -- El OCR mete las líneas poco a poco: se espera a que acabe, pero no más de 10 min.
  if v_ultimo > now() - p_espera and v_primero > now() - interval '10 minutes' then
    return jsonb_build_object('hecho', false, 'motivo', 'esperando');
  end if;
  v_lock := current_setting('lock_timeout', true);
  begin
    perform set_config('lock_timeout', '3s', true);
    -- Enlazar no puede dejar sin recalcular los precios: si falla, se avisa y se sigue.
    begin
      v_enlace := public.vinos_enlace_automatico(false);
    exception when others then
      v_enlace := jsonb_build_object('error', left(sqlerrm, 300));
      raise warning 'vinos_enlace_automatico: %', sqlerrm;
    end;
    -- Los enlaces de arriba apuntan en la cola (con now()): se recalculan ya, no hace falta otra vuelta.
    delete from vinos_precio_compra_cola where creado <= greatest(v_ultimo, now());
    v_res := public.vinos_precio_compra_refrescar();
    perform set_config('lock_timeout', coalesce(v_lock, '0'), true);
    return jsonb_build_object('hecho', true, 'resultado', v_res, 'enlaces', coalesce(v_enlace -> 'enlaces', v_enlace));
  exception when lock_not_available or query_canceled or deadlock_detected then
    -- Se deshace el intento (la cola se conserva) y se reintenta en la siguiente vuelta.
    return jsonb_build_object('hecho', false, 'motivo', 'cedido', 'error', left(sqlerrm, 300));
  end;
end;
$$;
revoke all on function public.vinos_precio_compra_refrescar_pendiente(interval) from public, anon, authenticated;
grant execute on function public.vinos_precio_compra_refrescar_pendiente(interval) to service_role;

-- Cron diario: enlaza y recalcula.
do $$
begin
  if to_regclass('cron.job') is null then
    raise notice '20261229100000: sin pg_cron; el enlace automático solo corre con el cron de cada minuto si existe.';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'vinos-precio-compra-diario') then
    perform cron.unschedule('vinos-precio-compra-diario');
  end if;
  perform cron.schedule('vinos-precio-compra-diario', '47 5 * * *',
    $c$set local statement_timeout = '60s'; select public.vinos_enlace_automatico(); select public.vinos_precio_compra_refrescar();$c$);
end;
$$;

-- ─── 6. Simulación: lo que enlazaría (no cambia nada) ───────────────────────
select r.regla, r.vino, r.producto, r.anterior, r.ultima_compra
  from public.vinos_enlace_automatico_propuestas() r
 order by r.regla, r.vino;
