-- Migración: correcciones de marcaciones y cierre de semanas (Asistencia)
-- - `asistencia_correcciones`: historial de cada corrección hecha a mano a una
--   entrada/salida del biométrico (quién, cuándo, qué cambió y por qué).
--   Las marcaciones corregidas quedan en asistencia_eventos con via = 'correccion'.
-- - `asistencia_semanas`: semanas de pago cerradas (bloqueadas) al guardar la
--   liquidación en Nómina. Mientras una semana está cerrada no se pueden
--   corregir sus marcaciones; para cambiar algo hay que desbloquearla con un
--   motivo, y todo queda en `historial`.
-- Ejecutar en Supabase SQL Editor. Es seguro correrlo más de una vez.

CREATE TABLE IF NOT EXISTS asistencia_correcciones (
  id             bigint PRIMARY KEY,
  sesion_id      bigint,
  emp_num        text NOT NULL,
  accion         text NOT NULL,          -- agregar | cambiar_hora | eliminar
  tipo           text,                   -- entrada | salida
  hora_anterior  timestamptz,
  hora_nueva     timestamptz,
  motivo         text NOT NULL,
  hecho_por      text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_asistencia_correcciones_sesion ON asistencia_correcciones(sesion_id);

CREATE TABLE IF NOT EXISTS asistencia_semanas (
  lunes          date PRIMARY KEY,
  bloqueada      boolean NOT NULL DEFAULT true,
  bloqueada_por  text,
  bloqueada_en   timestamptz,
  total          numeric,
  historial      jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{ accion, por, en, motivo, total }]
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Igual que las demás tablas de Asistencia mientras no se active el RLS
-- (supabase-seguridad-rls-migration.sql ya incluye estas dos tablas).
ALTER TABLE asistencia_correcciones DISABLE ROW LEVEL SECURITY;
ALTER TABLE asistencia_semanas      DISABLE ROW LEVEL SECURITY;

-- Tiempo real: que un cierre o una corrección se vea al instante en todos los dispositivos.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['asistencia_correcciones','asistencia_semanas'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE %I', t);
    END IF;
  END LOOP;
END $$;

-- Verificar
SELECT table_name, column_name, data_type FROM information_schema.columns
WHERE table_name IN ('asistencia_correcciones','asistencia_semanas') ORDER BY table_name, ordinal_position;
