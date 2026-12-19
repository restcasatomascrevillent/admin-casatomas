set client_encoding = 'UTF8';
-- Vuelta atrás de 20270104100000_auditoria_control. Los registros ya guardados en audit_log se quedan
-- (son historia de auditoría); solo deja de poder registrarse nada nuevo de «Control».
BEGIN;
DROP FUNCTION IF EXISTS public.registrar_control_panel(text, text, jsonb);
DROP INDEX IF EXISTS public.idx_audit_log_tabla_fecha;
COMMIT;
