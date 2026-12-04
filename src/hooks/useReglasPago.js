import { useState, useEffect, useCallback } from "react";
import { supabase } from "../supabase.js";
import { reglasVigentes, REGLAS_BASE } from "../utils/pagoContenedores.js";
import { usuarioActual } from "../utils/asistenciaControl.js";

// Reglas de pago del proceso guardadas en `configuracion` (clave/valor jsonb):
// { historial: [{ desde: "AAAA-MM-DD" (lunes), valorContenedor, horasMin, …, por, en }] }
// Cada semana usa la versión vigente en su lunes.
const CLAVE = "reglas_pago_proceso";

export function useReglasPago() {
  const [historial, setHistorial] = useState([]);
  const [cargado, setCargado] = useState(false);

  useEffect(() => {
    let vivo = true;
    const cargar = () => supabase.from("configuracion").select("valor").eq("clave", CLAVE).maybeSingle()
      .then(({ data }) => {
        if (!vivo) return;
        setHistorial(Array.isArray(data?.valor?.historial) ? data.valor.historial : []);
        setCargado(true);
      });
    cargar();
    const ch = supabase.channel(`reglas-pago-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "configuracion", filter: `clave=eq.${CLAVE}` }, cargar)
      .subscribe();
    return () => { vivo = false; supabase.removeChannel(ch); };
  }, []);

  const reglasPara = useCallback((fecha) => reglasVigentes(historial, fecha), [historial]);

  // Guarda una versión nueva desde el lunes `desde` (reemplaza la que ya tenga esa fecha).
  const guardarReglas = useCallback(async (reglas, desde) => {
    const limpia = {};
    for (const k of Object.keys(REGLAS_BASE)) {
      const v = Number(reglas[k]);
      if (!Number.isFinite(v) || v < 0) return { ok: false, msg: "Revisa los valores: deben ser números positivos" };
      limpia[k] = v;
    }
    if (limpia.horasMin > limpia.horasMax) return { ok: false, msg: "Las horas mínimas no pueden ser más que las máximas" };
    if (!limpia.horasMax) return { ok: false, msg: "Las horas máximas deben ser mayores que 0" };
    const nuevo = [...historial.filter(h => h.desde !== desde), { desde, ...limpia, por: usuarioActual(), en: new Date().toISOString() }]
      .sort((a, b) => a.desde.localeCompare(b.desde));
    const { error } = await supabase.from("configuracion").upsert(
      { clave: CLAVE, valor: { historial: nuevo }, updated_at: new Date().toISOString() }, { onConflict: "clave" });
    if (error) return { ok: false, msg: error.message };
    setHistorial(nuevo);
    return { ok: true };
  }, [historial]);

  return { historial, cargado, reglasPara, guardarReglas };
}
