-- ============================================================================
-- MIGRACIÓN: CANJE AGRUPADO MULTI-FACTURA CON MÚLTIPLES CHEQUES E INTERÉS GLOBAL
-- ============================================================================

-- 1. Agregar columnas de lote y desglose capital/interés en cheques_compras
ALTER TABLE public.cheques_compras
  ADD COLUMN IF NOT EXISTS canje_lote_id UUID,
  ADD COLUMN IF NOT EXISTS monto_capital NUMERIC,
  ADD COLUMN IF NOT EXISTS monto_interes NUMERIC DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_cheques_compras_lote
  ON public.cheques_compras(canje_lote_id);

-- 2. Actualizar vista_compromisos_compras para consolidar cheques multi-factura por folio y fecha
CREATE OR REPLACE VIEW vista_compromisos_compras AS
-- 1. Cheques Emitidos a Fecha (consolidados por proveedor + n° cheque + fecha)
SELECT
    MIN(c.id::text)::uuid AS id,
    'CHEQUE' AS modalidad,
    f.rut_proveedor,
    MAX(f.razon_social) AS razon_social,
    CONCAT(
        'Cheque #',
        c.numero_cheque,
        ' [FAC ',
        STRING_AGG(DISTINCT CONCAT('#', f.folio), ', ' ORDER BY CONCAT('#', f.folio)),
        ']'
    ) AS referencia_doc,
    c.fecha_vencimiento,
    SUM(c.monto_cheque) AS monto,
    MIN(c.created_at) AS created_at
FROM cheques_compras c
JOIN facturas_compras f ON c.factura_id = f.id
WHERE c.estado = 'EMITIDO'
GROUP BY f.rut_proveedor, c.numero_cheque, c.fecha_vencimiento

UNION ALL

-- 2. Facturas en Factoring
SELECT
    f.id,
    'FACTORING' AS modalidad,
    f.rut_proveedor,
    f.razon_social,
    CONCAT('FAC #', f.folio) AS referencia_doc,
    f.fecha_vencimiento,
    f.monto_total AS monto,
    f.created_at
FROM facturas_compras f
WHERE f.estado = 'FACTORING' AND f.monto_total > 0

UNION ALL

-- 3. Facturas en Confirming
SELECT
    f.id,
    'CONFIRMING' AS modalidad,
    f.rut_proveedor,
    f.razon_social,
    CONCAT('FAC #', f.folio) AS referencia_doc,
    f.fecha_vencimiento,
    f.monto_total AS monto,
    f.created_at
FROM facturas_compras f
WHERE f.estado = 'CONFIRMING' AND f.monto_total > 0;
