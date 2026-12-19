-- Migración: cambiar el número (cédula) de una persona en Personal
--
-- `empleados.num` es la llave con la que el resto del sistema identifica a
-- cada persona (marcaciones, rostros, pagos, evaluaciones, grupos, huellero…)
-- y esas referencias no se actualizan solas. Hasta ahora, cambiar la cédula
-- al editar en Personal se veía en pantalla pero NO se guardaba.
--
-- `empleado_cambiar_num(viejo, nuevo)` lo hace completo y en una sola
-- transacción (si algo falla, no cambia nada):
--   1. crea la ficha con el número nuevo (copia de la actual),
--   2. pasa al número nuevo todo lo que apuntaba al viejo: cualquier columna
--      emp_num, cualquier llave foránea a empleados(num), y las listas
--      grupos_trabajo.miembros y asistencia_sesiones.asignados,
--   3. borra la ficha vieja.
--
-- Uso principal: reemplazar los números provisionales HUELLERO-<código> de
-- las personas creadas desde el huellero por su cédula real.
--
-- Ejecutar en Supabase SQL Editor. Es seguro correrlo más de una vez.

CREATE OR REPLACE FUNCTION empleado_cambiar_num(viejo text, nuevo text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  cols  text;
  r     record;
BEGIN
  nuevo := btrim(nuevo);
  IF nuevo IS NULL OR nuevo = '' THEN RAISE EXCEPTION 'El número nuevo está vacío'; END IF;
  IF viejo = nuevo THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM empleados WHERE num = viejo) THEN
    RAISE EXCEPTION 'No existe nadie con el número %', viejo;
  END IF;
  IF EXISTS (SELECT 1 FROM empleados WHERE num = nuevo) THEN
    RAISE EXCEPTION 'Ya existe otra persona con el número %', nuevo;
  END IF;

  -- 1. Ficha nueva: copia de todas las columnas menos id y num.
  SELECT string_agg(quote_ident(column_name), ', ') INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'empleados' AND column_name NOT IN ('id', 'num');
  EXECUTE format('INSERT INTO empleados (num, %1$s) SELECT $2, %1$s FROM empleados WHERE num = $1', cols)
    USING viejo, nuevo;

  -- 2a. Llaves foráneas hacia empleados(num), se llamen como se llamen.
  FOR r IN
    SELECT cl.relname AS tabla, att.attname AS columna
      FROM pg_constraint con
      JOIN pg_class cl       ON cl.oid = con.conrelid
      JOIN pg_namespace ns   ON ns.oid = cl.relnamespace
      JOIN pg_attribute att  ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
      JOIN pg_attribute ref  ON ref.attrelid = con.confrelid AND ref.attnum = con.confkey[1]
     WHERE con.contype = 'f' AND con.confrelid = 'public.empleados'::regclass
       AND ref.attname = 'num' AND ns.nspname = 'public'
    UNION
    -- 2b. Columnas emp_num sin llave foránea (p. ej. asistencia_correcciones).
    SELECT c.table_name, c.column_name
      FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
     WHERE c.table_schema = 'public' AND c.column_name = 'emp_num' AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('UPDATE public.%I SET %I = $2 WHERE %I = $1', r.tabla, r.columna, r.columna)
      USING viejo, nuevo;
  END LOOP;

  -- 2c. Listas jsonb de números.
  UPDATE grupos_trabajo
     SET miembros = (SELECT jsonb_agg(CASE WHEN x = to_jsonb(viejo) THEN to_jsonb(nuevo) ELSE x END) FROM jsonb_array_elements(miembros) x)
   WHERE miembros ? viejo;
  UPDATE asistencia_sesiones
     SET asignados = (SELECT jsonb_agg(CASE WHEN x = to_jsonb(viejo) THEN to_jsonb(nuevo) ELSE x END) FROM jsonb_array_elements(asignados) x)
   WHERE asignados ? viejo;

  -- 3. Ficha vieja (ya no la referencia nada).
  DELETE FROM empleados WHERE num = viejo;
END $$;

-- Verificar
SELECT proname FROM pg_proc WHERE proname = 'empleado_cambiar_num';
