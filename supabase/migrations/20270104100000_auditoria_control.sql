set client_encoding = 'UTF8';
-- ===========================================================================
-- 20270104100000_auditoria_control — «Control» en Auditoría: lector de etiquetas y fotos de carta (19/12/2026)
-- ===========================================================================
-- Pablo (19/12/2026): una subsección «Control» en Auditoría con un calendario que enseñe, día a día,
-- las subidas de facturas, el lector de etiquetas de vino, las fotos de los platos, las novedades, el
-- menú del día, las tapas, las conversaciones con la IA y los cambios de platos y vinos.
--
-- Casi todo ya está en audit_log (cambios de Platos, Vinos, novedades, menus_diarios, tapas; preguntas a
-- la IA de facturas) o en sus tablas (ocr_trabajos, notificaciones_dashboard). Lo que NO quedaba en
-- ningún sitio es lo que pasa en el navegador:
--   · el lector de etiquetas de vino (si leyó bien, qué foto se le dio y qué datos sacó);
--   · la subida de una foto de carta (qué foto se subió, si se le quitó el fondo y qué foto ha quedado).
--
-- registrar_control_panel(tipo, registro, detalles) lo apunta en audit_log como
--   accion = 'ejecutar', tabla = 'control_panel', detalles.tipo_evento = el tipo.
-- Autor = auth.uid() (nunca lo elige el navegador). Solo se guardan las claves conocidas, con tamaño
-- acotado; la miniatura es una foto JPEG/WebP pequeña (≤ 150 KB en base64) para verla en el control,
-- no la foto original (que sigue yendo solo a Drive). Máximo 120 registros por persona cada 10 minutos.
--
-- APLICAR (nunca `db push`): en el SQL Editor. Idempotente.
-- Deshacer: supabase/rollbacks/20270104100000_auditoria_control_ROLLBACK.sql
-- ===========================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.registrar_control_panel(p_tipo text, p_registro text DEFAULT NULL, p_detalles jsonb DEFAULT '{}'::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_d jsonb := coalesce(p_detalles, '{}'::jsonb);
  v_resultado text := coalesce(nullif(v_d->>'resultado', ''), 'completada');
  v_detalles jsonb;
  v_id uuid;
  v_texto_corto CONSTANT integer := 300;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Acceso no permitido' USING ERRCODE = '42501'; END IF;
  IF p_tipo IS NULL OR p_tipo NOT IN ('lector_etiqueta_vino', 'foto_carta') THEN
    RAISE EXCEPTION 'Tipo de control no válido';
  END IF;
  IF jsonb_typeof(v_d) <> 'object' THEN RAISE EXCEPTION 'Detalles no válidos'; END IF;
  IF v_resultado NOT IN ('completada', 'fallida', 'aviso') THEN v_resultado := 'completada'; END IF;
  IF (SELECT count(*) FROM public.audit_log
      WHERE actor_user_id = v_actor AND tabla = 'control_panel' AND created_at > now() - interval '10 minutes') >= 120 THEN
    RAISE EXCEPTION 'Demasiados registros de control seguidos';
  END IF;

  v_detalles := jsonb_strip_nulls(jsonb_build_object(
    'tipo_evento', p_tipo,
    'origen', 'panel',
    'resultado', v_resultado,
    'operacion', left(CASE p_tipo WHEN 'lector_etiqueta_vino' THEN 'Lector de etiquetas de vino' ELSE 'Foto de carta' END
      || coalesce(': ' || nullif(btrim(coalesce(v_d->>'nombre', v_d->'datos'->>'nombre')), ''), ''), v_texto_corto),
    'tabla_ficha', CASE WHEN v_d->>'tabla_ficha' IN ('Platos', 'Vinos', 'Bebidas', 'Cocteles') THEN v_d->>'tabla_ficha' END,
    'nombre', left(nullif(btrim(v_d->>'nombre'), ''), v_texto_corto),
    'error', left(nullif(btrim(v_d->>'error'), ''), 1000),
    'aviso', left(nullif(btrim(v_d->>'aviso'), ''), 1000),
    'lectura_id', CASE WHEN v_d->>'lectura_id' ~ '^[A-Za-z0-9-]{8,64}$' THEN v_d->>'lectura_id' END,
    'recorte', CASE WHEN v_d->>'recorte' IN ('con_fondo', 'fallido', 'sin_recorte') THEN v_d->>'recorte' END,
    'metodo_recorte', left(nullif(v_d->>'metodo_recorte', ''), 40),
    'eleccion', CASE WHEN v_d->>'eleccion' IN ('carta', 'original') THEN v_d->>'eleccion' END,
    'original_en_drive', CASE WHEN jsonb_typeof(v_d->'original_en_drive') = 'boolean' THEN v_d->'original_en_drive' END,
    'duracion_ms', CASE WHEN jsonb_typeof(v_d->'duracion_ms') = 'number' THEN v_d->'duracion_ms' END,
    'foto_final', CASE WHEN v_d->>'foto_final' ~ '^https://[^\s"<>]+$' AND length(v_d->>'foto_final') <= 1000 THEN v_d->>'foto_final' END,
    'miniatura', CASE WHEN v_d->>'miniatura' ~ '^data:image/(jpeg|webp|png);[A-Za-z0-9+/=;,]+$'
      AND length(v_d->>'miniatura') <= 150000 THEN v_d->>'miniatura' END,
    -- Lo que leyó la IA de la etiqueta (solo texto corto, sin la foto ni los precios de tienda).
    'datos', CASE WHEN jsonb_typeof(v_d->'datos') = 'object' THEN jsonb_strip_nulls(jsonb_build_object(
      'nombre', left(nullif(btrim(v_d->'datos'->>'nombre'), ''), v_texto_corto),
      'bodega', left(nullif(btrim(v_d->'datos'->>'bodega'), ''), v_texto_corto),
      'anada', left(nullif(btrim(v_d->'datos'->>'anada'), ''), 10),
      'categoria', left(nullif(btrim(v_d->'datos'->>'categoria'), ''), 100),
      'denominacion_origen', left(nullif(btrim(v_d->'datos'->>'denominacion_origen'), ''), v_texto_corto),
      'ubicacion_region', left(nullif(btrim(v_d->'datos'->>'ubicacion_region'), ''), 100),
      'ubicacion_pais', left(nullif(btrim(v_d->'datos'->>'ubicacion_pais'), ''), 100),
      'precio_sugerido', CASE WHEN jsonb_typeof(v_d->'datos'->'precio_sugerido') = 'number' THEN v_d->'datos'->'precio_sugerido' END,
      'identificacion_ambigua', CASE WHEN jsonb_typeof(v_d->'datos'->'identificacion_ambigua') = 'boolean' THEN v_d->'datos'->'identificacion_ambigua' END,
      'motivo_ambiguedad', left(nullif(btrim(v_d->'datos'->>'motivo_ambiguedad'), ''), v_texto_corto)
    )) END
  ));

  INSERT INTO public.audit_log(actor_user_id, accion, tabla, registro_id, detalles)
  VALUES (v_actor, 'ejecutar', 'control_panel', left(nullif(btrim(p_registro), ''), 100), v_detalles)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.registrar_control_panel(text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_control_panel(text, text, jsonb) TO authenticated;

-- El calendario de «Control» pide un mes de una de estas tablas por created_at.
CREATE INDEX IF NOT EXISTS idx_audit_log_tabla_fecha ON public.audit_log (tabla, created_at DESC);

COMMIT;
