-- Inspección del vehículo entrante en cada recepción — formato
-- TP-DOP-REG-013 "Registro de Inspección de Vehículos Entrantes"
-- (Moldes/5.13.02). Con esto el sistema genera el Excel oficial.
--
--   insp_tipo_carga  'Fruta' | 'Empaque' | 'Insumos' | 'Otro'
--   insp_higiene     'C' (cumple) | 'NC' (no cumple)   — Higiene / Olores
--   insp_piso        'C' | 'NC'                         — Piso / Paredes
--   insp_plagas      'C' | 'NC'                         — Ausencia de plagas
--   insp_concepto    'Aprobado' | 'Rechazado'           — Concepto de ingreso
--   insp_inspector   nombre de quien inspeccionó (Firma Inspector)
--
-- Las recepciones viejas quedan con estas columnas vacías (NULL): en el
-- Excel salen en blanco, no se rellenan con nada.
-- Seguro de correr más de una vez. Ejecutar en Supabase SQL Editor.

ALTER TABLE recepciones
  ADD COLUMN IF NOT EXISTS insp_tipo_carga text,
  ADD COLUMN IF NOT EXISTS insp_higiene    text,
  ADD COLUMN IF NOT EXISTS insp_piso       text,
  ADD COLUMN IF NOT EXISTS insp_plagas     text,
  ADD COLUMN IF NOT EXISTS insp_concepto   text,
  ADD COLUMN IF NOT EXISTS insp_inspector  text;

-- La lista de Recepciones lee de esta vista: se recrea con las columnas
-- nuevas AL FINAL (CREATE OR REPLACE VIEW solo permite agregar al final).
CREATE OR REPLACE VIEW recepciones_lista AS
SELECT
  r.id, r.remision, r.fecha, r.tipo, r.placa, r.conductor, r.cedula_conductor,
  r.origen, r.proveedor, r.lote, r.cajas_lote, r.supervisor, r.hora_inicio,
  r.hora_fin, r.observaciones, r.total,
  COALESCE((
    SELECT jsonb_agg((e.value - 'fotoPesoBruto') ORDER BY e.ordinality)
    FROM jsonb_array_elements(COALESCE(r.estibas, '[]'::jsonb)) WITH ORDINALITY AS e
  ), '[]'::jsonb) AS estibas,
  '[]'::jsonb AS fotos_comparacion_proveedor,
  r.codigo_lote,
  r.insp_tipo_carga, r.insp_higiene, r.insp_piso, r.insp_plagas,
  r.insp_concepto, r.insp_inspector
FROM recepciones r;

GRANT SELECT ON recepciones_lista TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Verificar
SELECT id, fecha, placa, insp_tipo_carga, insp_concepto
FROM recepciones_lista ORDER BY fecha DESC, id DESC LIMIT 5;
