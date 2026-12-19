import { useState, useEffect, useCallback } from "react";
import { supabase } from "../supabase.js";
import { usuarioActual } from "../utils/asistenciaControl.js";

// Huellero ZKTeco: aparato, personas registradas en él (con su enlace a
// Personal), marcaciones recientes y la configuración de conversión a
// Asistencia. Tablas: supabase-huellero-migration.sql
const CLAVE = "huellero";
const faltaMigracion = (e) => /huellero_|relation .* does not exist|schema cache/i.test(e?.message || "");
const MSG_MIGRACION = "Falta correr supabase-huellero-migration.sql en Supabase.";

const rowToUsuario = (r) => ({ pin: r.pin, nombre: r.nombre || "", empNum: r.emp_num || null, ignorar: !!r.ignorar, enlazadoPor: r.enlazado_por || "", enlazadoEn: r.enlazado_en });
const rowToMarca = (r) => ({ id: r.id, pin: r.pin, hora: r.hora, verificacion: r.verificacion, proceso: r.proceso, nota: r.nota || "", eventoId: r.evento_id });

export function useHuellero() {
  const [dispositivos, setDispositivos] = useState([]);
  const [usuarios, setUsuarios]         = useState([]);
  const [marcas, setMarcas]             = useState([]);
  const [conteo, setConteo]             = useState({});   // proceso → cantidad (desde la fecha de inicio)
  const [config, setConfig]             = useState(null); // { desde, por, en } | null
  const [empleados, setEmpleados]       = useState([]);   // todos, activos e inactivos
  const [error, setError]               = useState("");
  const [cargando, setCargando]         = useState(true);

  const cargar = useCallback(async () => {
    const [dis, usu, mar, cfg, emp] = await Promise.all([
      supabase.from("huellero_dispositivos").select("*"),
      supabase.from("huellero_usuarios").select("*"),
      supabase.from("huellero_marcaciones").select("*").order("hora", { ascending: false }).limit(150),
      supabase.from("configuracion").select("valor").eq("clave", CLAVE).maybeSingle(),
      supabase.from("empleados").select("num,nombre,activo").order("nombre"),
    ]);
    const err = dis.error || usu.error || mar.error;
    if (err) { setError(faltaMigracion(err) ? MSG_MIGRACION : err.message); setCargando(false); return; }
    setDispositivos(dis.data || []);
    setUsuarios((usu.data || []).map(rowToUsuario).sort((a, b) => Number(a.pin) - Number(b.pin) || a.pin.localeCompare(b.pin)));
    setMarcas((mar.data || []).map(rowToMarca));
    const c = cfg.data?.valor?.desde ? cfg.data.valor : null;
    setConfig(c);
    setEmpleados(emp.data || []);

    // Resumen de lo que pasó con cada marcación desde la fecha de inicio.
    if (c) {
      const estados = ["registrada", "sin_enlace", "repetida", "semana_cerrada", "inactivo", "pendiente"];
      const res = await Promise.all(estados.map(p =>
        supabase.from("huellero_marcaciones").select("id", { count: "exact", head: true }).eq("proceso", p).gte("hora", c.desde)));
      setConteo(Object.fromEntries(estados.map((p, i) => [p, res[i].count || 0])));
    } else setConteo({});
    setError("");
    setCargando(false);
  }, []);

  useEffect(() => {
    let t = setTimeout(cargar, 0);
    const pronto = () => { clearTimeout(t); t = setTimeout(cargar, 800); }; // agrupa lotes grandes
    const ch = supabase.channel(`huellero-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "huellero_marcaciones" }, pronto)
      .on("postgres_changes", { event: "*", schema: "public", table: "huellero_usuarios" }, pronto)
      .on("postgres_changes", { event: "*", schema: "public", table: "huellero_dispositivos" }, pronto)
      .on("postgres_changes", { event: "*", schema: "public", table: "configuracion", filter: `clave=eq.${CLAVE}` }, pronto)
      .subscribe();
    return () => { clearTimeout(t); supabase.removeChannel(ch); };
  }, [cargar]);

  // Enlazar (o desenlazar con empNum = null) una persona del huellero.
  const enlazar = useCallback(async (pin, empNum) => {
    const { error: e } = await supabase.from("huellero_usuarios").update({
      emp_num: empNum || null, ignorar: false,
      enlazado_por: empNum ? usuarioActual() : null, enlazado_en: empNum ? new Date().toISOString() : null,
    }).eq("pin", pin);
    if (e) return { ok: false, msg: /idx_huellero_usuarios_emp|duplicate/i.test(e.message) ? "Esa persona ya está enlazada con otro código del huellero" : e.message };
    await cargar();
    return { ok: true };
  }, [cargar]);

  const marcarIgnorar = useCallback(async (pin, ignorar) => {
    const { error: e } = await supabase.from("huellero_usuarios").update({ ignorar, emp_num: null }).eq("pin", pin);
    if (e) return { ok: false, msg: e.message };
    await cargar();
    return { ok: true };
  }, [cargar]);

  // Confirma varias sugerencias de una vez: [{ pin, empNum }]
  const enlazarVarios = useCallback(async (lista) => {
    let ok = 0; const fallos = [];
    for (const { pin, empNum } of lista) {
      const { error: e } = await supabase.from("huellero_usuarios").update({
        emp_num: empNum, ignorar: false, enlazado_por: usuarioActual(), enlazado_en: new Date().toISOString(),
      }).eq("pin", pin);
      if (e) fallos.push(`${pin}: ${e.message}`); else ok++;
    }
    await cargar();
    return { ok: fallos.length === 0, n: ok, msg: fallos.join(" · ") };
  }, [cargar]);

  // Activa la conversión a Asistencia desde `desdeISO`. Las marcaciones
  // anteriores quedan solo como histórico (no afectan pagos).
  const activar = useCallback(async (desdeISO) => {
    const { error: e } = await supabase.from("configuracion").upsert({
      clave: CLAVE, valor: { desde: desdeISO, por: usuarioActual(), en: new Date().toISOString() }, updated_at: new Date().toISOString(),
    }, { onConflict: "clave" });
    if (e) return { ok: false, msg: e.message };
    // Si antes se activó con una fecha posterior, lo que quedó como "histórico"
    // desde la nueva fecha se vuelve a procesar (nunca generó movimientos).
    const { error: e3 } = await supabase.from("huellero_marcaciones").update({ proceso: "pendiente" })
      .eq("proceso", "historico").gte("hora", desdeISO);
    if (e3) return { ok: false, msg: e3.message };
    const { data: n, error: e2 } = await supabase.rpc("huellero_procesar");
    await cargar();
    if (e2) return { ok: false, msg: faltaMigracion(e2) ? MSG_MIGRACION : e2.message };
    return { ok: true, n: n || 0 };
  }, [cargar]);

  const desactivar = useCallback(async () => {
    const { error: e } = await supabase.from("configuracion").upsert({
      clave: CLAVE, valor: { desde: null, desactivadoPor: usuarioActual(), en: new Date().toISOString() }, updated_at: new Date().toISOString(),
    }, { onConflict: "clave" });
    if (e) return { ok: false, msg: e.message };
    await cargar();
    return { ok: true };
  }, [cargar]);

  return { dispositivos, usuarios, marcas, conteo, config, empleados, error, cargando, enlazar, marcarIgnorar, enlazarVarios, activar, desactivar, recargar: cargar };
}
