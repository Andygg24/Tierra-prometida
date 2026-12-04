import { useState, useEffect, useMemo } from "react";
import { supabase } from "../supabase.js";
import {
  liquidarSemana, liquidarContenedor, lunesDe, horasFmt, fmtCOP, esSinNumero,
  HORAS_MIN_POR_CONT, HORAS_MAX_POR_CONT, VALOR_HORA_EXTRA,
} from "../utils/pagoContenedores.js";
import { buildInformeContenedor, buildInformeSemana } from "../utils/informesAsistencia.js";
import CustomSelect from "./CustomSelect.jsx";
import { btnPrimario, btnSecundario } from "./buttonStyles.js";

const card = { background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:12, padding:14, marginBottom:12 };
const btnAccion = { background:"rgba(0,201,167,0.12)", border:"1px solid rgba(0,201,167,0.35)", borderRadius:8, color:"#00C9A7", padding:"7px 12px", fontSize:12, fontWeight:700, cursor:"pointer" };
const inp = { background:"rgba(255,255,255,0.08)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:8, padding:"7px 10px", color:"white", fontSize:12, fontFamily:"inherit", outline:"none" };

const fechaLocalISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const diaFmt = (d) => d.toLocaleDateString("es-CO", { weekday:"short", day:"2-digit", month:"short" });
const sumarDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const idNuevo = (i) => Date.now() + i;

// Carga los procesos abiertos en la semana (lunes a domingo), sus marcaciones y ajustes.
async function cargarSemana(lunes) {
  const hasta = sumarDias(lunes, 7);
  const { data: ses, error } = await supabase.from("asistencia_sesiones").select("*")
    .gte("abierta_en", lunes.toISOString()).lt("abierta_en", hasta.toISOString()).order("abierta_en");
  if (error) return { ok:false, msg: error.message };
  const sesiones = (ses || []).map(r => ({
    id: r.id, contenedorId: r.contenedor_id, turno: r.turno,
    valorBase: Number(r.valor_base || 0), abiertaEn: r.abierta_en, cerradaEn: r.cerrada_en,
    activa: !!r.activa, asignados: Array.isArray(r.asignados) ? r.asignados : [],
    fotos: Array.isArray(r.fotos) ? r.fotos : [],
  }));
  if (!sesiones.length) return { ok:true, sesiones, eventos:[], ajustes:[], personas:{} };
  const [{ data: evs, error: e1 }, { data: ajs, error: e2 }] = await Promise.all([
    supabase.from("asistencia_eventos").select("*").in("sesion_id", sesiones.map(s => s.id)),
    supabase.from("contenedor_ajustes").select("*").in("contenedor_id", [...new Set(sesiones.map(s => s.contenedorId))]),
  ]);
  if (e1 || e2) return { ok:false, msg: (e1 || e2).message };
  // Nombres de todos (también temporales que quedaron inactivos al cerrar el proceso).
  const nums = [...new Set([...(evs || []).map(e => e.emp_num), ...sesiones.flatMap(s => s.asignados)])];
  const { data: emps } = nums.length ? await supabase.from("empleados").select("num,nombre,area").in("num", nums) : { data: [] };
  return {
    ok: true, sesiones,
    personas: Object.fromEntries((emps || []).map(e => [e.num, { nombre: e.nombre, area: e.area || "" }])),
    eventos: (evs || []).map(r => ({ sesionId: r.sesion_id, empNum: r.emp_num, tipo: r.tipo, hora: r.hora })),
    ajustes: (ajs || []).map(r => ({ contenedorId: r.contenedor_id, empNum: r.emp_num || null, concepto: r.concepto || "", monto: Number(r.monto || 0), createdAt: r.created_at })),
  };
}

export default function LiquidacionSemanal({ procesos, empleados, agregarLiquidacion, verPrevia, showToast }) {
  const [lunes, setLunes] = useState(() => lunesDe());
  const [version, setVersion] = useState(0); // ↻ vuelve a cargar
  const [resultado, setResultado] = useState(null); // { clave, ok, msg?, ...datos }
  const [metodoPago, setMetodoPago] = useState("Nequi");
  const [generando, setGenerando] = useState(false);
  const [abierto, setAbierto] = useState(null); // persona con el detalle desplegado

  const clave = `${lunes.getTime()}-${version}`;
  useEffect(() => {
    let vivo = true;
    cargarSemana(lunes).then(r => { if (vivo) setResultado({ ...r, clave }); });
    return () => { vivo = false; };
  }, [lunes, clave]);
  const cargando = resultado?.clave !== clave;
  const error = !cargando && !resultado.ok ? `No se pudo cargar la semana: ${resultado.msg}` : "";
  // El número de contenedor se pone aquí, para no recargar la semana cada vez que cambia la lista de contenedores.
  const datos = useMemo(() => (!cargando && resultado.ok) ? {
    ...resultado,
    sesiones: resultado.sesiones.map(s => ({ ...s, numContenedor: procesos.find(p => p.id === s.contenedorId)?.numContenedor || `#${s.contenedorId}` })),
  } : null, [cargando, resultado, procesos]);
  const cargar = () => setVersion(v => v + 1);

  const nombreDe = (num) => datos?.personas?.[num]?.nombre || empleados.find(e => e.num === num)?.nombre || num;
  const filas = datos ? liquidarSemana(datos).sort((a, b) => nombreDe(a.num).localeCompare(nombreDe(b.num))) : [];
  const pagables = filas.filter(f => f.procesos.length > 0);
  const total = pagables.reduce((s, f) => s + f.total, 0);
  const abiertos = datos?.sesiones.filter(s => s.activa) || [];
  const sinNumero = datos?.sesiones.filter(s => esSinNumero(s.numContenedor)) || [];
  const domingo = sumarDias(lunes, 6);
  const esEstaSemana = lunesDe().getTime() === lunes.getTime();

  const informe = () => buildInformeSemana({ lunes, filas, sesiones: datos.sesiones, eventos: datos.eventos, ajustes: datos.ajustes, nombreDe });
  const informeContenedor = async (s) => verPrevia(
    await buildInformeContenedor({ sesion: s, numContenedor: s.numContenedor, eventos: datos.eventos, ajustes: datos.ajustes, nombreDe }),
    `Informe_contenedor_${String(s.numContenedor).replace(/[^\w-]+/g, "_")}.html`,
  );
  const contenedores = datos ? datos.sesiones.map(s => ({ s, liq: liquidarContenedor({ sesion: s, eventos: datos.eventos, ajustes: datos.ajustes }) })) : [];
  const nombreArchivo = (ext) => `Liquidacion_semana_${fechaLocalISO(lunes)}.${ext}`;

  const descargarExcel = async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.json_to_sheet(filas.map(f => ({
      Nombre: nombreDe(f.num), Documento: f.num,
      Contenedores: f.contenedores,
      "Detalle": f.procesos.map(p => `${p.numContenedor} (${horasFmt(p.ms)}, $${Math.round(p.pago)}${p.parcial ? ", por horas" : ""})`).join(", "),
      "Horas trabajadas": Number((f.ms / 3600000).toFixed(2)),
      "Contenedores por horas": f.parciales,
      "Margen horas": `${f.horasMin}-${f.horasMax}`,
      "Horas extra": f.horasExtra,
      Base: f.base, "Valor horas extra": f.valorExtra, Ajustes: f.totalAjustes, Total: f.total,
      Observaciones: f.obs.join(" | "),
    })));
    ws["!cols"] = [{ wch:28 }, { wch:13 }, { wch:12 }, { wch:40 }, { wch:15 }, { wch:12 }, { wch:11 }, { wch:11 }, { wch:15 }, { wch:10 }, { wch:12 }, { wch:80 }];
    const ws2 = XLSX.utils.json_to_sheet(contenedores.map(({ s, liq }) => ({
      Contenedor: s.numContenedor,
      Inicio: new Date(s.abiertaEn).toLocaleString("es-CO"),
      Fin: s.cerradaEn ? new Date(s.cerradaEn).toLocaleString("es-CO") : "Abierto",
      Turno: s.turno || "",
      "Duración (h)": Number((liq.duracionMs / 3600000).toFixed(2)),
      Personas: liq.personas.length, "Contenedor completo": liq.completos, "Por horas": liq.parciales,
      "Valor por persona": s.valorBase, Total: liq.total,
    })));
    ws2["!cols"] = [{ wch:22 }, { wch:20 }, { wch:20 }, { wch:8 }, { wch:12 }, { wch:9 }, { wch:18 }, { wch:10 }, { wch:16 }, { wch:12 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Liquidación por persona");
    XLSX.utils.book_append_sheet(wb, ws2, "Por contenedor");
    XLSX.writeFile(wb, nombreArchivo("xlsx"));
  };

  // Guarda una liquidación por persona en Nómina (tipo "contenedor").
  // `fecha` = domingo de la semana, así se detecta si ya se generó antes.
  const generarLiquidaciones = async () => {
    if (!pagables.length) { showToast("No hay nada para liquidar esta semana", false); return; }
    if (abiertos.length) { showToast(`Primero cierra el proceso ${abiertos.map(s => s.numContenedor).join(", ")}`, false); return; }
    const fechaDomingo = fechaLocalISO(domingo);
    const { data: previas } = await supabase.from("liquidaciones").select("emp_num").eq("tipo", "contenedor").eq("fecha", fechaDomingo);
    const ya = new Set((previas || []).map(p => p.emp_num));
    const nuevas = pagables.filter(f => !ya.has(f.num));
    if (!nuevas.length) { showToast("Esta semana ya se liquidó en Nómina", false); return; }
    const conObs = nuevas.filter(f => f.obs.length).length;
    if (!window.confirm(`¿Guardar ${nuevas.length} liquidación(es) en Nómina por ${fmtCOP(nuevas.reduce((s, f) => s + f.total, 0))}?`
      + (ya.size ? `\n\n${ya.size} persona(s) ya estaban liquidadas esta semana y no se repiten.` : "")
      + (conObs ? `\n\n⚠️ ${conObs} persona(s) tienen observaciones. Revísalas antes si hace falta.` : ""))) return;
    setGenerando(true);
    let i = 0, fallos = 0;
    for (const f of nuevas) {
      const area = datos.personas?.[f.num]?.area || empleados.find(e => e.num === f.num)?.area || "";
      const ok = await agregarLiquidacion({
        id: idNuevo(i++), empNum: f.num, nombre: nombreDe(f.num), area,
        periodo: fechaLocalISO(lunes).slice(0, 7), salBase: 0, devengado: f.total, totalDeduc: 0, neto: f.total,
        ausencias: 0, fecha: fechaDomingo, tipo: "contenedor", contenedores: f.procesos.length, metodoPago, html: "",
      });
      if (!ok) fallos++;
    }
    setGenerando(false);
    showToast(fallos ? `${nuevas.length - fallos} guardadas, ${fallos} fallaron` : `${nuevas.length} liquidaciones guardadas en Nómina`, !fallos);
  };

  return (
    <div>
      <div style={card}>
        <div style={{ fontSize:14, fontWeight:800, color:"white", marginBottom:4 }}>💰 Liquidación semanal</div>
        <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", lineHeight:1.5, marginBottom:12 }}>
          Cada contenedor se paga al valor del proceso y tiene un margen de {HORAS_MIN_POR_CONT}–{HORAS_MAX_POR_CONT} h.
          Se suman las horas de la semana y cada hora completa por encima de {HORAS_MAX_POR_CONT} h × contenedores se paga a {fmtCOP(VALOR_HORA_EXTRA)}.
          Quien se fue antes o llegó tarde cobra ese contenedor por horas (valor ÷ {HORAS_MAX_POR_CONT}).
        </div>
        <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
          <button onClick={() => setLunes(sumarDias(lunes, -7))} style={btnSecundario}>◀</button>
          <div style={{ fontSize:13, fontWeight:800, color:"#c4b5fd", minWidth:180, textAlign:"center" }}>
            {diaFmt(lunes)} – {diaFmt(domingo)}{esEstaSemana && <span style={{ color:"rgba(255,255,255,0.45)", fontWeight:600 }}> · esta semana</span>}
          </div>
          <button onClick={() => setLunes(sumarDias(lunes, 7))} disabled={esEstaSemana} style={{ ...btnSecundario, opacity: esEstaSemana ? 0.4 : 1 }}>▶</button>
          <input type="date" value={fechaLocalISO(lunes)} onChange={e => e.target.value && setLunes(lunesDe(new Date(e.target.value + "T12:00:00")))}
            style={{ ...inp, colorScheme:"dark" }} title="Elegir cualquier día de la semana" />
          <span style={{ flex:1 }} />
          <button onClick={cargar} style={btnSecundario}>↻</button>
        </div>
      </div>

      {error && <div style={{ ...card, color:"#FF6B6B", fontSize:12 }}>{error}</div>}
      {cargando && <div style={{ ...card, color:"rgba(255,255,255,0.5)", fontSize:12, textAlign:"center" }}>Cargando…</div>}

      {datos && !cargando && (
        <>
          {abiertos.length > 0 && (
            <div style={{ ...card, background:"rgba(245,158,11,0.1)", border:"1px solid rgba(245,158,11,0.4)", color:"#fbbf24", fontSize:12 }}>
              ⏱ El proceso {abiertos.map(s => s.numContenedor).join(", ")} sigue abierto: sus horas todavía pueden cambiar. Ciérralo antes de liquidar.
            </div>
          )}

          {sinNumero.length > 0 && (
            <div style={{ ...card, background:"rgba(245,158,11,0.1)", border:"1px solid rgba(245,158,11,0.4)", color:"#fbbf24", fontSize:12 }}>
              ⚠️ {sinNumero.length} proceso(s) sin número de contenedor ({sinNumero.map(s => s.numContenedor).join(", ")}). Se pagan igual; ponles el número desde el proceso o desde el módulo Contenedores.
            </div>
          )}

          <div style={{ display:"flex", gap:8, marginBottom:12, flexWrap:"wrap" }}>
            {[
              ["Contenedores", datos.sesiones.length],
              ["Personas", pagables.length],
              ["Horas extra", fmtCOP(pagables.reduce((s, f) => s + f.valorExtra, 0))],
              ["Con observaciones", filas.filter(f => f.obs.length).length],
              ["Total a pagar", fmtCOP(total)],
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
              El informe grupal reúne todos los contenedores y todas las personas de la semana. Cada contenedor tiene además su informe individual con su liquidación.
            </div>
            <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:12 }}>
              <button onClick={async () => verPrevia(await informe(), nombreArchivo("html"))} style={{ ...btnPrimario(false, false), flex:"1 1 200px" }}>👥 Informe grupal de la semana</button>
              <button onClick={descargarExcel} style={btnAccion}>📊 Excel</button>
            </div>
            <div style={{ fontSize:11, fontWeight:700, color:"rgba(255,255,255,0.5)", textTransform:"uppercase", letterSpacing:0.5, marginBottom:6 }}>📦 Informe por contenedor</div>
            {contenedores.length === 0 ? (
              <div style={{ fontSize:12, color:"rgba(255,255,255,0.45)", textAlign:"center", padding:10 }}>No hubo contenedores esta semana.</div>
            ) : (
              <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
                {contenedores.map(({ s, liq }) => (
                  <div key={s.id} style={{ display:"flex", alignItems:"center", gap:10, flexWrap:"wrap", background:"rgba(255,255,255,0.04)", borderRadius:9, padding:"9px 11px", border: s.activa || esSinNumero(s.numContenedor) ? "1px solid rgba(245,158,11,0.35)" : "1px solid transparent" }}>
                    <div style={{ flex:"1 1 200px", minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:700, color:"white" }}>
                        📦 {s.numContenedor}
                        {s.activa && <span style={{ color:"#fbbf24", fontSize:11 }}> · ⏱ abierto</span>}
                      </div>
                      <div style={{ fontSize:11, color:"rgba(255,255,255,0.55)" }}>
                        {new Date(s.abiertaEn).toLocaleString("es-CO", { weekday:"short", day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit" })} · {horasFmt(liq.duracionMs)} · {liq.personas.length} persona(s){liq.parciales > 0 && <span style={{ color:"#fbbf24" }}> · {liq.parciales} por horas</span>}
                      </div>
                    </div>
                    <div style={{ fontSize:14, fontWeight:800, color:"#00C9A7" }}>{fmtCOP(liq.total)}</div>
                    <button onClick={() => informeContenedor(s)} style={btnAccion}>📄 Informe</button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={card}>
            <div style={{ fontSize:13, fontWeight:800, color:"white", marginBottom:8 }}>👥 Liquidación por persona</div>
            {filas.length === 0 ? (
              <div style={{ fontSize:12, color:"rgba(255,255,255,0.45)", textAlign:"center", padding:14 }}>No hubo procesos esta semana.</div>
            ) : (
              <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
                {filas.map(f => (
                  <div key={f.num} style={{ background:"rgba(255,255,255,0.04)", borderRadius:9, padding:"9px 11px", border: f.obs.length ? "1px solid rgba(245,158,11,0.35)" : "1px solid transparent" }}>
                    <div onClick={() => setAbierto(abierto === f.num ? null : f.num)} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, cursor:"pointer", flexWrap:"wrap" }}>
                      <div style={{ minWidth:0 }}>
                        <div style={{ fontSize:13, fontWeight:700, color:"white" }}>{nombreDe(f.num)} {f.obs.length > 0 && <span style={{ color:"#fbbf24", fontSize:11 }}>⚠️ {f.obs.length}</span>}</div>
                        <div style={{ fontSize:11, color:"rgba(255,255,255,0.55)" }}>
                          {f.contenedores} contenedor(es){f.parciales > 0 && <span style={{ color:"#fbbf24" }}> + {f.parciales} por horas</span>} · {horasFmt(f.ms)}{f.contenedores > 0 && <> (margen {f.horasMin}–{f.horasMax} h)</>}
                          {f.horasExtra > 0 && <span style={{ color:"#00C9A7", fontWeight:700 }}> · {f.horasExtra} h extra</span>}
                        </div>
                      </div>
                      <div style={{ textAlign:"right" }}>
                        <div style={{ fontSize:14, fontWeight:800, color:"#00C9A7" }}>{fmtCOP(f.total)}</div>
                        <div style={{ fontSize:10, color:"rgba(255,255,255,0.4)" }}>{abierto === f.num ? "▲ ocultar" : "▼ detalle"}</div>
                      </div>
                    </div>
                    {abierto === f.num && (
                      <div style={{ marginTop:8, paddingTop:8, borderTop:"1px solid rgba(255,255,255,0.08)", fontSize:11, color:"rgba(255,255,255,0.75)", lineHeight:1.6 }}>
                        {f.procesos.map(p => <div key={p.sesionId}>📦 {p.numContenedor} · {new Date(p.abiertaEn).toLocaleDateString("es-CO", { weekday:"short", day:"2-digit" })} · {horasFmt(p.ms)} · {fmtCOP(p.pago)}{p.parcial && <span style={{ color:"#fbbf24", fontWeight:700 }}> · por horas</span>}</div>)}
                        <div style={{ marginTop:4 }}>Base {fmtCOP(f.base)}{f.valorExtra > 0 && <> + extra {f.horasExtra} h × {fmtCOP(VALOR_HORA_EXTRA)} = {fmtCOP(f.valorExtra)}</>}{f.totalAjustes !== 0 && <> + ajustes {fmtCOP(f.totalAjustes)}</>}</div>
                        {f.ajustes.map((a, i) => <div key={i} style={{ color:"rgba(255,255,255,0.5)" }}>• {a.concepto}: {fmtCOP(a.monto)}</div>)}
                        {f.obs.map((o, i) => <div key={i} style={{ color:"#fbbf24" }}>⚠️ {o}</div>)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={card}>
            <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", marginBottom:8 }}>Cuando la semana esté revisada, guarda el pago de cada persona en Nómina.</div>
            <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
              <CustomSelect value={metodoPago} onChange={e => setMetodoPago(e.target.value)} style={{ ...inp, flex:"0 1 150px" }}>
                {["Nequi","Bancolombia","Efectivo"].map(m => <option key={m} style={{ background:"#1a1a2e" }}>{m}</option>)}
              </CustomSelect>
              <button onClick={generarLiquidaciones} disabled={generando} style={{ ...btnPrimario(false, generando), flex:"1 1 220px" }}>
                {generando ? "Guardando…" : "💾 Guardar liquidaciones en Nómina"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
