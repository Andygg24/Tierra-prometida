-- Migración: Control de Canastillas (Recepción → pestaña "Control de Canastillas")
-- Formato "CONTROL INGRESO Y SALIDA DE CANASTILLAS": entrega de canastillas a
-- proveedor y recibo de canastillas del proveedor, con saldo por proveedor.
-- Es independiente del módulo de canastillas con QR (tablas canastillas /
-- canastilla_movimientos): aquí se lleva por CANTIDAD, no por canastilla.
--
-- Saldo de un proveedor = saldo_inicial + entregas − recibos
-- (positivo = canastillas que el proveedor tiene de Tierra Prometida).
--
-- Ejecutar en Supabase SQL Editor

CREATE TABLE IF NOT EXISTS canastillas_control (
  id                bigint PRIMARY KEY,          -- generado client-side (Date.now())
  tipo              text   NOT NULL,             -- entrega | recibo | saldo_inicial
  fecha             date   NOT NULL,
  hora              text,                        -- "HH:MM"
  proveedor         text   NOT NULL,
  persona           text,                        -- quien entrega (entrega) / quien recibe (recibo)
  placa             text,
  cant_buen_estado  integer NOT NULL DEFAULT 0,
  cant_danadas      integer NOT NULL DEFAULT 0,
  observaciones     text,
  firma_recibe      text,                        -- dataURL PNG
  firma_entrega     text,                        -- dataURL PNG
  registrado_por    text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT canastillas_control_tipo_chk CHECK (tipo IN ('entrega','recibo','saldo_inicial')),
  CONSTRAINT canastillas_control_cant_chk CHECK (cant_buen_estado >= 0 AND cant_danadas >= 0)
);

CREATE INDEX IF NOT EXISTS idx_canastillas_control_proveedor ON canastillas_control(proveedor);
CREATE INDEX IF NOT EXISTS idx_canastillas_control_fecha     ON canastillas_control(fecha);

ALTER TABLE canastillas_control DISABLE ROW LEVEL SECURITY;
ALTER TABLE canastillas_control REPLICA IDENTITY FULL;

-- Realtime (para que varios dispositivos vean los movimientos al instante)
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE canastillas_control;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Verificar
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_name = 'canastillas_control'
ORDER BY ordinal_position;
