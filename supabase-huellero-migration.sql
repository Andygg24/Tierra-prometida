-- Migración: Huellero ZKTeco (MB10-VL) integrado a Asistencia
--
-- Las marcaciones del huellero llegan a `huellero_marcaciones` (hoy las copia
-- el sincronizador desde BioTime; más adelante las enviará el aparato directo
-- al backend). Cada marcación nueva se convierte en una entrada/salida de
-- `asistencia_eventos` (via = 'huellero'), con las mismas reglas del
-- Biométrico de la app:
--   · alterna entrada/salida según la última marca de la persona
--     (en el proceso abierto a esa hora, o en la jornada si no hay proceso);
--   · ignora la doble marcación dentro de "minutosEntreMarcas" (Reglas de pago);
--   · no toca semanas cerradas;
--   · la primera entrada del día deja "Presente" en la asistencia.
--
-- IMPORTANTE: nada se convierte hasta que en Asistencia → Huellero se active
-- la conversión con una fecha de inicio (configuracion.huellero.desde). Antes
-- de eso las marcaciones solo se guardan y se ven, sin afectar pagos.
--
-- Tablas:
--   huellero_dispositivos   aparato(s): número de serie, modelo, última conexión
--   huellero_usuarios       personas registradas en el aparato + enlace con Personal
--   huellero_marcaciones    cada marcación tal como la registró el aparato
--   biometria_autorizaciones  autorización de tratamiento de datos biométricos
--                             (Ley 1581 de 2012) por persona
--
-- No se guardan plantillas de huella ni fotos de rostro: eso vendrá después,
-- cifrado y en una tabla aparte con acceso restringido.
--
-- Ejecutar en Supabase SQL Editor. Es seguro correrlo más de una vez.

-- ── Tablas ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS huellero_dispositivos (
  sn               text PRIMARY KEY,
  nombre           text,
  modelo           text,
  ip               text,
  firmware         text,
  ultima_conexion  timestamptz,
  ultima_sync      timestamptz,             -- última copia desde BioTime
  info             jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS huellero_usuarios (
  pin              text PRIMARY KEY,        -- código de la persona en el huellero
  nombre           text,                    -- nombre como está en el huellero
  emp_num          text REFERENCES empleados(num) ON DELETE SET NULL,
  enlazado_por     text,
  enlazado_en      timestamptz,
  ignorar          boolean NOT NULL DEFAULT false,  -- p. ej. el técnico que instaló el aparato: no es trabajador
  actualizado_en   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_huellero_usuarios_emp ON huellero_usuarios(emp_num) WHERE emp_num IS NOT NULL;

CREATE TABLE IF NOT EXISTS huellero_marcaciones (
  id               bigserial PRIMARY KEY,
  sn               text NOT NULL,
  pin              text NOT NULL,
  hora             timestamptz NOT NULL,    -- hora de Colombia ya convertida
  verificacion     int,                     -- 1 huella · 15 rostro · 4 tarjeta (código ZKTeco)
  estado_aparato   int,                     -- 255 = automático (el aparato no distingue entrada/salida)
  origen           text NOT NULL DEFAULT 'biotime',   -- biotime | push
  origen_id        text,                    -- id de la marcación en BioTime
  -- Resultado de convertirla en entrada/salida de Asistencia:
  --   pendiente · registrada · historico (anterior a la fecha de inicio)
  --   sin_enlace (la persona no está enlazada con Personal) · repetida
  --   semana_cerrada · inactivo · ignorada
  proceso          text NOT NULL DEFAULT 'pendiente',
  evento_id        bigint,
  nota             text,
  recibida_en      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sn, pin, hora)
);
CREATE INDEX IF NOT EXISTS idx_huellero_marcaciones_hora    ON huellero_marcaciones(hora);
CREATE INDEX IF NOT EXISTS idx_huellero_marcaciones_proceso ON huellero_marcaciones(proceso) WHERE proceso IN ('pendiente','sin_enlace');

CREATE TABLE IF NOT EXISTS biometria_autorizaciones (
  id               bigserial PRIMARY KEY,
  emp_num          text NOT NULL REFERENCES empleados(num) ON DELETE CASCADE,
  datos            text[] NOT NULL DEFAULT ARRAY['huella','rostro'],
  autoriza         boolean NOT NULL,        -- false = revocó la autorización
  medio            text NOT NULL,           -- 'firma en papel' | 'formato digital' | ...
  documento_url    text,                    -- soporte escaneado, si lo hay
  observaciones    text,
  registrado_por   text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_biometria_autorizaciones_emp ON biometria_autorizaciones(emp_num, created_at DESC);

-- Igual que las demás tablas de Asistencia mientras no se active el RLS
-- (al activarlo, agregar estas cuatro a supabase-seguridad-rls-migration.sql).
ALTER TABLE huellero_dispositivos     DISABLE ROW LEVEL SECURITY;
ALTER TABLE huellero_usuarios         DISABLE ROW LEVEL SECURITY;
ALTER TABLE huellero_marcaciones      DISABLE ROW LEVEL SECURITY;
ALTER TABLE biometria_autorizaciones  DISABLE ROW LEVEL SECURITY;

-- ── Convertir marcaciones pendientes en entradas/salidas ───────────────
CREATE OR REPLACE FUNCTION huellero_procesar() RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  cfg        jsonb;
  desde      timestamptz;
  m          record;
  emp        record;
  ses        record;
  ultimo     record;
  inicio     timestamptz;
  jornada    timestamptz;
  v_lunes    date;
  min_rep    numeric;
  tipo_ev    text;
  nuevo_id   bigint;
  dia        date;
  num_cont   text;
  n          int := 0;
BEGIN
  -- Un solo proceso a la vez (dos sincronizaciones simultáneas alternarían mal).
  IF NOT pg_try_advisory_xact_lock(hashtext('huellero_procesar')) THEN RETURN 0; END IF;

  SELECT valor INTO cfg FROM configuracion WHERE clave = 'huellero';
  desde := NULLIF(cfg->>'desde', '')::timestamptz;
  IF desde IS NULL THEN RETURN 0; END IF;     -- conversión apagada

  -- Lo anterior a la fecha de inicio queda solo como histórico.
  UPDATE huellero_marcaciones SET proceso = 'historico'
   WHERE proceso = 'pendiente' AND hora < desde;

  FOR m IN SELECT * FROM huellero_marcaciones
            WHERE proceso = 'pendiente' ORDER BY hora, id
  LOOP
    SELECT hu.emp_num, hu.ignorar INTO emp FROM huellero_usuarios hu WHERE hu.pin = m.pin;
    IF emp.ignorar IS TRUE THEN
      UPDATE huellero_marcaciones SET proceso = 'ignorada' WHERE id = m.id; CONTINUE;
    END IF;
    IF emp.emp_num IS NULL THEN
      UPDATE huellero_marcaciones SET proceso = 'sin_enlace' WHERE id = m.id; CONTINUE;
    END IF;

    SELECT e.num, e.nombre, e.activo INTO emp FROM empleados e WHERE e.num = emp.emp_num;
    IF NOT emp.activo THEN
      UPDATE huellero_marcaciones SET proceso = 'inactivo', nota = emp.nombre || ' está inactivo en Personal' WHERE id = m.id; CONTINUE;
    END IF;

    dia   := (m.hora AT TIME ZONE 'America/Bogota')::date;
    v_lunes := dia - ((extract(isodow FROM dia)::int) - 1);

    IF EXISTS (SELECT 1 FROM asistencia_semanas s WHERE s.lunes = v_lunes AND s.bloqueada) THEN
      UPDATE huellero_marcaciones SET proceso = 'semana_cerrada',
             nota = 'La semana estaba cerrada; corregir a mano si hace falta' WHERE id = m.id;
      CONTINUE;
    END IF;

    -- Regla de doble marcación vigente esa semana (por defecto 10 min).
    SELECT (v->>'minutosEntreMarcas')::numeric INTO min_rep
      FROM configuracion c, jsonb_array_elements(c.valor->'historial') v
     WHERE c.clave = 'reglas_pago_proceso' AND v->>'desde' <= v_lunes::text
       AND COALESCE(v->>'minutosEntreMarcas','') <> ''
     ORDER BY v->>'desde' DESC LIMIT 1;
    min_rep := COALESCE(min_rep, 10);

    -- ¿Había un proceso (contenedor) abierto a la hora de la marcación?
    SELECT s.id, s.contenedor_id, s.grupo_trabajo_id INTO ses
      FROM asistencia_sesiones s
     WHERE s.abierta_en <= m.hora AND (s.cerrada_en IS NULL OR s.cerrada_en > m.hora)
     ORDER BY s.abierta_en DESC LIMIT 1;

    IF ses.id IS NOT NULL THEN
      SELECT tipo, hora INTO ultimo FROM asistencia_eventos
       WHERE sesion_id = ses.id AND emp_num = emp.num AND hora <= m.hora
       ORDER BY hora DESC LIMIT 1;
    ELSE
      -- Sin proceso: misma jornada del Biométrico (desde "Cerrar día" o la medianoche).
      SELECT NULLIF(valor->>'inicio','')::timestamptz INTO jornada FROM configuracion WHERE clave = 'biometrico_jornada';
      inicio := (dia::timestamp AT TIME ZONE 'America/Bogota');
      IF jornada IS NOT NULL AND jornada <= m.hora AND jornada > inicio THEN inicio := jornada; END IF;
      SELECT tipo, hora INTO ultimo FROM asistencia_eventos
       WHERE emp_num = emp.num AND hora >= inicio AND hora <= m.hora
       ORDER BY hora DESC LIMIT 1;
    END IF;

    IF ultimo.hora IS NOT NULL AND m.hora - ultimo.hora < make_interval(mins => min_rep::int) THEN
      UPDATE huellero_marcaciones SET proceso = 'repetida',
             nota = format('Ya tenía %s a las %s', ultimo.tipo, to_char(ultimo.hora AT TIME ZONE 'America/Bogota', 'HH24:MI'))
       WHERE id = m.id;
      CONTINUE;
    END IF;

    tipo_ev := CASE WHEN ultimo.tipo IS NULL OR ultimo.tipo = 'salida' THEN 'entrada' ELSE 'salida' END;

    -- Mismo formato de id que usa la app (milisegundos); si choca, el siguiente libre.
    nuevo_id := (extract(epoch FROM clock_timestamp()) * 1000)::bigint;
    WHILE EXISTS (SELECT 1 FROM asistencia_eventos WHERE id = nuevo_id) LOOP nuevo_id := nuevo_id + 1; END LOOP;

    INSERT INTO asistencia_eventos (id, sesion_id, emp_num, tipo, hora, via)
    VALUES (nuevo_id, ses.id, emp.num, tipo_ev, m.hora, 'huellero');

    IF ses.id IS NOT NULL AND tipo_ev = 'entrada' THEN
      -- Que entre al grupo del contenedor (así lo cuenta el pago).
      UPDATE grupos_trabajo SET miembros = miembros || to_jsonb(emp.num)
       WHERE id = ses.grupo_trabajo_id AND NOT (miembros ? emp.num);
    END IF;

    IF ultimo.tipo IS NULL AND tipo_ev = 'entrada' THEN
      IF ses.id IS NOT NULL THEN
        SELECT num_contenedor INTO num_cont FROM contenedores WHERE id = ses.contenedor_id;
        INSERT INTO asistencia (fecha, emp_nombre, estado, contenedor, hora_registro, sesion_id, via_qr)
        VALUES (dia, emp.nombre, 'P', num_cont, m.hora, ses.id, false)
        ON CONFLICT (fecha, emp_nombre) DO UPDATE
          SET contenedor = EXCLUDED.contenedor, sesion_id = EXCLUDED.sesion_id,
              hora_registro = COALESCE(asistencia.hora_registro, EXCLUDED.hora_registro);
      ELSE
        INSERT INTO asistencia (fecha, emp_nombre, estado, hora_registro)
        VALUES (dia, emp.nombre, 'P', m.hora)
        ON CONFLICT (fecha, emp_nombre) DO NOTHING;   -- no pisa lo marcado a mano
      END IF;
    END IF;

    UPDATE huellero_marcaciones SET proceso = 'registrada', evento_id = nuevo_id, nota = NULL WHERE id = m.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Al enlazar a alguien, sus marcaciones "sin enlace" se vuelven a intentar.
CREATE OR REPLACE FUNCTION huellero_reintentar_enlace() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.emp_num IS DISTINCT FROM OLD.emp_num OR NEW.ignorar IS DISTINCT FROM OLD.ignorar THEN
    UPDATE huellero_marcaciones SET proceso = 'pendiente'
     WHERE pin = NEW.pin AND proceso IN ('sin_enlace','ignorada');
    PERFORM huellero_procesar();
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_huellero_usuarios_enlace ON huellero_usuarios;
CREATE TRIGGER trg_huellero_usuarios_enlace
  AFTER UPDATE ON huellero_usuarios
  FOR EACH ROW EXECUTE FUNCTION huellero_reintentar_enlace();

-- Cada lote de marcaciones nuevas se procesa en cuanto llega.
CREATE OR REPLACE FUNCTION huellero_tras_insertar() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM huellero_procesar();
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_huellero_marcaciones_procesar ON huellero_marcaciones;
CREATE TRIGGER trg_huellero_marcaciones_procesar
  AFTER INSERT ON huellero_marcaciones
  FOR EACH STATEMENT EXECUTE FUNCTION huellero_tras_insertar();

-- Tiempo real: que las marcaciones y los enlaces se vean al instante.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['huellero_marcaciones','huellero_usuarios','huellero_dispositivos'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE %I', t);
    END IF;
  END LOOP;
END $$;

-- Verificar
SELECT table_name, count(*) AS columnas FROM information_schema.columns
WHERE table_name IN ('huellero_dispositivos','huellero_usuarios','huellero_marcaciones','biometria_autorizaciones')
GROUP BY table_name ORDER BY table_name;
