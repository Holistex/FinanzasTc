-- ============================================================================
-- MIGRACIÓN: FLUJO FACTORING -> CHEQUES CON INTERÉS Y PAGO INDIVIDUAL POR CHEQUE
-- ============================================================================

-- 1. Trazabilidad de origen/factoring y cobro real en cheques_compras
ALTER TABLE public.cheques_compras
  ADD COLUMN IF NOT EXISTS origen_previo VARCHAR(40),
  ADD COLUMN IF NOT EXISTS factoring_id UUID,
  ADD COLUMN IF NOT EXISTS factoring_nombre TEXT,
  ADD COLUMN IF NOT EXISTS fecha_pago_real DATE,
  ADD COLUMN IF NOT EXISTS pagado_por TEXT;

-- 2. Trazabilidad de factoring y lote en facturas_compras
ALTER TABLE public.facturas_compras
  ADD COLUMN IF NOT EXISTS factoring_nombre TEXT,
  ADD COLUMN IF NOT EXISTS fecha_vencimiento_factoring DATE,
  ADD COLUMN IF NOT EXISTS origen_previo VARCHAR(40),
  ADD COLUMN IF NOT EXISTS canje_lote_id UUID;

-- 3. Columnas de desglose y beneficiario en pagos_facturas_compras
ALTER TABLE public.pagos_facturas_compras
  ADD COLUMN IF NOT EXISTS monto_capital NUMERIC,
  ADD COLUMN IF NOT EXISTS monto_interes NUMERIC,
  ADD COLUMN IF NOT EXISTS modalidad VARCHAR(40),
  ADD COLUMN IF NOT EXISTS numero_cheque VARCHAR(100),
  ADD COLUMN IF NOT EXISTS banco_emisor TEXT,
  ADD COLUMN IF NOT EXISTS beneficiario_pago TEXT,
  ADD COLUMN IF NOT EXISTS comprobante_ref TEXT;
