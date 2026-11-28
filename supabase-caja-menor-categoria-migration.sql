-- Migración: Caja Menor — categoría de gasto en cada factura
-- (Transporte, Alimentación, Mantenimiento, Insumos, Papelería, Trámites,
-- Servicios, Personal de apoyo, Otros). Se guarda el id de la categoría
-- (ej. 'transporte'); NULL = todavía sin clasificar.
-- Ejecutar en Supabase SQL Editor

ALTER TABLE caja_menor_facturas
  ADD COLUMN IF NOT EXISTS categoria text;

CREATE INDEX IF NOT EXISTS idx_caja_menor_facturas_categoria ON caja_menor_facturas(categoria);

-- Verificar
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'caja_menor_facturas' AND column_name = 'categoria';
