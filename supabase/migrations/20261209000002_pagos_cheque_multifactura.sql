-- ============================================================================
-- MIGRACIÓN: TRAZABILIDAD MULTI-FACTURA EN PAGOS DE CHEQUES CONSOLIDADOS
-- ============================================================================

ALTER TABLE public.pagos_facturas_compras
  ADD COLUMN IF NOT EXISTS facturas_ids UUID[],
  ADD COLUMN IF NOT EXISTS folios_asociados TEXT,
  ADD COLUMN IF NOT EXISTS facturas_detalle JSONB,
  ADD COLUMN IF NOT EXISTS usuario_nombre TEXT;
