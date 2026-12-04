// Control de la Asistencia: cierre (bloqueo) de semanas de pago y correcciones
// de marcaciones con historial. Tablas: supabase-asistencia-correcciones-semanas-migration.sql
import { supabase } from "../supabase.js";
import { lunesDe, fechaLocalISO } from "./pagoContenedores.js";

export const usuarioActual = () => {
  try { return JSON.parse(localStorage.getItem("tp_session"))?.nombre || ""; } catch { return ""; }
};
const faltaMigracion = (error) => /asistencia_(correcciones|semanas)|relation .* does not exist|schema cache/i.test(error?.message || "");
const MSG_MIGRACION = "Falta correr supabase-asistencia-correcciones-semanas-migration.sql en Supabase.";
const msgError = (error) => faltaMigracion(error) ? MSG_MIGRACION : error.message;

// ── Semanas ─────────────────────────────────────────────────────────
const rowToSemana = (r) => r && ({
  lunes: r.lunes, bloqueada: !!r.bloqueada, bloqueadaPor: r.bloqueada_por || "", bloqueadaEn: r.bloqueada_en,
  total: r.total === null || r.total === undefined ? null : Number(r.total),
  historial: Array.isArray(r.historial) ? r.historial : [],
});

// Estado de la semana que contiene `fecha` (null si nunca se ha cerrado).
export async function estadoSemana(fecha) {
  const lunes = fechaLocalISO(lunesDe(fecha));
  const { data, error } = await supabase.from("asistencia_semanas").select("*").eq("lunes", lunes).maybeSingle();
  if (error) return { ok: false, msg: msgError(error), sinTabla: faltaMigracion(error) };
  return { ok: true, semana: rowToSemana(data) };
}

// ¿Se puede tocar algo de la semana de `fecha`? Si la tabla aún no existe, no bloquea.
export async function semanaAbierta(fecha) {
  const r = await estadoSemana(fecha);
  if (!r.ok) return r.sinTabla ? { ok: true } : r;
  if (r.semana?.bloqueada) {
    return { ok: false, bloqueada: true, msg: `La semana está cerrada (la cerró ${r.semana.bloqueadaPor || "alguien"} el ${new Date(r.semana.bloqueadaEn).toLocaleString("es-CO")}). Desbloquéala en Liquidación semanal para corregir.` };
  }
  return { ok: true };
}

async function guardarSemana(lunes, cambios, entrada) {
  const { data: actual, error: e1 } = await supabase.from("asistencia_semanas").select("historial").eq("lunes", lunes).maybeSingle();
  if (e1) return { ok: false, msg: msgError(e1) };
  const historial = [...(Array.isArray(actual?.historial) ? actual.historial : []), entrada];
  const { error } = await supabase.from("asistencia_semanas").upsert({ lunes, ...cambios, historial, updated_at: new Date().toISOString() }, { onConflict: "lunes" });
  return error ? { ok: false, msg: msgError(error) } : { ok: true };
}

export function bloquearSemana(lunesISO, total) {
  const por = usuarioActual(), en = new Date().toISOString();
  return guardarSemana(lunesISO, { bloqueada: true, bloqueada_por: por, bloqueada_en: en, total }, { accion: "cerrar", por, en, total });
}

export function desbloquearSemana(lunesISO, motivo) {
  if (!motivo?.trim()) return Promise.resolve({ ok: false, msg: "Escribe el motivo para desbloquear" });
  return guardarSemana(lunesISO, { bloqueada: false }, { accion: "desbloquear", por: usuarioActual(), en: new Date().toISOString(), motivo: motivo.trim() });
}

// ── Correcciones ────────────────────────────────────────────────────
export const rowToCorreccion = (r) => ({
  id: r.id, sesionId: r.sesion_id, empNum: r.emp_num, accion: r.accion, tipo: r.tipo,
  horaAnterior: r.hora_anterior, horaNueva: r.hora_nueva, motivo: r.motivo, hechoPor: r.hecho_por, createdAt: r.created_at,
});

export async function cargarCorrecciones(sesionIds) {
  if (!sesionIds.length) return { ok: true, correcciones: [] };
  const { data, error } = await supabase.from("asistencia_correcciones").select("*").in("sesion_id", sesionIds).order("created_at");
  if (error) return { ok: faltaMigracion(error), correcciones: [], msg: msgError(error) };
  return { ok: true, correcciones: (data || []).map(rowToCorreccion) };
}

// Corrige una marcación de un proceso y deja el historial.
//   accion "agregar":      { sesion, empNum, tipo, horaNueva }
//   accion "cambiar_hora": { sesion, evento, horaNueva }
//   accion "eliminar":     { sesion, evento }
// `sesion` necesita { id, abiertaEn }. Siempre exige `motivo`.
// Primero se guarda el historial (si falla, no se toca nada) y luego el cambio.
export async function corregirMarcacion({ accion, sesion, evento, empNum, tipo, horaNueva, motivo }) {
  if (!motivo?.trim()) return { ok: false, msg: "Escribe el motivo de la corrección" };
  if (accion !== "eliminar" && (!horaNueva || isNaN(new Date(horaNueva)))) return { ok: false, msg: "Falta la hora" };
  if (horaNueva && new Date(horaNueva) > new Date()) return { ok: false, msg: "La hora no puede ser en el futuro" };
  const abierta = await semanaAbierta(sesion.abiertaEn);
  if (!abierta.ok) return abierta;

  const registro = {
    id: Date.now(), sesion_id: sesion.id, emp_num: evento?.empNum || empNum, accion,
    tipo: evento?.tipo || tipo, hora_anterior: evento?.hora || null,
    hora_nueva: horaNueva ? new Date(horaNueva).toISOString() : null,
    motivo: motivo.trim(), hecho_por: usuarioActual(),
  };
  const { error: errHist } = await supabase.from("asistencia_correcciones").insert(registro);
  if (errHist) return { ok: false, msg: msgError(errHist) };

  let error;
  if (accion === "agregar") {
    ({ error } = await supabase.from("asistencia_eventos").insert({
      id: Date.now() + 1, sesion_id: sesion.id, emp_num: empNum, tipo, hora: registro.hora_nueva, via: "correccion",
    }));
  } else if (accion === "cambiar_hora") {
    ({ error } = await supabase.from("asistencia_eventos").update({ hora: registro.hora_nueva, via: "correccion" }).eq("id", evento.id));
  } else if (accion === "eliminar") {
    ({ error } = await supabase.from("asistencia_eventos").delete().eq("id", evento.id));
  } else {
    error = { message: `Acción desconocida: ${accion}` };
  }
  if (error) {
    await supabase.from("asistencia_correcciones").delete().eq("id", registro.id);
    return { ok: false, msg: error.message };
  }
  return { ok: true, correccion: rowToCorreccion(registro) };
}

export const textoCorreccion = (c, nombreDe) => {
  const h = (iso) => iso ? new Date(iso).toLocaleString("es-CO", { weekday: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
  const que = c.accion === "agregar" ? `agregó ${c.tipo} a las ${h(c.horaNueva)}`
    : c.accion === "cambiar_hora" ? `cambió ${c.tipo} de ${h(c.horaAnterior)} a ${h(c.horaNueva)}`
    : `eliminó ${c.tipo} de las ${h(c.horaAnterior)}`;
  return `${nombreDe(c.empNum)}: ${que} — "${c.motivo}" (${c.hechoPor || "—"}, ${new Date(c.createdAt || Date.now()).toLocaleString("es-CO")})`;
};
