-- ============================================================================
-- MIGRACIÓN: ASIGNACIÓN DE COMERCIAL A CARGO EN MANTENEDOR DE ON
-- ============================================================================

ALTER TABLE public.mantenedor_on
  ADD COLUMN IF NOT EXISTS comercial_id UUID,
  ADD COLUMN IF NOT EXISTS comercial_nombre TEXT,
  ADD COLUMN IF NOT EXISTS comercial_usuario TEXT,
  ADD COLUMN IF NOT EXISTS comercial_correo TEXT;
