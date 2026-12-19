import { useState, useEffect, useMemo } from "react";
import { supabase } from "../supabase.js";
import {
  liquidarSemana, liquidarDia, liquidarContenedor, lunesDe, horasFmt, fmtCOP, esSinNumero, fechaLocalISO, CAMPOS_REGLAS,
} from "../utils/pagoContenedores.js";
import { buildInformeContenedor, buildInformeSemana, buildComprobantePersona, textoWhatsAppPago } from "../utils/informesAsistencia.js";
import { estadoSemana, bloquearSemana, desbloquearSemana, cargarCorrecciones } from "../utils/asistenciaControl.js";
import CorregirMarcaciones from "./CorregirMarcaciones.jsx";
import CustomSelect from "./CustomSelect.jsx";
import { btnPrimario, btnSecundario } from "./buttonStyles.js";

const card = { background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:12, padding:14, marginBottom:12 };
const aviso = (c) => ({ ...card, background:`${c}1a`, border:`1px solid ${c}66`, fontSize:12 });
const btnAccion = { background:"rgba(0,201,167,0.12)", border:"1px solid rgba(0,201,167,0.35)", borderRadius:8, color:"#00C9A7", padding:"7px 12px", fontSize:12, fontWeight:700, cursor:"pointer" };
const btnWa = { background:"rgba(37,211,102,0.15)", border:"1px solid rgba(37,211,102,0.4)", borderRadius:8, color:"#4ade80", padding:"6px 10px", fontSize:11, fontWeight:700, cursor:"pointer", textDecoration:"none" };
const inp = { background:"rgba(255,255,255,0.08)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:8, padding:"7px 10px", color:"white", fontSize:12, fontFamily:"inherit", outline:"none" };

// Horas a mostrar: con el proceso abierto suma lo que lleva desde su última entrada.
const horasTxt = (ms, enCursoMs) => enCursoMs ? `lleva ${horasFmt(ms + enCursoMs)} (en curso)` : horasFmt(ms);
const diaFmt = (d) => d.toLocaleDateString("es-CO", { weekday:"short", day:"2-digit", month:"short" });
const sumarDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const idNuevo = (i) => Date.now() + i;
const telWhatsApp = (tel) => {
  const d = String(tel || "").replace(/\D/g, "");
  if (d.length === 10) return `57${d}`;
  if (d.length === 12 && d.startsWith("57")) return d;
  return "";
};

// Carga los procesos abiertos entre `desde` y `hasta` (la semana, o un solo
// día), sus marcaciones, ajustes, correcciones, el estado de cierre de la
// semana y los datos de cada persona.
async function cargarSemana(lunes, desde = lunes, hasta = sumarDias(lunes, 7)) {
  const [{ data: ses, error }, est] = await Promise.all([
    supabase.from("asistencia_sesiones").select("*")
      .gte("abierta_en", desde.toISOString()).lt("abierta_en", hasta.toISOString()).order("abierta_en"),
    estadoSemana(lunes),
  ]);
  if (error) return { ok:false, msg: error.message };
  const semana = est.ok ? est.semana : null;
  const sinTablaControl = !est.ok && est.sinTabla;
  const sesiones = (ses || []).map(r => ({
    id: r.id, contenedorId: r.contenedor_id, turno: r.turno,
    valorBase: Number(r.valor_base || 0), abiertaEn: r.abierta_en, cerradaEn: r.cerrada_en, cerradaPor: r.cerrada_por || "",
    activa: !!r.activa, asignados: Array.isArray(r.asignados) ? r.asignados : [],
    fotos: Array.isArray(r.fotos) ? r.fotos : [],
  }));
  const base = { ok:true, sesiones, semana, sinTablaControl, eventos:[], ajustes:[], correcciones:[], personas:{}, administrativos:[] };
  if (!sesiones.length) return base;
  const ids = sesiones.map(s => s.id);
  // El personal administrativo no se liquida por contenedor: se quitan sus
  // marcaciones antes de calcular (si no, su jornada contaría como la del grupo).
  const { data: adm, error: eAdm } = await supabase.from("empleados").select("num").eq("administrativo", true);
  const administrativos = eAdm ? [] : (adm || []).map(a => a.num);
  const esAdm = new Set(administrativos);
  sesiones.forEach(s => { s.asignados = s.asignados.filter(n => !esAdm.has(n)); });
  const [{ data: evsTodos, error: e1 }, { data: ajs, error: e2 }, corr] = await Promise.all([
    supabase.from("asistencia_eventos").select("*").in("sesion_id", ids),
    supabase.from("contenedor_ajustes").select("*").in("contenedor_id", [...new Set(sesiones.map(s => s.contenedorId))]),
    cargarCorrecciones(ids),
  ]);
  if (e1 || e2) return { ok:false, msg: (e1 || e2).message };
  const evs = (evsTodos || []).filter(e => !esAdm.has(e.emp_num));
  const admConMarcas = [...new Set((evsTodos || []).filter(e => esAdm.has(e.emp_num)).map(e => e.emp_num))];
  // Datos de todos (también temporales que quedaron inactivos al cerrar el proceso).
  const nums = [...new Set([...(evs || []).map(e => e.emp_num), ...sesiones.flatMap(s => s.asignados), ...admConMarcas])];
  const aEvento = r => ({ id: r.id, sesionId: r.sesion_id, empNum: r.emp_num, tipo: r.tipo, hora: r.hora, via: r.via || "qr" });
  const { data: emps } = nums.length ? await supabase.from("empleados").select("num,nombre,area,tel,banco,cuenta").in("num", nums) : { data: [] };
  return {
    ...base,
    administrativos: admConMarcas, faltaColumnaAdm: !!eAdm,
    personas: Object.fromEntries((emps || []).map(e => [e.num, { nombre: e.nombre, area: e.area || "", tel: e.tel || "", banco: e.banco || "", cuenta: e.cuenta || "" }])),
    eventos: (evs || []).map(aEvento),
    eventosAdm: (evsTodos || []).filter(e => esAdm.has(e.emp_num)).map(aEvento),
    ajustes: (ajs || []).map(r => ({ contenedorId: r.contenedor_id, empNum: r.emp_num || null, concepto: r.concepto || "", monto: Number(r.monto || 0), createdAt: r.created_at })),
    correcciones: corr.correcciones,
  };
}

// ── Panel de reglas de pago (editables, con fecha desde la que aplican) ──
function ReglasPago({ lunes, reglasPago, showToast }) {
  const vigentes = reglasPago.reglasPara(lunes);
  const [form, setForm] = useState(null); // null = solo ver
  const [desde, setDesde] = useState(fechaLocalISO(lunesDe()));
  const [guardando, setGuardando] = useState(false);

  const guardar = async () => {
    const desdeLunes = fechaLocalISO(lunesDe(new Date(desde + "T12:00:00")));
    if (desdeLunes < fechaLocalISO(lunesDe()) && !window.confirm(`Las reglas aplicarían desde el ${desdeLunes}, una semana que ya pasó: el cálculo de esas semanas cambia. Si alguna ya se guardó en Nómina, va a aparecer con diferencias. ¿Continuar?`)) return;
    setGuardando(true);
    const r = await reglasPago.guardarReglas(form, desdeLunes);
    setGuardando(false);
    if (!r.ok) { showToast(r.msg, false); return; }
    showToast(`Reglas guardadas desde el ${desdeLunes}`);
    setForm(null);
  };

  return (
    <details style={{ ...card, padding:"10px 14px" }}>
      <summary style={{ fontSize:13, fontWeight:800, color:"#c4b5fd", cursor:"pointer" }}>⚙️ Reglas de pago de esta semana</summary>
      <div style={{ marginTop:10 }}>
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(190px,1fr))", gap:8 }}>
          {CAMPOS_REGLAS.map(([k, label, unidad]) => (
            <div key={k} style={{ background:"rgba(255,255,255,0.04)", borderRadius:8, padding:"7px 9px" }}>
              <div style={{ fontSize:10, color:"rgba(255,255,255,0.5)", fontWeight:700 }}>{label}</div>
              {form ? (
                <input type="number" min="0" value={form[k]} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} style={{ ...inp, width:"100%", marginTop:3, boxSizing:"border-box" }} />
              ) : (
                <div style={{ fontSize:14, fontWeight:800, color:"white" }}>{unidad === "$" ? fmtCOP(vigentes[k]) : `${vigentes[k]} ${unidad}`}</div>
              )}
            </div>
          ))}
        </div>
        {!form ? (
          <button onClick={() => setForm({ ...vigentes })} style={{ ...btnSecundario, marginTop:10 }}>✏️ Cambiar reglas</button>
        ) : (
          <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap", marginTop:10 }}>
            <span style={{ fontSize:12, color:"rgba(255,255,255,0.7)" }}>Aplican desde la semana del</span>
            <input type="date" value={desde} onChange={e => setDesde(e.target.value)} style={{ ...inp, colorScheme:"dark" }} />
            <button onClick={guardar} disabled={guardando} style={btnPrimario(false, guardando)}>{guardando ? "Guardando…" : "Guardar"}</button>
            <button onClick={() => setForm(null)} style={btnSecundario}>Cancelar</button>
          </div>
        )}
        <div style={{ fontSize:10, color:"rgba(255,255,255,0.45)", marginTop:8, lineHeight:1.5 }}>
          Cada semana se calcula con las reglas vigentes en su lunes, así un cambio no altera semanas ya pagadas.
          El valor del contenedor es el que sale por defecto al abrir un proceso (cada proceso guarda el suyo).
        </div>
        {reglasPago.historial.length > 0 && (
          <div style={{ marginTop:8 }}>
            {[...reglasPago.historial].reverse().map(h => (
              <div key={h.desde} style={{ fontSize:10, color:"rgba(255,255,255,0.5)" }}>
                • Desde {h.desde}: contenedor {fmtCOP(h.valorContenedor)}, {h.horasMin}–{h.horasMax} h, extra {fmtCOP(h.valorHoraExtra)}, tolerancia {h.toleranciaMin} min{h.por ? ` — ${h.por}` : ""}
              </div>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}

export default function LiquidacionSemanal({ procesos, empleados, agregarLiquidacion, verPrevia, showToast, reglasPago }) {
  const [modoVista, setModoVista] = useState("semana"); // semana | dia
  const [dia, setDia] = useState(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; });
  const porDia = modoVista === "dia";
  const [lunesSemana, setLunes] = useState(() => lunesDe());
  const lunes = porDia ? lunesDe(dia) : lunesSemana;
  const [version, setVersion] = useState(0); // ↻ vuelve a cargar
  const [resultado, setResultado] = useState(null); // { clave, ok, msg?, ...datos }
  const [metodoPago, setMetodoPago] = useState("Nequi");
  const [generando, setGenerando] = useState(false);
  const [abierto, setAbierto] = useState(null); // persona con el detalle desplegado
  const [corrigiendo, setCorrigiendo] = useState(null); // sesión en corrección
  const [motivoDesbloqueo, setMotivoDesbloqueo] = useState(null); // null = sin pedir

  const clave = `${modoVista}-${porDia ? dia.getTime() : lunes.getTime()}-${version}`;
  useEffect(() => {
    let vivo = true;
    const desde = porDia ? dia : lunes, hasta = porDia ? sumarDias(dia, 1) : sumarDias(lunes, 7);
    cargarSemana(lunes, desde, hasta).then(r => { if (vivo) setResultado({ ...r, clave }); });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);
  const cargando = resultado?.clave !== clave;
  const error = !cargando && !resultado.ok ? `No se pudo cargar la semana: ${resultado.msg}` : "";
  // El número de contenedor se pone aquí, para no recargar la semana cada vez que cambia la lista de contenedores.
  const datos = useMemo(() => (!cargando && resultado.ok) ? {
    ...resultado,
    sesiones: resultado.sesiones.map(s => ({ ...s, numContenedor: procesos.find(p => p.id === s.contenedorId)?.numContenedor || `#${s.contenedorId}` })),
  } : null, [cargando, resultado, procesos]);
  const cargar = () => setVersion(v => v + 1);

  const reglas = reglasPago.reglasPara(lunes);
  const nombreDe = (num) => datos?.personas?.[num]?.nombre || empleados.find(e => e.num === num)?.nombre || num;
  const personaDe = (num) => {
    const p = datos?.personas?.[num], e = empleados.find(x => x.num === num);
    return { nombre: nombreDe(num), tel: p?.tel || e?.tel || "", banco: p?.banco || e?.banco || "", cuenta: p?.cuenta || e?.cuenta || "", area: p?.area || e?.area || "" };
  };
  const filas = datos ? (porDia ? liquidarDia : liquidarSemana)({ ...datos, reglas }).sort((a, b) => nombreDe(a.num).localeCompare(nombreDe(b.num))) : [];
  const pagables = filas.filter(f => f.procesos.length > 0);
  const total = pagables.reduce((s, f) => s + f.total, 0);
  const abiertos = datos?.sesiones.filter(s => s.activa) || [];
  const sinNumero = datos?.sesiones.filter(s => esSinNumero(s.numContenedor)) || [];
  const semana = datos?.semana || null;
  const bloqueada = !!semana?.bloqueada;
  const cambioDesdeCierre = bloqueada && semana.total !== null && Math.round(semana.total) !== Math.round(total);
  const domingo = sumarDias(lunes, 6);
  const lunesISO = fechaLocalISO(lunes);
  const esEstaSemana = lunesDe().getTime() === lunes.getTime();
  const diaISO = fechaLocalISO(dia);
  const esHoy = diaISO === fechaLocalISO(new Date());
  const extra = porDia ? { dia } : {};

  const informe = () => buildInformeSemana({ lunes, ...extra, filas, sesiones: datos.sesiones, eventos: datos.eventos, ajustes: datos.ajustes, correcciones: datos.correcciones, reglas, semana, nombreDe, eventosAdm: datos.eventosAdm || [] });
  const informeContenedor = async (s) => verPrevia(
    await buildInformeContenedor({ sesion: s, numContenedor: s.numContenedor, eventos: [...datos.eventos, ...(datos.eventosAdm || [])], ajustes: datos.ajustes, correcciones: datos.correcciones, reglas, nombreDe, administrativos: datos.administrativos || [] }),
    `Informe_contenedor_${String(s.numContenedor).replace(/[^\w-]+/g, "_")}.html`,
  );
  const contenedores = datos ? datos.sesiones.map(s => ({ s, liq: liquidarContenedor({ sesion: s, eventos: datos.eventos, ajustes: datos.ajustes, reglas }) })) : [];
  const nombreArchivo = (ext) => porDia ? `Liquidacion_dia_${diaISO}.${ext}` : `Liquidacion_semana_${lunesISO}.${ext}`;

  const verComprobante = async (f) => verPrevia(
    await buildComprobantePersona({ lunes, ...extra, fila: f, persona: personaDe(f.num), reglas }),
    `Comprobante_${nombreDe(f.num).replace(/\s+/g, "_")}_${porDia ? diaISO : lunesISO}.html`,
  );
  const enlaceWhatsApp = (f) => {
    const tel = telWhatsApp(personaDe(f.num).tel);
    return tel ? `https://wa.me/${tel}?text=${encodeURIComponent(textoWhatsAppPago({ lunes, ...extra, fila: f, persona: personaDe(f.num), reglas }))}` : "";
  };

  const descargarExcel = async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.json_to_sheet(filas.map(f => ({
      Nombre: nombreDe(f.num), Documento: f.num,
      Contenedores: f.contenedores,
      "Contenedores por horas": f.parciales,
      "Detalle": f.procesos.map(p => `${p.numContenedor} (${horasTxt(p.ms, p.enCursoMs)}, $${Math.round(p.pago)}${p.parcial ? ", por horas" : ""})`).join(", "),
      "Horas trabajadas": Number((f.ms / 3600000).toFixed(2)),
      "Margen horas": `${f.horasMin}-${f.horasMax}`,
      "Horas extra": f.horasExtra,
      Base: f.base, "Valor horas extra": f.valorExtra, Ajustes: f.totalAjustes, Total: f.total,
      Observaciones: f.obs.join(" | "),
    })));
    ws["!cols"] = [{ wch:28 }, { wch:13 }, { wch:12 }, { wch:12 }, { wch:40 }, { wch:15 }, { wch:12 }, { wch:11 }, { wch:11 }, { wch:15 }, { wch:10 }, { wch:12 }, { wch:80 }];
    const ws2 = XLSX.utils.json_to_sheet(contenedores.map(({ s, liq }) => ({
      Contenedor: s.numContenedor,
      Inicio: new Date(s.abiertaEn).toLocaleString("es-CO"),
      Fin: s.cerradaEn ? new Date(s.cerradaEn).toLocaleString("es-CO") : "Abierto",
      Turno: s.turno || "",
      "Duración (h)": Number((liq.duracionMs / 3600000).toFixed(2)),
      Personas: liq.personas.length, "Contenedor completo": liq.completos, "Por horas": liq.parciales,
      "Valor por persona": s.valorBase, Total: liq.total,
      Correcciones: datos.correcciones.filter(c => c.sesionId === s.id).length,
    })));
    ws2["!cols"] = [{ wch:22 }, { wch:20 }, { wch:20 }, { wch:8 }, { wch:12 }, { wch:9 }, { wch:18 }, { wch:10 }, { wch:16 }, { wch:12 }, { wch:12 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Liquidación por persona");
    XLSX.utils.book_append_sheet(wb, ws2, "Por contenedor");
    XLSX.writeFile(wb, nombreArchivo("xlsx"));
  };

  // Guarda en Nómina y cierra la semana. Si la semana ya se había guardado
  // (y luego se desbloqueó para corregir), solo guarda las DIFERENCIAS por
  // persona, para que lo pagado más lo nuevo siempre dé el total correcto.
  // Lo ya guardado en Nómina para este periodo. La semana cuenta también lo
  // pagado día por día (origen "dia:AAAA-MM-DD") para no pagar dos veces; los
  // pagos semanales de antes no tienen origen y van con fecha del domingo.
  const pagadoAntes = async () => {
    const fechaDomingo = fechaLocalISO(domingo);
    const q = supabase.from("liquidaciones").select("emp_num,neto,fecha,origen").eq("tipo", "contenedor");
    const { data, error: err } = porDia ? await q.eq("origen", `dia:${diaISO}`) : await q.gte("fecha", lunesISO).lte("fecha", fechaDomingo);
    if (err) return { ok: false, msg: /origen/.test(err.message) ? "Falta correr supabase-liquidaciones-origen-migration.sql en Supabase." : err.message };
    const previo = {};
    (data || []).filter(p => porDia || p.origen === `semana:${lunesISO}` || String(p.origen || "").startsWith("dia:") || (!p.origen && p.fecha === fechaDomingo))
      .forEach(p => { previo[p.emp_num] = (previo[p.emp_num] || 0) + Number(p.neto || 0); });
    return { ok: true, previo };
  };

  const guardarYCerrar = async () => {
    if (abiertos.length) { showToast(`Primero cierra el proceso ${abiertos.map(s => s.numContenedor).join(", ")}`, false); return; }
    if (datos.sinTablaControl) { showToast("Falta correr supabase-asistencia-correcciones-semanas-migration.sql en Supabase", false); return; }
    const fechaDomingo = fechaLocalISO(domingo);
    const prev = await pagadoAntes();
    if (!prev.ok) { showToast(prev.msg, false); return; }
    const { previo } = prev;
    const porNum = new Map(pagables.map(f => [f.num, f]));
    const cambios = [...new Set([...porNum.keys(), ...Object.keys(previo)])]
      .map(num => ({ num, fila: porNum.get(num) || null, previo: previo[num] || 0, dif: Math.round((porNum.get(num)?.total || 0) - (previo[num] || 0)) }))
      .filter(c => c.dif !== 0);
    const nuevas = cambios.filter(c => !c.previo).length, ajustes = cambios.length - nuevas;
    const conObs = pagables.filter(f => f.obs.length).length;
    if (porDia) {
      if (!cambios.length) { showToast(`El ${diaFmt(dia)} ya está guardado en Nómina (${fmtCOP(total)})`); return; }
      if (!window.confirm(`¿Guardar el pago del ${diaFmt(dia)} en Nómina?\n\n${nuevas ? `• ${nuevas} pago(s) nuevo(s)\n` : ""}${ajustes ? `• ${ajustes} ajuste(s) por diferencia con lo ya guardado\n` : ""}Total del día: ${fmtCOP(total)}`
        + (conObs ? `\n\n⚠️ ${conObs} persona(s) tienen observaciones. Revísalas antes si hace falta.` : "")
        + `\n\nLas horas extra no van aquí: se pagan al guardar la semana, que descuenta lo ya pagado por día.`)) return;
    } else if (!window.confirm(
      (cambios.length
        ? `¿Guardar en Nómina y cerrar la semana?\n\n${nuevas ? `• ${nuevas} liquidación(es) nueva(s)\n` : ""}${ajustes ? `• ${ajustes} ajuste(s) por diferencia con lo ya guardado\n` : ""}Total de la semana: ${fmtCOP(total)}`
        : `En Nómina ya está todo guardado (${fmtCOP(total)}). ¿Cerrar la semana?`)
      + (conObs ? `\n\n⚠️ ${conObs} persona(s) tienen observaciones. Revísalas antes si hace falta.` : "")
      + `\n\nCon la semana cerrada no se pueden corregir sus marcaciones (se puede desbloquear dejando el motivo).`)) return;
    setGenerando(true);
    let i = 0, fallos = 0;
    for (const c of cambios) {
      const p = personaDe(c.num);
      const html = c.fila ? await buildComprobantePersona({ lunes, ...extra, fila: c.fila, persona: p, reglas }) : "";
      const ok = await agregarLiquidacion({
        id: idNuevo(i++), empNum: c.num, nombre: p.nombre, area: p.area,
        periodo: lunesISO.slice(0, 7), salBase: 0, devengado: c.dif, totalDeduc: 0, neto: c.dif,
        ausencias: 0, fecha: porDia ? diaISO : fechaDomingo, tipo: "contenedor", contenedores: c.fila?.procesos.length || 0, metodoPago, html,
        origen: porDia ? `dia:${diaISO}` : `semana:${lunesISO}`,
      });
      if (!ok) fallos++;
    }
    if (fallos) { setGenerando(false); showToast(`${cambios.length - fallos} guardadas, ${fallos} fallaron — ${porDia ? "vuelve a intentar (solo se guardan las que faltan)" : "la semana NO se cerró, vuelve a intentar"}`, false); cargar(); return; }
    if (porDia) { setGenerando(false); showToast(`${cambios.length} pago(s) del ${diaFmt(dia)} guardados en Nómina ✓`); cargar(); return; }
    const r = await bloquearSemana(lunesISO, total);
    setGenerando(false);
    if (!r.ok) { showToast(`Se guardó en Nómina pero no se pudo cerrar la semana: ${r.msg}`, false); return; }
    showToast(cambios.length ? `${cambios.length} registro(s) guardados en Nómina · semana cerrada 🔒` : "Semana cerrada 🔒");
    cargar();
  };

  const desbloquear = async () => {
    const r = await desbloquearSemana(lunesISO, motivoDesbloqueo);
    if (!r.ok) { showToast(r.msg, false); return; }
    setMotivoDesbloqueo(null);
    showToast("Semana desbloqueada 🔓 — al terminar, vuelve a guardarla");
    cargar();
  };

  return (
    <div>
      {corrigiendo && datos && (
        <CorregirMarcaciones
          sesion={corrigiendo} numContenedor={corrigiendo.numContenedor} eventos={datos.eventos}
          empleados={empleados} nombreDe={nombreDe} showToast={showToast}
          onCambio={cargar} onClose={() => setCorrigiendo(null)}
        />
      )}

      <div style={card}>
        <div style={{ display:"flex", alignItems:"center", gap:8, flexWrap:"wrap", marginBottom:4 }}>
          <div style={{ fontSize:14, fontWeight:800, color:"white", flex:1 }}>💰 Liquidación {porDia ? "por día" : "semanal"}</div>
          {[["semana", "Semana"], ["dia", "Día"]].map(([id, txt]) => (
            <button key={id} onClick={() => { setModoVista(id); setAbierto(null); }} style={{
              ...btnSecundario, padding:"6px 14px",
              ...(modoVista === id ? { background:"rgba(132,94,247,0.25)", border:"1px solid rgba(132,94,247,0.7)", color:"white", fontWeight:800 } : {}),
            }}>{txt}</button>
          ))}
        </div>
        <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", lineHeight:1.5, marginBottom:12 }}>
          Cada contenedor se paga al valor del proceso y tiene un margen de {reglas.horasMin}–{reglas.horasMax} h.
          Se suman las horas de la semana y cada hora completa por encima de {reglas.horasMax} h × contenedores se paga a {fmtCOP(reglas.valorHoraExtra)}.
          Quien se fue antes o llegó tarde cobra ese contenedor por horas (valor ÷ {reglas.horasMax}).
          {porDia && <span style={{ color:"#c4b5fd" }}> Por día se paga cada contenedor del día; las horas extra se pagan al guardar la semana, que descuenta lo ya pagado por día.</span>}
        </div>
        {porDia ? (
          <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
            <button onClick={() => setDia(sumarDias(dia, -1))} style={btnSecundario}>◀</button>
            <div style={{ fontSize:13, fontWeight:800, color:"#c4b5fd", minWidth:180, textAlign:"center" }}>
              {bloqueada ? "🔒 " : ""}{dia.toLocaleDateString("es-CO", { weekday:"long", day:"2-digit", month:"long" })}{esHoy && <span style={{ color:"rgba(255,255,255,0.45)", fontWeight:600 }}> · hoy</span>}
            </div>
            <button onClick={() => setDia(sumarDias(dia, 1))} disabled={esHoy} style={{ ...btnSecundario, opacity: esHoy ? 0.4 : 1 }}>▶</button>
            <input type="date" value={diaISO} onChange={e => { if (e.target.value) { const [y, m, d] = e.target.value.split("-").map(Number); setDia(new Date(y, m - 1, d)); } }}
              style={{ ...inp, colorScheme:"dark" }} title="Elegir el día" />
            <span style={{ flex:1 }} />
            <button onClick={cargar} style={btnSecundario}>↻</button>
          </div>
        ) : (
        <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
          <button onClick={() => setLunes(sumarDias(lunes, -7))} style={btnSecundario}>◀</button>
          <div style={{ fontSize:13, fontWeight:800, color:"#c4b5fd", minWidth:180, textAlign:"center" }}>
            {bloqueada ? "🔒 " : ""}{diaFmt(lunes)} – {diaFmt(domingo)}{esEstaSemana && <span style={{ color:"rgba(255,255,255,0.45)", fontWeight:600 }}> · esta semana</span>}
          </div>
          <button onClick={() => setLunes(sumarDias(lunes, 7))} disabled={esEstaSemana} style={{ ...btnSecundario, opacity: esEstaSemana ? 0.4 : 1 }}>▶</button>
          <input type="date" value={lunesISO} onChange={e => e.target.value && setLunes(lunesDe(new Date(e.target.value + "T12:00:00")))}
            style={{ ...inp, colorScheme:"dark" }} title="Elegir cualquier día de la semana" />
          <span style={{ flex:1 }} />
          <button onClick={cargar} style={btnSecundario}>↻</button>
        </div>
        )}
      </div>

      <ReglasPago lunes={lunes} reglasPago={reglasPago} showToast={showToast} />

      {error && <div style={{ ...card, color:"#FF6B6B", fontSize:12 }}>{error}</div>}
      {cargando && <div style={{ ...card, color:"rgba(255,255,255,0.5)", fontSize:12, textAlign:"center" }}>Cargando…</div>}

      {datos && !cargando && (
        <>
          {datos.sinTablaControl && (
            <div style={{ ...aviso("#ef4444"), color:"#fca5a5" }}>
              ⚠️ Para corregir marcaciones y cerrar semanas falta correr <strong>supabase-asistencia-correcciones-semanas-migration.sql</strong> en el SQL Editor de Supabase.
            </div>
          )}

          {bloqueada && (
            <div style={{ ...aviso("#3b82f6"), color:"#bfdbfe" }}>
              <div style={{ fontWeight:800, marginBottom:4 }}>🔒 Semana cerrada por {semana.bloqueadaPor || "—"} el {new Date(semana.bloqueadaEn).toLocaleString("es-CO")} · total guardado {fmtCOP(semana.total)}</div>
              {cambioDesdeCierre && (
                <div style={{ color:"#fbbf24", fontWeight:700, marginBottom:6 }}>
                  ⚠️ Los valores cambiaron desde el cierre (ahora da {fmtCOP(total)}; diferencia {fmtCOP(total - semana.total)}). Pasa si se abrió un proceso nuevo en esta semana o cambiaron las reglas. Desbloquea, revisa y vuelve a guardar: solo se guardan las diferencias.
                </div>
              )}
              {motivoDesbloqueo === null ? (
                <button onClick={() => setMotivoDesbloqueo("")} style={btnSecundario}>🔓 Desbloquear para corregir</button>
              ) : (
                <div style={{ display:"flex", gap:8, flexWrap:"wrap", alignItems:"center" }}>
                  <input value={motivoDesbloqueo} onChange={e => setMotivoDesbloqueo(e.target.value)} placeholder="Motivo (obligatorio), ej. corregir salida de Miguel" style={{ ...inp, flex:"1 1 240px" }} />
                  <button onClick={desbloquear} style={btnPrimario(false, false)}>Desbloquear</button>
                  <button onClick={() => setMotivoDesbloqueo(null)} style={btnSecundario}>Cancelar</button>
                </div>
              )}
            </div>
          )}

          {datos.administrativos?.length > 0 && (
            <div style={{ ...card, fontSize:11.5, color:"rgba(255,255,255,0.6)", padding:"9px 14px" }}>
              👔 No se liquidan ({datos.administrativos.length} administrativo{datos.administrativos.length > 1 ? "s" : ""} con marcaciones {porDia ? "este día" : "esta semana"}): {datos.administrativos.map(nombreDe).join(", ")}.
            </div>
          )}
          {datos.faltaColumnaAdm && (
            <div style={{ ...aviso("#ef4444"), color:"#fca5a5" }}>
              ⚠️ Para separar a los administrativos falta correr <strong>supabase-empleados-administrativo-migration.sql</strong> en Supabase. Mientras tanto se liquida a todos.
            </div>
          )}

          {abiertos.length > 0 && (
            <div style={{ ...aviso("#f59e0b"), color:"#fbbf24" }}>
              ⏱ El proceso {abiertos.map(s => s.numContenedor).join(", ")} sigue abierto: sus horas todavía pueden cambiar. Ciérralo antes de liquidar.
            </div>
          )}

          {sinNumero.length > 0 && (
            <div style={{ ...aviso("#f59e0b"), color:"#fbbf24" }}>
              ⚠️ {sinNumero.length} proceso(s) sin número de contenedor ({sinNumero.map(s => s.numContenedor).join(", ")}). Se pagan igual; ponles el número desde el proceso o desde el módulo Contenedores.
            </div>
          )}

          <div style={{ display:"flex", gap:8, marginBottom:12, flexWrap:"wrap" }}>
            {[
              ["Contenedores", datos.sesiones.length],
              ["Personas", pagables.length],
              ...(pagables.some(f => f.enCursoMs > 0) ? [["Van ganando (hasta ahora)", fmtCOP(pagables.reduce((s, f) => s + f.vaGanando, 0))]] : []),
              ...(porDia ? [] : [["Horas extra", fmtCOP(pagables.reduce((s, f) => s + f.valorExtra, 0))]]),
              ["Con observaciones", filas.filter(f => f.obs.length).length],
              [pagables.some(f => f.enCursoMs > 0) ? "Total estimado al terminar" : "Total a pagar", fmtCOP(total)],
            ].map(([l, v]) => (
              <div key={l} style={{ flex:"1 1 110px", background:"rgba(132,94,247,0.1)", border:"1px solid rgba(132,94,247,0.25)", borderRadius:10, padding:"9px 10px", textAlign:"center" }}>
                <div style={{ fontSize:9, color:"rgba(255,255,255,0.5)", textTransform:"uppercase", letterSpacing:0.5, fontWeight:700 }}>{l}</div>
                <div style={{ fontSize:15, fontWeight:800, color:"white", marginTop:2 }}>{v}</div>
              </div>
            ))}
          </div>

          <div style={card}>
            <div style={{ fontSize:13, fontWeight:800, color:"white", marginBottom:4 }}>📊 Informes para gerencia</div>
            <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", marginBottom:10 }}>
              El informe grupal reúne todos los contenedores y todas las personas {porDia ? "del día" : "de la semana"}. Cada contenedor tiene además su informe individual con su liquidación.
            </div>
            <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:12 }}>
              <button onClick={async () => verPrevia(await informe(), nombreArchivo("html"))} style={{ ...btnPrimario(false, false), flex:"1 1 200px" }}>👥 Informe grupal {porDia ? "del día" : "de la semana"}</button>
              <button onClick={descargarExcel} style={btnAccion}>📊 Excel</button>
            </div>
            <div style={{ fontSize:11, fontWeight:700, color:"rgba(255,255,255,0.5)", textTransform:"uppercase", letterSpacing:0.5, marginBottom:6 }}>📦 Informe por contenedor</div>
            {contenedores.length === 0 ? (
              <div style={{ fontSize:12, color:"rgba(255,255,255,0.45)", textAlign:"center", padding:10 }}>No hubo contenedores {porDia ? "este día" : "esta semana"}.</div>
            ) : (
              <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
                {contenedores.map(({ s, liq }) => {
                  const nCorr = datos.correcciones.filter(c => c.sesionId === s.id).length;
                  const conObs = liq.personas.filter(p => p.obs.length).length;
                  return (
                    <div key={s.id} style={{ display:"flex", alignItems:"center", gap:10, flexWrap:"wrap", background:"rgba(255,255,255,0.04)", borderRadius:9, padding:"9px 11px", border: s.activa || esSinNumero(s.numContenedor) || conObs ? "1px solid rgba(245,158,11,0.35)" : "1px solid transparent" }}>
                      <div style={{ flex:"1 1 200px", minWidth:0 }}>
                        <div style={{ fontSize:13, fontWeight:700, color:"white" }}>
                          📦 {s.numContenedor}
                          {s.activa && <span style={{ color:"#fbbf24", fontSize:11 }}> · ⏱ abierto</span>}
                          {conObs > 0 && <span style={{ color:"#fbbf24", fontSize:11 }}> · ⚠️ {conObs}</span>}
                          {nCorr > 0 && <span style={{ color:"#93c5fd", fontSize:11 }}> · ✏️ {nCorr}</span>}
                        </div>
                        <div style={{ fontSize:11, color:"rgba(255,255,255,0.55)" }}>
                          {new Date(s.abiertaEn).toLocaleString("es-CO", { weekday:"short", day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit" })} · {horasFmt(liq.duracionMs)} · {liq.personas.length} persona(s){liq.parciales > 0 && <span style={{ color:"#fbbf24" }}> · {liq.parciales} por horas</span>}
                        </div>
                      </div>
                      <div style={{ fontSize:14, fontWeight:800, color:"#00C9A7" }}>{fmtCOP(liq.total)}</div>
                      <button onClick={() => informeContenedor(s)} style={btnAccion}>📄 Informe</button>
                      <button onClick={() => bloqueada ? showToast("La semana está cerrada: desbloquéala para corregir", false) : setCorrigiendo(s)}
                        disabled={datos.sinTablaControl} title={bloqueada ? "Semana cerrada" : "Corregir entradas y salidas"}
                        style={{ ...btnSecundario, opacity: bloqueada || datos.sinTablaControl ? 0.5 : 1 }}>{bloqueada ? "🔒" : "✏️"} Corregir</button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div style={card}>
            <div style={{ fontSize:13, fontWeight:800, color:"white", marginBottom:8 }}>👥 Liquidación por persona</div>
            {filas.length === 0 ? (
              <div style={{ fontSize:12, color:"rgba(255,255,255,0.45)", textAlign:"center", padding:14 }}>No hubo procesos {porDia ? "este día" : "esta semana"}. Para que el trabajo del huellero se pague, el proceso (contenedor) se abre en el Biométrico.</div>
            ) : (
              <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
                {filas.map(f => {
                  const wa = f.procesos.length ? enlaceWhatsApp(f) : "";
                  return (
                    <div key={f.num} style={{ background:"rgba(255,255,255,0.04)", borderRadius:9, padding:"9px 11px", border: f.obs.length ? "1px solid rgba(245,158,11,0.35)" : "1px solid transparent" }}>
                      <div onClick={() => setAbierto(abierto === f.num ? null : f.num)} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, cursor:"pointer", flexWrap:"wrap" }}>
                        <div style={{ minWidth:0 }}>
                          <div style={{ fontSize:13, fontWeight:700, color:"white" }}>{nombreDe(f.num)} {f.obs.length > 0 && <span style={{ color:"#fbbf24", fontSize:11 }}>⚠️ {f.obs.length}</span>}</div>
                          <div style={{ fontSize:11, color:"rgba(255,255,255,0.55)" }}>
                            {f.contenedores} contenedor(es){f.parciales > 0 && <span style={{ color:"#fbbf24" }}> + {f.parciales} por horas</span>} · {f.enCursoMs ? <span style={{ color:"#93c5fd" }}>{horasTxt(f.ms, f.enCursoMs)}</span> : horasFmt(f.ms)}{f.contenedores > 0 && <> (margen {f.horasMin}–{f.horasMax} h)</>}
                            {f.horasExtra > 0 && <span style={{ color:"#00C9A7", fontWeight:700 }}> · {f.horasExtra} h extra</span>}
                          </div>
                        </div>
                        <div style={{ textAlign:"right" }}>
                          {f.enCursoMs > 0 ? (
                            <>
                              <div style={{ fontSize:14, fontWeight:800, color:"#93c5fd" }} title="Horas que lleva × valor hora">Va ganando {fmtCOP(f.vaGanando)}</div>
                              <div style={{ fontSize:10.5, color:"rgba(255,255,255,0.55)" }}>al terminar: {f.procesos.some(x => x.parcial && x.enCursoMs) ? "por horas, según lo que trabaje" : fmtCOP(f.total)}</div>
                            </>
                          ) : (
                            <div style={{ fontSize:14, fontWeight:800, color:"#00C9A7" }}>{fmtCOP(f.total)}</div>
                          )}
                          <div style={{ fontSize:10, color:"rgba(255,255,255,0.4)" }}>{abierto === f.num ? "▲ ocultar" : "▼ detalle"}</div>
                        </div>
                      </div>
                      {abierto === f.num && (
                        <div style={{ marginTop:8, paddingTop:8, borderTop:"1px solid rgba(255,255,255,0.08)", fontSize:11, color:"rgba(255,255,255,0.75)", lineHeight:1.6 }}>
                          {f.procesos.map(p => <div key={p.sesionId}>📦 {p.numContenedor} · {new Date(p.abiertaEn).toLocaleDateString("es-CO", { weekday:"short", day:"2-digit" })} · {horasTxt(p.ms, p.enCursoMs)} · {fmtCOP(p.pago)}{p.parcial && <span style={{ color:"#fbbf24", fontWeight:700 }}> · por horas</span>}</div>)}
                          <div style={{ marginTop:4 }}>Contenedores {fmtCOP(f.base)}{f.valorExtra > 0 && <> + extra {f.horasExtra} h × {fmtCOP(reglas.valorHoraExtra)} = {fmtCOP(f.valorExtra)}</>}{f.totalAjustes !== 0 && <> + ajustes {fmtCOP(f.totalAjustes)}</>}</div>
                          {f.ajustes.map((a, i) => <div key={i} style={{ color:"rgba(255,255,255,0.5)" }}>• {a.concepto}: {fmtCOP(a.monto)}</div>)}
                          {f.obs.map((o, i) => <div key={i} style={{ color:"#fbbf24" }}>⚠️ {o}</div>)}
                          {f.enCursoMs > 0 && <div style={{ color:"#93c5fd" }}>⏱ El proceso sigue abierto: el pago es un estimado. Se define al cerrarlo (si sale antes que el grupo, pasa a pago por horas).</div>}
                          {f.procesos.length > 0 && (
                            <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginTop:8 }}>
                              <button onClick={() => verComprobante(f)} style={btnAccion}>🧾 Comprobante</button>
                              {wa
                                ? <a href={wa} target="_blank" rel="noreferrer" style={btnWa}>💬 Enviar por WhatsApp</a>
                                : <span style={{ fontSize:11, color:"rgba(255,255,255,0.4)" }}>Sin celular válido en Personal para WhatsApp</span>}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div style={card}>
            <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", marginBottom:8 }}>
              {bloqueada
                ? "La semana está cerrada. Para cambiar algo, desbloquéala arriba; al volver a guardar solo se agregan las diferencias en Nómina."
                : porDia
                  ? "Guarda el pago del día de cada persona en Nómina. Si después se corrige algo, al volver a guardar el día solo se agrega la diferencia. Al final de la semana, guarda la semana para pagar las horas extra y cerrarla."
                  : "Cuando la semana esté revisada, guarda el pago de cada persona en Nómina (descuenta lo ya pagado por día). La semana queda cerrada para que nadie cambie las marcaciones después."}
            </div>
            <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
              <CustomSelect value={metodoPago} onChange={e => setMetodoPago(e.target.value)} style={{ ...inp, flex:"0 1 150px" }}>
                {["Nequi","Bancolombia","Efectivo"].map(m => <option key={m} style={{ background:"#1a1a2e" }}>{m}</option>)}
              </CustomSelect>
              <button onClick={guardarYCerrar} disabled={generando || bloqueada} style={{ ...btnPrimario(false, generando), flex:"1 1 220px", opacity: bloqueada ? 0.5 : 1 }}>
                {generando ? "Guardando…" : bloqueada ? "🔒 Semana cerrada" : porDia ? "💾 Guardar el día en Nómina" : "💾 Guardar en Nómina y cerrar la semana"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
