set client_encoding = 'UTF8';
-- ===========================================================================
-- 20261230100000_proveedores_rappels · Rappels por proveedor (12/12/2026)
-- ===========================================================================
-- Un rappel es el descuento o la bonificación que da un proveedor cuando se
-- llega a un volumen de compras acordado en un periodo («un 3 % si compramos
-- 30.000 € en 2026», «500 € al llegar a 4.000 litros de cerveza»).
--
-- Qué añade:
--   1. Tabla proveedores_rappels: proveedor, nombre, periodo (desde/hasta),
--      medida (importe sin IVA, litros o kilos), familia opcional (solo lo de
--      esa categoría cuenta), premio (porcentaje sobre lo comprado o importe
--      fijo) y tramos [{desde, valor}] (hasta 6, cada uno mejora al anterior).
--   2. proveedores_rappel_estado(id, hoy): cuánto se lleva comprado en el
--      periodo, qué tramo se ha alcanzado, cuál es el siguiente y cuánto falta,
--      y la proyección al ritmo actual.
--        · importe sin familia: base imponible de sus facturas + albaranes sin
--          factura (la misma regla que el gasto del panel; los abonos restan).
--        · con familia, o en litros/kilos: las líneas de volumen_lineas
--          (20261106400000), sin Servicios, Limpieza ni Menaje.
--   3. proveedores_rappels_listado(proveedor, hoy): lo que pinta el panel.
--   4. proveedores_rappel_guardar(jsonb) / proveedores_rappel_borrar(id):
--      solo con permiso de edición en Facturas (proveedores_puede_editar).
--   5. rappels_agente(proveedores, producto, hoy, solo_vigentes): lo que usa el
--      chat de Facturas. Al preguntar un precio devuelve los rappels vigentes de
--      los proveedores del resultado, y si llevan familia, si aplican a ese
--      producto. chat-facturas calcula con ello «si se cumple el rappel te
--      saldría a X» debajo del precio de factura.
--
-- Fusionar proveedores (proveedores_fusionar) ya mueve cualquier tabla con una
-- FK simple a proveedores: los rappels pasan solos al proveedor que queda.
--
-- No cambia tablas ni funciones existentes. Idempotente.
-- Rollback: supabase/rollbacks/20261230100000_proveedores_rappels_ROLLBACK.sql
-- Test:     npm run test:proveedores-rappels:db
-- ===========================================================================

begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regclass('public.proveedores') is null
     or to_regclass('public.categorias_producto') is null
     or to_regclass('public.volumen_lineas') is null
     or to_regprocedure('public.proveedores_puede_editar()') is null
     or to_regprocedure('public.can_read_section(text)') is null then
    raise exception 'proveedores_rappels: faltan proveedores, categorias_producto, volumen_lineas (20261106400000), proveedores_puede_editar (20261007180000) o can_read_section. No se ha cambiado nada.';
  end if;
end;
$$;

-- ─── 1. Tabla ───────────────────────────────────────────────────────────────

create table if not exists public.proveedores_rappels (
  id            bigint generated always as identity primary key,
  proveedor_id  bigint not null references public.proveedores (id) on delete cascade,
  nombre        text not null check (char_length(btrim(nombre)) between 1 and 80),
  desde         date not null,
  hasta         date not null,
  medida        text not null default 'importe' check (medida in ('importe', 'litros', 'kilos')),
  categoria_id  bigint references public.categorias_producto (id) on delete restrict,
  premio        text not null default 'porcentaje' check (premio in ('porcentaje', 'importe')),
  tramos        jsonb not null check (jsonb_typeof(tramos) = 'array' and jsonb_array_length(tramos) between 1 and 6),
  notas         text check (notas is null or char_length(notas) <= 300),
  activo        boolean not null default true,
  creado_por    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint proveedores_rappels_periodo check (hasta >= desde and hasta - desde <= 1100)
);
create index if not exists proveedores_rappels_proveedor_idx on public.proveedores_rappels (proveedor_id, hasta desc);

comment on table public.proveedores_rappels is
  '20261230100000: rappels por proveedor (descuento o bonificación al llegar a un volumen de compras en un periodo). tramos = [{desde, valor}]; valor es % (premio porcentaje) o € (premio importe).';
comment on column public.proveedores_rappels.medida is 'importe = € sin IVA; litros / kilos = volumen convertido (volumen_lineas).';
comment on column public.proveedores_rappels.categoria_id is 'Si se rellena, solo cuentan (y solo se aplica a) las líneas de esa categoría o de sus subcategorías.';

alter table public.proveedores_rappels enable row level security;
drop policy if exists proveedores_rappels_leer on public.proveedores_rappels;
create policy proveedores_rappels_leer on public.proveedores_rappels
  for select to authenticated using ((select public.can_read_section('facturas')));
revoke all on public.proveedores_rappels from public, anon, authenticated;
grant select on public.proveedores_rappels to authenticated;
grant all on public.proveedores_rappels to service_role;

do $$
begin
  if to_regprocedure('private.sesion_panel_permitida()') is not null then
    drop policy if exists "acceso_panel_no_bloqueado" on public.proveedores_rappels;
    create policy "acceso_panel_no_bloqueado" on public.proveedores_rappels as restrictive for all to authenticated
      using ((select private.sesion_panel_permitida())) with check ((select private.sesion_panel_permitida()));
  end if;
end;
$$;

-- ─── 2. Tramos: validación y forma canónica ─────────────────────────────────
-- Devuelve los tramos ordenados por «desde», con números limpios. Cada tramo
-- tiene que pedir más volumen y premiar más que el anterior.
create or replace function public.proveedores_rappel_tramos(p_tramos jsonb, p_premio text)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  t        jsonb;
  v_desde  numeric;
  v_valor  numeric;
  v_ant_d  numeric := 0;
  v_ant_v  numeric := 0;
  v_salida jsonb := '[]'::jsonb;
begin
  if p_tramos is null or jsonb_typeof(p_tramos) <> 'array' or jsonb_array_length(p_tramos) not between 1 and 6 then
    raise exception 'El rappel necesita entre 1 y 6 tramos' using errcode = '22023';
  end if;
  for t in select x from jsonb_array_elements(p_tramos) x order by (x ->> 'desde')::numeric loop
    if jsonb_typeof(t) <> 'object' or jsonb_typeof(t -> 'desde') <> 'number' or jsonb_typeof(t -> 'valor') <> 'number' then
      raise exception 'Cada tramo lleva un objetivo y un premio en números' using errcode = '22023';
    end if;
    v_desde := round((t ->> 'desde')::numeric, 2);
    v_valor := round((t ->> 'valor')::numeric, 2);
    if v_desde <= 0 or v_desde > 100000000 then
      raise exception 'El objetivo de cada tramo debe ser mayor que 0' using errcode = '22023';
    end if;
    if v_valor <= 0 or (p_premio = 'porcentaje' and v_valor > 100) or v_valor > 10000000 then
      raise exception 'El premio de cada tramo debe ser mayor que 0 (y como mucho 100 si es un porcentaje)' using errcode = '22023';
    end if;
    if v_desde <= v_ant_d or v_valor <= v_ant_v then
      raise exception 'Cada tramo debe pedir más compras y dar más premio que el anterior' using errcode = '22023';
    end if;
    v_salida := v_salida || jsonb_build_object('desde', v_desde, 'valor', v_valor);
    v_ant_d := v_desde;
    v_ant_v := v_valor;
  end loop;
  return v_salida;
exception
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Cada tramo lleva un objetivo y un premio en números' using errcode = '22023';
end;
$$;
revoke all on function public.proveedores_rappel_tramos(jsonb, text) from public, anon;
grant execute on function public.proveedores_rappel_tramos(jsonb, text) to authenticated, service_role;

-- ─── 3. Estado de un rappel: lo comprado, el tramo y lo que falta ───────────
create or replace function public.proveedores_rappel_estado(p_id bigint, p_hoy date default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
-- 20261230100000_proveedores_rappels. Lee con los permisos de quien llama (RLS de Facturas).
declare
  r          public.proveedores_rappels%rowtype;
  v_hoy      date := coalesce(p_hoy, (now() at time zone 'Europe/Madrid')::date);
  v_med      text;
  v_imp      numeric := 0;   -- € sin IVA de lo que cuenta para el rappel
  v_vol      numeric := 0;   -- litros o kilos (medida litros / kilos)
  v_ult      date;
  v_sin      integer := 0;   -- líneas de la familia que no se han podido pasar a litros / kilos
  v_acum     numeric;
  v_alc      jsonb;
  v_sig      jsonb;
  v_base     numeric;
  v_dias     integer;
  v_total    integer;
  v_proy     numeric;
  v_estado   text;
  v_prov     text;
  v_cat      text;
begin
  select * into r from proveedores_rappels where id = p_id;
  if not found then
    return null;
  end if;
  v_med := case r.medida when 'litros' then 'l' when 'kilos' then 'kg' end;
  select p.nombre::text into v_prov from proveedores p where p.id = r.proveedor_id;
  if r.categoria_id is not null then
    select c.nombre into v_cat from categorias_producto c where c.id = r.categoria_id;
  end if;

  if r.medida = 'importe' and r.categoria_id is null then
    -- Todo lo del proveedor: base imponible de facturas + albaranes sin factura.
    select coalesce(sum(coalesce(f.subtotal, f.total - coalesce(f.iva, 0))), 0), max(f.fecha)
      into v_imp, v_ult
      from facturas f
     where f.proveedor_id = r.proveedor_id
       and f.fecha between r.desde and r.hasta
       and not (f.tipo = 'albaran' and f.facturado_en_id is not null);
  else
    select coalesce(sum(l.importe) filter (where v_med is null or l.medida = v_med), 0),
           coalesce(sum(l.cantidad_base) filter (where l.medida = v_med), 0),
           max(l.fecha),
           (count(*) filter (where v_med is not null and r.categoria_id is not null and l.medida is null))::int
      into v_imp, v_vol, v_ult, v_sin
      from volumen_lineas l
     where l.proveedor_id = r.proveedor_id
       and l.fecha between r.desde and r.hasta
       and (r.categoria_id is null or l.categoria_id = r.categoria_id or l.fam = r.categoria_id);
  end if;
  v_imp := round(coalesce(v_imp, 0), 2);
  v_vol := round(coalesce(v_vol, 0), 2);
  v_acum := case when r.medida = 'importe' then v_imp else v_vol end;

  -- Tramo alcanzado (el más alto que ya se cumple) y el siguiente.
  select x into v_alc from jsonb_array_elements(r.tramos) x
   where (x ->> 'desde')::numeric <= v_acum order by (x ->> 'desde')::numeric desc limit 1;
  select x into v_sig from jsonb_array_elements(r.tramos) x
   where (x ->> 'desde')::numeric > v_acum order by (x ->> 'desde')::numeric limit 1;

  if v_alc is not null then
    -- Premio sobre lo comprado hasta hoy.
    v_alc := v_alc || jsonb_build_object(
      'pct', case when r.premio = 'porcentaje' then (v_alc ->> 'valor')::numeric
                  when v_imp > 0 then round((v_alc ->> 'valor')::numeric / v_imp * 100, 2) end,
      'premio_eur', case when r.premio = 'porcentaje' then round(v_imp * (v_alc ->> 'valor')::numeric / 100, 2)
                         else (v_alc ->> 'valor')::numeric end);
  end if;
  if v_sig is not null then
    -- € que se habrán comprado al llegar justo al objetivo (en litros/kilos, al precio medio actual).
    v_base := case when r.medida = 'importe' then (v_sig ->> 'desde')::numeric
                   when v_acum > 0 then round(v_imp * (v_sig ->> 'desde')::numeric / v_acum, 2) end;
    v_sig := v_sig || jsonb_build_object(
      'falta', round((v_sig ->> 'desde')::numeric - v_acum, 2),
      'pct', case when r.premio = 'porcentaje' then (v_sig ->> 'valor')::numeric
                  when v_base > 0 then round((v_sig ->> 'valor')::numeric / v_base * 100, 2) end,
      'premio_eur', case when r.premio = 'importe' then (v_sig ->> 'valor')::numeric
                         when v_base is not null then round(v_base * (v_sig ->> 'valor')::numeric / 100, 2) end);
  end if;

  v_estado := case when v_hoy < r.desde then 'futuro' when v_hoy > r.hasta then 'terminado' else 'en_curso' end;
  -- Proyección al ritmo actual. El ritmo se mide hasta la última compra registrada
  -- (los documentos se suben con retraso): con menos de 14 días no hay ritmo fiable.
  v_total := r.hasta - r.desde + 1;
  v_dias := least(coalesce(v_ult, v_hoy), v_hoy, r.hasta) - r.desde + 1;
  if v_estado = 'en_curso' and v_dias >= 14 and v_acum > 0 then
    v_proy := round(v_acum / v_dias * v_total, 2);
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'id',            r.id,
    'proveedor_id',  r.proveedor_id,
    'proveedor',     v_prov,
    'nombre',        r.nombre,
    'desde',         r.desde,
    'hasta',         r.hasta,
    'medida',        r.medida,
    'categoria_id',  r.categoria_id,
    'categoria',     v_cat,
    'premio',        r.premio,
    'tramos',        r.tramos,
    'notas',         r.notas,
    'activo',        r.activo,
    'estado',        v_estado,
    'acumulado',     v_acum,
    'importe',       v_imp,
    'ultima_compra', v_ult,
    'lineas_sin_convertir', nullif(v_sin, 0),
    'alcanzado',     v_alc,
    'siguiente',     v_sig,
    'proyeccion',    v_proy,
    'proyeccion_llega', case when v_proy is not null and v_sig is not null then v_proy >= (v_sig ->> 'desde')::numeric end));
end;
$$;
comment on function public.proveedores_rappel_estado(bigint, date) is
  '20261230100000: estado de un rappel (acumulado en su medida, importe sin IVA, tramo alcanzado, siguiente con lo que falta, proyección al ritmo actual).';
revoke all on function public.proveedores_rappel_estado(bigint, date) from public, anon;
grant execute on function public.proveedores_rappel_estado(bigint, date) to authenticated, service_role;

-- ─── 4. Listado para el panel ───────────────────────────────────────────────
create or replace function public.proveedores_rappels_listado(p_proveedor_id bigint default null, p_hoy date default null)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  -- 20261230100000_proveedores_rappels: los rappels (de un proveedor o de todos) con su estado.
  select coalesce(jsonb_agg(public.proveedores_rappel_estado(r.id, p_hoy) order by r.hasta desc, r.id desc), '[]'::jsonb)
    from public.proveedores_rappels r
   where p_proveedor_id is null or r.proveedor_id = p_proveedor_id
$$;
revoke all on function public.proveedores_rappels_listado(bigint, date) from public, anon;
grant execute on function public.proveedores_rappels_listado(bigint, date) to authenticated, service_role;

-- ─── 5. Guardar y borrar (solo con edición en Facturas) ─────────────────────
create or replace function public.proveedores_rappel_guardar(p_rappel jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id      bigint;
  v_prov    bigint;
  v_nombre  text;
  v_desde   date;
  v_hasta   date;
  v_medida  text;
  v_premio  text;
  v_cat     bigint;
  v_notas   text;
  v_tramos  jsonb;
begin
  if not public.proveedores_puede_editar() then
    raise exception 'Configurar rappels exige permiso de edición en Facturas' using errcode = '42501';
  end if;
  if p_rappel is null or jsonb_typeof(p_rappel) <> 'object' then
    raise exception 'Faltan los datos del rappel' using errcode = '22023';
  end if;
  begin
    v_id    := nullif(p_rappel ->> 'id', '')::bigint;
    v_prov  := nullif(p_rappel ->> 'proveedor_id', '')::bigint;
    v_cat   := nullif(p_rappel ->> 'categoria_id', '')::bigint;
    v_desde := nullif(p_rappel ->> 'desde', '')::date;
    v_hasta := nullif(p_rappel ->> 'hasta', '')::date;
  exception when others then
    raise exception 'Fechas o identificadores del rappel no válidos' using errcode = '22023';
  end;
  v_nombre := nullif(btrim(regexp_replace(coalesce(p_rappel ->> 'nombre', ''), '\s+', ' ', 'g')), '');
  v_notas  := nullif(btrim(regexp_replace(coalesce(p_rappel ->> 'notas', ''), '\s+', ' ', 'g')), '');
  v_medida := coalesce(nullif(p_rappel ->> 'medida', ''), 'importe');
  v_premio := coalesce(nullif(p_rappel ->> 'premio', ''), 'porcentaje');

  if v_nombre is null or char_length(v_nombre) > 80 then
    raise exception 'Pon un nombre al rappel (hasta 80 caracteres)' using errcode = '22023';
  end if;
  if v_notas is not null and char_length(v_notas) > 300 then
    raise exception 'Las notas no pueden pasar de 300 caracteres' using errcode = '22023';
  end if;
  if v_desde is null or v_hasta is null or v_hasta < v_desde or v_hasta - v_desde > 1100 then
    raise exception 'El periodo del rappel no es válido (como mucho 3 años)' using errcode = '22023';
  end if;
  if v_medida not in ('importe', 'litros', 'kilos') then
    raise exception 'La medida debe ser importe, litros o kilos' using errcode = '22023';
  end if;
  if v_premio not in ('porcentaje', 'importe') then
    raise exception 'El premio debe ser un porcentaje o un importe' using errcode = '22023';
  end if;
  if v_cat is not null and not exists (select 1 from categorias_producto c where c.id = v_cat) then
    raise exception 'No existe la familia %', v_cat using errcode = 'P0002';
  end if;
  v_tramos := public.proveedores_rappel_tramos(p_rappel -> 'tramos', v_premio);

  if v_id is null then
    if v_prov is null or not exists (select 1 from proveedores p where p.id = v_prov) then
      raise exception 'No existe el proveedor %', v_prov using errcode = 'P0002';
    end if;
    insert into proveedores_rappels (proveedor_id, nombre, desde, hasta, medida, categoria_id, premio, tramos, notas, activo)
    values (v_prov, v_nombre, v_desde, v_hasta, v_medida, v_cat, v_premio, v_tramos, v_notas,
            coalesce((p_rappel ->> 'activo')::boolean, true))
    returning id into v_id;
  else
    update proveedores_rappels
       set nombre = v_nombre, desde = v_desde, hasta = v_hasta, medida = v_medida, categoria_id = v_cat,
           premio = v_premio, tramos = v_tramos, notas = v_notas,
           activo = coalesce((p_rappel ->> 'activo')::boolean, activo), updated_at = now()
     where id = v_id;
    if not found then
      raise exception 'No existe el rappel %', v_id using errcode = 'P0002';
    end if;
  end if;
  return public.proveedores_rappel_estado(v_id, null);
end;
$$;
revoke all on function public.proveedores_rappel_guardar(jsonb) from public, anon;
grant execute on function public.proveedores_rappel_guardar(jsonb) to authenticated, service_role;

create or replace function public.proveedores_rappel_borrar(p_id bigint)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.proveedores_puede_editar() then
    raise exception 'Configurar rappels exige permiso de edición en Facturas' using errcode = '42501';
  end if;
  delete from proveedores_rappels where id = p_id;
  if not found then
    raise exception 'No existe el rappel %', p_id using errcode = 'P0002';
  end if;
  return true;
end;
$$;
revoke all on function public.proveedores_rappel_borrar(bigint) from public, anon;
grant execute on function public.proveedores_rappel_borrar(bigint) to authenticated, service_role;

-- ─── 6. Chat de Facturas ────────────────────────────────────────────────────
create or replace function public.rappels_agente(
  p_proveedores text[] default null, p_producto text default null,
  p_hoy date default null, p_solo_vigentes boolean default true)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
-- 20261230100000_proveedores_rappels. Rappels activos de esos proveedores (null = de todos).
--   p_producto      nombre de la línea de la última compra: sirve para saber si un rappel
--                   limitado a una familia aplica a ese producto (aplica true / false; sin
--                   dato, no viene y lo dice el ámbito).
--   Cada rappel lleva `pedido`: los textos de p_proveedores que resultaron ser su proveedor.
--   p_solo_vigentes true = solo los que están en su periodo hoy (precio de un producto);
--                   false = también los que empiezan pronto o acabaron hace menos de 90 días.
declare
  v_hoy   date := coalesce(p_hoy, (now() at time zone 'Europe/Madrid')::date);
  v_ids   bigint[];
  v_pares jsonb := '[]'::jsonb;   -- [{id, t}]: qué texto pedido es cada proveedor
  v_cat   bigint;
  v_fam   bigint;
  v_res   jsonb;
  v_todos boolean := p_proveedores is null or cardinality(p_proveedores) = 0;
begin
  if not v_todos then
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 't', x.t)), '[]'::jsonb) into v_pares
      from (select btrim(t) as t, coalesce(
                     (select p.id from proveedores p where lower(p.nombre::text) = lower(btrim(t)) limit 1),
                     (select f.proveedor_id from facturas f
                       where lower(f.proveedor::text) = lower(btrim(t)) and f.proveedor_id is not null limit 1),
                     (select p.id from proveedores p
                       where char_length(btrim(t)) >= 3
                         and (position(lower(btrim(t)) in lower(p.nombre::text)) > 0
                              or position(lower(btrim(t)) in lower(coalesce(p.nombre_comercial, ''))) > 0)
                       order by char_length(p.nombre::text) limit 1)) as id
              from unnest(p_proveedores) t) x
     where x.id is not null;
    select array_agg(distinct (e ->> 'id')::bigint) into v_ids from jsonb_array_elements(v_pares) e;
    if v_ids is null then
      return jsonb_build_object('rappels', '[]'::jsonb, 'sin_rappel', true, 'proveedor_no_encontrado', true);
    end if;
  end if;

  if nullif(btrim(coalesce(p_producto, '')), '') is not null then
    select pc.categoria_id, coalesce(c.padre_id, c.id) into v_cat, v_fam
      from productos_factura pf
      join productos_catalogo pc on pc.id = pf.producto_id
      join categorias_producto c on c.id = pc.categoria_id
     where pf.nombre::text = p_producto
     order by pf.id desc limit 1;
  end if;

  select coalesce(jsonb_agg(e.j order by e.j ->> 'proveedor', e.j ->> 'hasta'), '[]'::jsonb) into v_res
    from (select public.proveedores_rappel_estado(r.id, v_hoy)
                 || case when r.categoria_id is null then jsonb_build_object('aplica', true)
                         when v_cat is null then '{}'::jsonb
                         else jsonb_build_object('aplica', r.categoria_id in (v_cat, v_fam)) end
                 -- El nombre con el que se pidió (el de la factura puede no ser el canónico).
                 || jsonb_build_object('pedido', (select jsonb_agg(distinct e ->> 't') from jsonb_array_elements(v_pares) e
                                                   where (e ->> 'id')::bigint = r.proveedor_id)) as j
            from proveedores_rappels r
           where r.activo
             and (v_todos or r.proveedor_id = any (v_ids))
             and case when coalesce(p_solo_vigentes, true) then v_hoy between r.desde and r.hasta
                      else v_hoy between r.desde - 60 and r.hasta + 90 end) e
   where coalesce((e.j ->> 'aplica')::boolean, true);

  return jsonb_strip_nulls(jsonb_build_object(
    'hoy', v_hoy,
    'rappels', v_res,
    'sin_rappel', case when jsonb_array_length(v_res) = 0 then true end));
end;
$$;
comment on function public.rappels_agente(text[], text, date, boolean) is
  '20261230100000: rappels activos para el chat de Facturas (por proveedor y, si llevan familia, si aplican al producto).';
revoke all on function public.rappels_agente(text[], text, date, boolean) from public, anon;
grant execute on function public.rappels_agente(text[], text, date, boolean) to authenticated, service_role;

do $$
begin
  raise notice 'proveedores_rappels: aplicada';
end;
$$;

commit;

-- VERIFICACIÓN (solo lectura):
--   select polname from pg_policy where polrelid = 'public.proveedores_rappels'::regclass order by 1;
--   select public.proveedores_rappels_listado();
