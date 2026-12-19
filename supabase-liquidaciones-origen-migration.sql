-- Migración: origen de cada pago guardado en Nómina desde la Liquidación
--
-- La liquidación de contenedores ahora se puede guardar por DÍA o por SEMANA.
-- `origen` dice de dónde salió cada pago ("dia:2026-12-19" o
-- "semana:2026-12-14") para que, al guardar la semana, se descuente lo que ya
-- se pagó día por día y nadie cobre dos veces. Los pagos de antes quedan sin
-- origen (los semanales se reconocen por la fecha del domingo).
--
-- Ejecutar en Supabase SQL Editor. Es seguro correrlo más de una vez.

ALTER TABLE liquidaciones ADD COLUMN IF NOT EXISTS origen text;
CREATE INDEX IF NOT EXISTS idx_liquidaciones_origen ON liquidaciones(origen) WHERE origen IS NOT NULL;

-- Verificar
SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'liquidaciones' AND column_name = 'origen';
