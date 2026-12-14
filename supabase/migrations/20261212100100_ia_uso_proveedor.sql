set client_encoding = 'UTF8';
-- ============================================================================
-- 20261212100100_ia_uso_proveedor — fase 1 de OpenAI → Anthropic (12/12/2026)
-- ----------------------------------------------------------------------------
-- Las Edge Functions traducir-contenido, format-novedad, resenas-contestador,
-- procesar-logs-web y resumen-logs-web pueden usar Claude Haiku 5.5 si se
-- activa su interruptor (IA_PROVEEDOR_<FUNCION>=anthropic; por defecto OpenAI).
--
--   1. ia_uso.proveedor: quién atendió la llamada ('openai' por defecto, así
--      las filas de siempre quedan bien sin tocarlas).
--   2. ia_registrar_uso gana p_proveedor (último, con default 'openai'). Se
--      BORRA la firma de 12 parámetros y se crea la de 13: si convivieran las
--      dos, una llamada con argumentos nombrados sin p_proveedor sería ambigua.
--      Las funciones desplegadas hoy (12 argumentos nombrados) siguen valiendo.
--      _shared/registrar-uso-ia.ts solo manda p_proveedor cuando no es OpenAI
--      y, si esta migración no está aplicada, repite la llamada sin él.
--   3. Tarifa de claude-haiku-5-5 en ia_precios: 0,10 $ entrada / 0,50 $ salida
--      por millón; cache leída 0,1x (0,01) y escrita a 5 min 1,25x (0,125).
--      OJO: con prompts de más de 100K tokens Anthropic cobra 0,50 / 2,50; estas
--      funciones mandan prompts de pocos miles de tokens.
--
-- Vuelta atrás: supabase/rollbacks/20261212100100_ia_uso_proveedor_ROLLBACK.sql
-- ============================================================================
begin;

alter table public.ia_uso
  add column if not exists proveedor text not null default 'openai'
    check (length(proveedor) between 1 and 40);

comment on column public.ia_uso.proveedor is
  'Proveedor que atendió la llamada: openai (por defecto) o anthropic. Lo manda ia_registrar_uso (p_proveedor).';

-- Por si alguna fila de Claude llegó antes que esta migración (se registra sin p_proveedor).
update public.ia_uso set proveedor = 'anthropic' where modelo like 'claude-%' and proveedor <> 'anthropic';

drop function if exists public.ia_registrar_uso(text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer);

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
  p_duracion_ms         integer default null,
  p_proveedor           text    default 'openai'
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
    llamadas, coste_usd, estado, disparador, duracion_ms, proveedor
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
    p_duracion_ms,
    coalesce(nullif(p_proveedor, ''), 'openai')
  )
  -- Se cualifica con el nombre de la tabla A PROPOSITO: la funcion declara una
  -- columna de salida llamada `id`, asi que un `returning id` seria ambiguo y
  -- plpgsql lo rechaza en tiempo de ejecucion. El schema (`public.`) NO se
  -- puede poner aqui: en RETURNING solo vale el nombre de la relacion.
  returning ia_uso.id into v_id;

  return query select v_id, v_coste, (v_coste is not null);
end;
$$;


comment on function public.ia_registrar_uso(text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer,text) is
  'Registra una llamada a un modelo y calcula su coste con ia_precios. '
  'SECURITY DEFINER, EXECUTE solo service_role. NO suma razonamiento aparte: '
  'ya va dentro de completion_tokens. Modelo sin tarifa -> coste_usd NULL. '
  'p_proveedor: openai (por defecto) | anthropic.';

revoke all on function public.ia_registrar_uso(text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.ia_registrar_uso(text,text,integer,integer,integer,integer,integer,integer,text,text,text,integer,text) to service_role;

insert into public.ia_precios
  (modelo, usd_por_m_input, usd_por_m_cached, usd_por_m_cache_write,
   usd_por_m_output, notas, fuente, verificado_en)
values
  ('claude-haiku-5-5', 0.100000, 0.010000, 0.125000, 0.500000,
   'Anthropic, Claude Haiku 5.5 (fase 1 de la migración desde OpenAI). Tarifa para prompts de hasta 100K tokens; por encima, 0,50 / 2,50. cache_write = escritura de 5 min (1,25x).',
   'Guía de migración de Anthropic (Claude Haiku 5.5), consultada 2026-12-12',
   null)
on conflict (modelo) do update set
  usd_por_m_input       = excluded.usd_por_m_input,
  usd_por_m_cached      = excluded.usd_por_m_cached,
  usd_por_m_cache_write = excluded.usd_por_m_cache_write,
  usd_por_m_output      = excluded.usd_por_m_output,
  notas                 = excluded.notas,
  fuente                = excluded.fuente,
  actualizado_en        = now();

commit;
