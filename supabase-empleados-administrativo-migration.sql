-- Migración: separar personal administrativo de operarios
--
-- `empleados.administrativo = true`: la persona es administrativa. Se le sigue
-- viendo la asistencia (entra y sale por el huellero, aparece dentro/fuera en
-- el Biométrico), pero NO se liquida por contenedor: no entra a la
-- Liquidación (semana/día) y sus horas no cuentan como jornada del grupo.
-- Se marca o desmarca en Personal → Editar.
--
-- Ejecutar en Supabase SQL Editor. Es seguro correrlo más de una vez.

ALTER TABLE empleados ADD COLUMN IF NOT EXISTS administrativo boolean NOT NULL DEFAULT false;

-- Verificar
SELECT column_name, data_type, column_default FROM information_schema.columns
WHERE table_name = 'empleados' AND column_name = 'administrativo';
