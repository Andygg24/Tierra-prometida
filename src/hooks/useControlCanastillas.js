import { useState, useEffect, useCallback } from "react";
import { supabase } from "../supabase.js";

// Control de Canastillas (Recepción): préstamo/devolución por CANTIDAD a cada
// proveedor, con saldo inicial. Independiente del módulo de canastillas QR.
//
// Las firmas (dataURL PNG) no se traen en la lista para no inflar la carga;
// se piden bajo demanda con obtenerMovimientoCompleto() al editar/imprimir.

const TABLA = "canastillas_control";
const COLS_LISTA = "id,tipo,fecha,hora,proveedor,persona,placa,cant_buen_estado,cant_danadas,observaciones,registrado_por,created_at";

const rowToMov = (r) => ({
  id:             r.id,
  tipo:           r.tipo,
  fecha:          r.fecha || "",
  hora:           r.hora || "",
  proveedor:      r.proveedor || "",
  persona:        r.persona || "",
  placa:          r.placa || "",
  cantBuenEstado: Number(r.cant_buen_estado || 0),
  cantDanadas:    Number(r.cant_danadas || 0),
  observaciones:  r.observaciones || "",
  firmaRecibe:    r.firma_recibe ?? null,   // null = no cargada (lista); "" = sin firma
  firmaEntrega:   r.firma_entrega ?? null,
  registradoPor:  r.registrado_por || "",
  createdAt:      r.created_at || "",
});

export const totalMov = (m) => (m.cantBuenEstado || 0) + (m.cantDanadas || 0);

// Efecto del movimiento sobre el saldo del proveedor (lo que el proveedor tiene de TP).
export const efectoSaldo = (m) => (m.tipo === "recibo" ? -totalMov(m) : totalMov(m));

// Clave para agrupar proveedores sin que "la esperanza " y "La Esperanza" queden separados.
export const claveProveedor = (s) => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

const ordenar = (lista) => [...lista].sort((a, b) =>
  (b.fecha || "").localeCompare(a.fecha || "") ||
  (b.hora || "").localeCompare(a.hora || "") ||
  (b.id - a.id));

export function useControlCanastillas() {
  const [movimientos, setMovimientos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorCarga, setErrorCarga] = useState("");

  const cargar = useCallback(() => supabase.from(TABLA).select(COLS_LISTA).then(({ data, error }) => {
    if (error) {
      console.error("[canastillas_control]", error.message);
      setErrorCarga(error.message);
    } else {
      setErrorCarga("");
      setMovimientos(ordenar((data || []).map(rowToMov)));
    }
    setLoading(false);
  }), []);

  useEffect(() => {
    supabase.from(TABLA).select(COLS_LISTA).then(({ data, error }) => {
      if (error) { console.error("[canastillas_control]", error.message); setErrorCarga(error.message); }
      else setMovimientos(ordenar((data || []).map(rowToMov)));
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    const ch = supabase.channel(`canastillas-control-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: TABLA }, () => { cargar(); })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [cargar]);

  const obtenerMovimientoCompleto = useCallback(async (id) => {
    const { data, error } = await supabase.from(TABLA).select("*").eq("id", id).single();
    if (error || !data) return null;
    return rowToMov(data);
  }, []);

  const guardarMovimiento = useCallback(async (form, id = null) => {
    const row = {
      tipo:             form.tipo,
      fecha:            form.fecha,
      hora:             form.hora || null,
      proveedor:        String(form.proveedor || "").trim(),
      persona:          String(form.persona || "").trim() || null,
      placa:            String(form.placa || "").trim().toUpperCase() || null,
      cant_buen_estado: Math.max(0, Math.round(Number(form.cantBuenEstado) || 0)),
      cant_danadas:     Math.max(0, Math.round(Number(form.cantDanadas) || 0)),
      observaciones:    String(form.observaciones || "").trim() || null,
      firma_recibe:     form.firmaRecibe || null,
      firma_entrega:    form.firmaEntrega || null,
      updated_at:       new Date().toISOString(),
    };

    if (id) {
      const { error } = await supabase.from(TABLA).update(row).eq("id", id);
      if (error) return { ok: false, error: error.message };
      setMovimientos(prev => ordenar(prev.map(m => m.id === id ? { ...rowToMov({ ...row, id }), registradoPor: m.registradoPor, createdAt: m.createdAt, firmaRecibe: null, firmaEntrega: null } : m)));
      return { ok: true, id };
    }
    row.id = Date.now();
    row.registrado_por = form.registradoPor || null;
    const { error } = await supabase.from(TABLA).insert(row);
    if (error) return { ok: false, error: error.message };
    setMovimientos(prev => ordenar([{ ...rowToMov(row), firmaRecibe: null, firmaEntrega: null }, ...prev.filter(m => m.id !== row.id)]));
    return { ok: true, id: row.id };
  }, []);

  const eliminarMovimiento = useCallback(async (id) => {
    const { error } = await supabase.from(TABLA).delete().eq("id", id);
    if (error) return false;
    setMovimientos(prev => prev.filter(m => m.id !== id));
    return true;
  }, []);

  return { movimientos, loading, errorCarga, recargar: cargar, guardarMovimiento, eliminarMovimiento, obtenerMovimientoCompleto };
}
