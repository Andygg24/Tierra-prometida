-- Migración: cierre automático de procesos a las 11:59 p. m. (hora Colombia)
--
-- Todos los días a las 11:59 p. m. se cierra cualquier proceso de contenedor
-- que siga abierto, igual que al cerrarlo a mano en el Biométrico:
--   · el proceso queda cerrado (activa = false, cerrada_en = ahora);
--   · los temporales del grupo pasan a inactivos;
--   · quien tenga entrada sin salida NO recibe salida inventada: se le paga
--     completo y queda la observación "entrada sin salida" para revisar.
-- Corre dentro de Supabase (pg_cron): no hace falta tener Jarvis abierto.
--
-- Ejecutar en Supabase SQL Editor. Es seguro correrlo más de una vez.

ALTER TABLE asistencia_sesiones ADD COLUMN IF NOT EXISTS cerrada_por text;

CREATE OR REPLACE FUNCTION asistencia_cierre_automatico()
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  s record;
  n integer := 0;
BEGIN
  FOR s IN SELECT id, grupo_trabajo_id FROM asistencia_sesiones WHERE activa FOR UPDATE LOOP
    UPDATE empleados SET activo = false
     WHERE es_temporal
       AND num IN (SELECT jsonb_array_elements_text(COALESCE(g.miembros, '[]'::jsonb))
                     FROM grupos_trabajo g WHERE g.id = s.grupo_trabajo_id);
    UPDATE asistencia_sesiones
       SET activa = false, cerrada_en = now(), cerrada_por = 'Cierre automático 11:59 p. m.'
     WHERE id = s.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

-- Programación: 11:59 p. m. de Colombia = 04:59 UTC (Colombia no cambia de hora).
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'asistencia-cierre-automatico';
SELECT cron.schedule('asistencia-cierre-automatico', '59 4 * * *', $$SELECT asistencia_cierre_automatico()$$);

-- Verificar: debe salir una fila con schedule '59 4 * * *'
SELECT jobname, schedule, command, active FROM cron.job WHERE jobname = 'asistencia-cierre-automatico';
