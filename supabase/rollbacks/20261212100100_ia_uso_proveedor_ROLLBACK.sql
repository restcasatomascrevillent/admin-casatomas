set client_encoding = 'UTF8';
-- Vuelta atrás de 20261212100100_ia_uso_proveedor.sql: vuelve a la firma de 12
-- parámetros de ia_registrar_uso (copia literal de 20260928193000_costes_sistema),
-- quita ia_uso.proveedor y la tarifa de claude-haiku-5-5.
-- Antes de aplicarla, deja todas las funciones en OpenAI (sin IA_PROVEEDOR_*=anthropic):
-- registrar-uso-ia.ts reintenta sin p_proveedor, así que no se pierden filas.
begin;

drop function if exists public.ia_registrar_uso(text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer,text);

create or replace function public.ia_registrar_uso(
  p_funcion             text,
  p_modelo              text,
  p_prompt_tokens       integer default 0,
  p_completion_tokens   integer default 0,
  p_razonamiento_tokens integer default 0,
  p_cached_tokens       integer default 0,
  p_cache_write_tokens  integer default 0,
  p_llamadas            integer default 1,
  p_operacion           text    default 'chat',
  p_estado              text    default 'ok',
  p_disparador          text    default null,
  p_duracion_ms         integer default null
)
returns table (
  id        bigint,
  coste_usd numeric,
  tarifado  boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prompt      integer := greatest(coalesce(p_prompt_tokens, 0), 0);
  v_completion  integer := greatest(coalesce(p_completion_tokens, 0), 0);
  v_razon       integer := greatest(coalesce(p_razonamiento_tokens, 0), 0);
  v_cached      integer := greatest(coalesce(p_cached_tokens, 0), 0);
  v_cache_w     integer := greatest(coalesce(p_cache_write_tokens, 0), 0);
  v_precio      public.ia_precios;
  v_coste       numeric(12,6);
  v_input_neto  integer;
  v_id          bigint;
begin
  -- Se NORMALIZA en vez de rechazar. Esta funcion la llama codigo de
  -- contabilidad en un bloque que nunca debe romper la funcion de negocio: si
  -- el `usage` de OpenAI viene raro, es mejor guardar una fila con numeros
  -- saneados que no guardar nada. Los CHECK de la tabla son la red de
  -- seguridad, no el sitio donde se valida.
  if v_razon > v_completion then
    v_razon := v_completion;
  end if;
  if v_cached + v_cache_w > v_prompt then
    -- Se recortan proporcionalmente por el lado del cache, que es el dato
    -- menos fiable (la API no siempre lo devuelve con el mismo nombre).
    v_cached  := least(v_cached, v_prompt);
    v_cache_w := least(v_cache_w, v_prompt - v_cached);
  end if;

  select * into v_precio from public.ia_precios p where p.modelo = p_modelo;

  if found then
    -- Los cached y los cache_write SALEN de los prompt_tokens: el input que se
    -- cobra a tarifa plena es el resto. Misma cuenta que costeUsd() de
    -- chat-web (index.ts:165), para que las dos den lo mismo.
    v_input_neto := greatest(v_prompt - v_cached - v_cache_w, 0);
    v_coste := (
        v_input_neto * v_precio.usd_por_m_input
      -- Si el modelo no declara tarifa de cache, los cached se cobran como
      -- input normal. NO se cobran a 0: eso seria regalar tokens que OpenAI
      -- factura.
      + v_cached    * coalesce(v_precio.usd_por_m_cached, v_precio.usd_por_m_input)
      + v_cache_w   * coalesce(v_precio.usd_por_m_cache_write, v_precio.usd_por_m_input)
      -- completion_tokens YA INCLUYE el razonamiento. NO se suma v_razon.
      + v_completion * v_precio.usd_por_m_output
    ) / 1000000.0;
    v_coste := round(v_coste, 6);
  else
    v_coste := null;  -- modelo sin tarifa: "sin datos", no 0.
  end if;

  insert into public.ia_uso (
    funcion, operacion, modelo,
    prompt_tokens, cached_tokens, cache_write_tokens,
    completion_tokens, razonamiento_tokens,
    llamadas, coste_usd, estado, disparador, duracion_ms
  ) values (
    p_funcion,
    coalesce(nullif(p_operacion, ''), 'chat'),
    p_modelo,
    v_prompt, v_cached, v_cache_w,
    v_completion, v_razon,
    greatest(coalesce(p_llamadas, 1), 0),
    v_coste,
    coalesce(nullif(p_estado, ''), 'ok'),
    left(nullif(p_disparador, ''), 200),
    p_duracion_ms
  )
  -- Se cualifica con el nombre de la tabla A PROPOSITO: la funcion declara una
  -- columna de salida llamada `id`, asi que un `returning id` seria ambiguo y
  -- plpgsql lo rechaza en tiempo de ejecucion. El schema (`public.`) NO se
  -- puede poner aqui: en RETURNING solo vale el nombre de la relacion.
  returning ia_uso.id into v_id;

  return query select v_id, v_coste, (v_coste is not null);
end;
$$;


comment on function public.ia_registrar_uso(text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer) is
  'Registra una llamada a un modelo y calcula su coste con ia_precios. '
  'SECURITY DEFINER, EXECUTE solo service_role. NO suma razonamiento aparte: '
  'ya va dentro de completion_tokens. Modelo sin tarifa -> coste_usd NULL.';

revoke all on function public.ia_registrar_uso(text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer) from public, anon, authenticated;
grant execute on function public.ia_registrar_uso(text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer) to service_role;

alter table public.ia_uso drop column if exists proveedor;

delete from public.ia_precios where modelo = 'claude-haiku-5-5';

commit;
