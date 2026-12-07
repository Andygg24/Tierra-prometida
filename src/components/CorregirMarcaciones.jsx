import { useState, useEffect } from "react";
import { corregirMarcacion, cargarCorrecciones, textoCorreccion } from "../utils/asistenciaControl.js";
import SearchableSelect from "./SearchableSelect.jsx";
import { btnPrimario, btnSecundario, btnTablaEliminar } from "./buttonStyles.js";

const inp = { background:"rgba(255,255,255,0.08)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:8, padding:"7px 9px", color:"white", fontSize:12, fontFamily:"inherit", outline:"none", boxSizing:"border-box", colorScheme:"dark" };
const aInput = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const horaCorta = (iso) => new Date(iso).toLocaleString("es-CO", { weekday:"short", day:"2-digit", hour:"2-digit", minute:"2-digit" });

// Corregir entradas/salidas de UN proceso: agregar una que faltó, cambiar la
// hora o borrar una doble marcación. Toda corrección exige un motivo y queda
// en el historial (quién, cuándo, qué cambió). No se puede si la semana está cerrada.
export default function CorregirMarcaciones({ sesion, numContenedor, eventos, empleados, nombreDe, onClose, onCambio, showToast }) {
  const [motivo, setMotivo]   = useState("");
  const [horas, setHoras]     = useState({});   // id de evento → nueva hora (input)
  const [nuevas, setNuevas]   = useState({});   // num → { tipo, hora }
  const [extraNum, setExtraNum] = useState(""); // persona que no marcó nada
  const [guardando, setGuardando] = useState(false);
  const [historial, setHistorial] = useState([]);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let vivo = true;
    cargarCorrecciones([sesion.id]).then(r => { if (vivo) setHistorial(r.correcciones); });
    return () => { vivo = false; };
  }, [sesion.id, version]);

  const evs = eventos.filter(e => e.sesionId === sesion.id).sort((a, b) => new Date(a.hora) - new Date(b.hora));
  const nums = [...new Set([...evs.map(e => e.empNum), ...(extraNum ? [extraNum] : [])])]
    .sort((a, b) => String(nombreDe(a)).localeCompare(String(nombreDe(b))));

  const aplicar = async (params, ok) => {
    if (!motivo.trim()) { showToast("Primero escribe el motivo de la corrección", false); return; }
    setGuardando(true);
    const r = await corregirMarcacion({ sesion, motivo, ...params });
    setGuardando(false);
    if (!r.ok) { showToast(r.msg, false); return; }
    showToast(ok);
    setVersion(v => v + 1);
    onCambio?.();
  };

  const nuevaDe = (num) => {
    if (nuevas[num]) return nuevas[num];
    const propios = evs.filter(e => e.empNum === num);
    const ultimo = propios[propios.length - 1];
    // Lo normal es que falte la salida: se propone salida a la hora de cierre del proceso.
    return ultimo?.tipo === "entrada"
      ? { tipo: "salida", hora: aInput(sesion.cerradaEn || new Date().toISOString()) }
      : { tipo: "entrada", hora: aInput(sesion.abiertaEn) };
  };

  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.8)", zIndex:9990, display:"flex", alignItems:"flex-start", justifyContent:"center", padding:"20px 10px", overflowY:"auto" }}>
      <div style={{ background:"#14141f", border:"1px solid rgba(255,255,255,0.15)", borderRadius:14, width:"100%", maxWidth:720, padding:16 }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, marginBottom:4 }}>
          <div style={{ fontSize:15, fontWeight:800, color:"white" }}>✏️ Corregir marcaciones — {numContenedor}</div>
          <button onClick={onClose} style={btnSecundario}>✕ Cerrar</button>
        </div>
        <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", marginBottom:12 }}>
          Proceso del {horaCorta(sesion.abiertaEn)}{sesion.cerradaEn ? ` al ${horaCorta(sesion.cerradaEn)}` : " (abierto)"}. Cada cambio queda registrado con tu nombre, la hora y el motivo, y sale en el informe del contenedor.
        </div>

        <div style={{ fontSize:10, fontWeight:700, color:"#fbbf24", textTransform:"uppercase", letterSpacing:0.4, marginBottom:4 }}>Motivo de la corrección (obligatorio)</div>
        <input value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ej. Olvidó marcar la salida, confirmado por el supervisor Juan"
          style={{ ...inp, width:"100%", marginBottom:14, borderColor: motivo.trim() ? "rgba(255,255,255,0.15)" : "rgba(245,158,11,0.6)" }} />

        <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
          {nums.map(num => {
            const propios = evs.filter(e => e.empNum === num);
            const nueva = nuevaDe(num);
            return (
              <div key={num} style={{ background:"rgba(255,255,255,0.04)", borderRadius:10, padding:"10px 12px" }}>
                <div style={{ fontSize:13, fontWeight:700, color:"white", marginBottom:6 }}>{nombreDe(num)}</div>
                {propios.map(e => {
                  const valor = horas[e.id] ?? aInput(e.hora);
                  const cambio = valor !== aInput(e.hora);
                  return (
                    <div key={e.id} style={{ display:"flex", gap:6, alignItems:"center", flexWrap:"wrap", marginBottom:5 }}>
                      <span style={{ width:74, fontSize:12, fontWeight:700, color: e.tipo === "entrada" ? "#00C9A7" : "#F59E0B" }}>{e.tipo === "entrada" ? "⬇ Entrada" : "⬆ Salida"}</span>
                      <input type="datetime-local" value={valor} onChange={ev => setHoras(h => ({ ...h, [e.id]: ev.target.value }))} style={inp} />
                      {e.via === "correccion" && <span title="Corregida a mano" style={{ fontSize:11, color:"#fbbf24" }}>✏️</span>}
                      {cambio && <button disabled={guardando} onClick={() => aplicar({ accion:"cambiar_hora", evento:e, horaNueva:valor }, "Hora corregida")} style={btnPrimario(false, guardando)}>Guardar hora</button>}
                      <button disabled={guardando} title="Eliminar esta marcación (p. ej. doble marcación)"
                        onClick={() => window.confirm(`¿Eliminar la ${e.tipo} de ${nombreDe(num)} de las ${horaCorta(e.hora)}?`) && aplicar({ accion:"eliminar", evento:e }, "Marcación eliminada")}
                        style={{ ...btnTablaEliminar, padding:"5px 9px" }}>🗑</button>
                    </div>
                  );
                })}
                <div style={{ display:"flex", gap:6, alignItems:"center", flexWrap:"wrap", marginTop:6, paddingTop:6, borderTop:"1px dashed rgba(255,255,255,0.1)" }}>
                  <span style={{ fontSize:11, color:"rgba(255,255,255,0.5)" }}>➕ Agregar</span>
                  <select value={nueva.tipo} onChange={ev => setNuevas(n => ({ ...n, [num]: { ...nueva, tipo: ev.target.value } }))} style={inp}>
                    <option value="entrada" style={{ background:"#1a1a2e" }}>Entrada</option>
                    <option value="salida" style={{ background:"#1a1a2e" }}>Salida</option>
                  </select>
                  <input type="datetime-local" value={nueva.hora} onChange={ev => setNuevas(n => ({ ...n, [num]: { ...nueva, hora: ev.target.value } }))} style={inp} />
                  <button disabled={guardando} onClick={async () => {
                    await aplicar({ accion:"agregar", empNum:num, tipo:nueva.tipo, horaNueva:nueva.hora }, `${nueva.tipo === "entrada" ? "Entrada" : "Salida"} agregada`);
                    setNuevas(n => { const x = { ...n }; delete x[num]; return x; });
                  }} style={btnSecundario}>Agregar</button>
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ marginTop:12, background:"rgba(255,255,255,0.03)", borderRadius:10, padding:"10px 12px" }}>
          <div style={{ fontSize:12, fontWeight:700, color:"#c4b5fd", marginBottom:6 }}>¿Alguien trabajó y no marcó nada?</div>
          <SearchableSelect value={extraNum} onChange={e => setExtraNum(e.target.value)} placeholder="Buscar en Personal..." style={{ ...inp, width:"100%" }}>
            <option value="">Buscar en Personal...</option>
            {empleados.filter(e => !e.fueraDeLista && !evs.some(x => x.empNum === e.num)).map(e => <option key={e.num} value={e.num}>{e.nombre}</option>)}
          </SearchableSelect>
          <div style={{ fontSize:10, color:"rgba(255,255,255,0.45)", marginTop:4 }}>Aparece arriba en la lista para agregarle su entrada y su salida.</div>
        </div>

        {historial.length > 0 && (
          <div style={{ marginTop:12 }}>
            <div style={{ fontSize:12, fontWeight:700, color:"#c4b5fd", marginBottom:6 }}>📜 Historial de correcciones de este proceso</div>
            {historial.map(c => <div key={c.id} style={{ fontSize:11, color:"rgba(255,255,255,0.65)", marginBottom:3 }}>• {textoCorreccion(c, nombreDe)}</div>)}
          </div>
        )}
      </div>
    </div>
  );
}
