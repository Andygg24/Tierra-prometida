import { useMemo, useState } from "react";
import { useHuellero } from "../hooks/useHuellero.js";
import { sugerirEnlaces, VERIFICACION, PROCESO } from "../utils/huelleroEnlace.js";
import { PasoTitulo } from "./AsistenciaBiometrico.jsx";
import SearchableSelect from "./SearchableSelect.jsx";
import LimonLoader from "./LimonLoader.jsx";
import { btnPrimario, btnSecundario } from "./buttonStyles.js";
import { fechaLocalISO, lunesDe } from "../utils/pagoContenedores.js";

const card = { background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:12, padding:14, marginBottom:12 };
const th = { textAlign:"left", padding:"6px 8px", fontSize:10.5, fontWeight:700, color:"rgba(255,255,255,0.5)", textTransform:"uppercase", letterSpacing:0.4, borderBottom:"1px solid rgba(255,255,255,0.1)" };
const td = { padding:"6px 8px", fontSize:12, color:"rgba(255,255,255,0.85)", borderBottom:"1px solid rgba(255,255,255,0.06)", verticalAlign:"middle" };
const btnMini = { background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:6, color:"rgba(255,255,255,0.75)", padding:"4px 8px", fontSize:11, cursor:"pointer", whiteSpace:"nowrap" };
const btnMiniOk = { ...btnMini, background:"rgba(0,201,167,0.12)", border:"1px solid rgba(0,201,167,0.4)", color:"#00C9A7", fontWeight:700 };
const inp = { background:"rgba(255,255,255,0.06)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:8, color:"white", padding:"7px 10px", fontSize:12 };

const fechaHora = (iso) => iso ? new Date(iso).toLocaleString("es-CO", { day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit" }) : "—";
const haceMin = (iso) => iso ? Math.round((Date.now() - new Date(iso).getTime()) / 60000) : null;

export default function HuelleroPanel({ showToast }) {
  const h = useHuellero();
  const [filtro, setFiltro] = useState("pendientes"); // pendientes | todos
  const [eleccion, setEleccion] = useState({});       // pin → empNum elegido en el selector
  const [ocupado, setOcupado] = useState(false);
  const [fechaInicio, setFechaInicio] = useState(() => { const l = lunesDe(new Date()); l.setDate(l.getDate() + 7); return fechaLocalISO(l); });
  const [confirmando, setConfirmando] = useState(false);

  const empPorNum = useMemo(() => Object.fromEntries(h.empleados.map(e => [e.num, e])), [h.empleados]);
  const sugerencias = useMemo(() => sugerirEnlaces(h.usuarios, h.empleados.filter(e => e.activo)), [h.usuarios, h.empleados]);
  const exactos = Object.entries(sugerencias).filter(([, s]) => s.tipo === "exacto");
  const usuarioPorPin = useMemo(() => Object.fromEntries(h.usuarios.map(u => [u.pin, u])), [h.usuarios]);
  const enlazadosNums = new Set(h.usuarios.map(u => u.empNum).filter(Boolean));
  const activosSinHuellero = h.empleados.filter(e => e.activo && !enlazadosNums.has(e.num));

  if (h.cargando) return <LimonLoader texto="Cargando huellero" />;
  if (h.error) return <div style={{ ...card, color:"#fca5a5", fontSize:13 }}>❌ {h.error}</div>;

  const correr = async (fn, okMsg) => {
    setOcupado(true);
    const r = await fn();
    setOcupado(false);
    if (r.ok) { if (okMsg) showToast(typeof okMsg === "function" ? okMsg(r) : okMsg); }
    else showToast(r.msg, false);
    return r;
  };

  const nEnlazados = h.usuarios.filter(u => u.empNum).length;
  const nIgnorados = h.usuarios.filter(u => u.ignorar).length;
  const nPendientes = h.usuarios.length - nEnlazados - nIgnorados;
  const lista = filtro === "pendientes" ? h.usuarios.filter(u => !u.empNum && !u.ignorar) : h.usuarios;

  return (
    <div>
      {/* ── Aparato ── */}
      <div style={card}>
        <div style={{ fontSize:14, fontWeight:800, color:"white", marginBottom:8 }}>🖐 Huellero</div>
        {h.dispositivos.length === 0 && (
          <div style={{ fontSize:12, color:"rgba(255,255,255,0.6)", lineHeight:1.5 }}>
            Todavía no ha llegado información del huellero. Falta poner a correr el sincronizador
            (lo instala <code>INSTALAR.bat</code> de la carpeta "Instalacion Jarvis" en el PC de BioTime).
          </div>
        )}
        {h.dispositivos.map(d => {
          const min = haceMin(d.ultima_sync);
          const atrasado = min === null || min > 10;
          return (
            <div key={d.sn} style={{ display:"flex", flexWrap:"wrap", gap:"6px 18px", fontSize:12, color:"rgba(255,255,255,0.8)" }}>
              <span><b>{d.modelo || "ZKTeco"}</b> · SN {d.sn}</span>
              <span>IP {d.ip || "—"}</span>
              <span>Última marcación en el aparato: {fechaHora(d.ultima_conexion)}</span>
              <span style={{ color: atrasado ? "#f87171" : "#00C9A7", fontWeight:700 }}>
                {atrasado ? "🔴 " : "● "}Sincronizado {min === null ? "nunca" : min < 1 ? "hace menos de 1 min" : `hace ${min} min`}
              </span>
              {d.info?.usuarios !== undefined && <span style={{ color:"rgba(255,255,255,0.5)" }}>{d.info.usuarios} personas · {d.info.huellas} huellas · {d.info.rostros} rostros</span>}
            </div>
          );
        })}
      </div>

      {/* ── Paso 1: enlace con Personal ── */}
      <div style={card}>
        <PasoTitulo n={1} hecho={nPendientes === 0 && h.usuarios.length > 0} titulo="Enlazar cada persona del huellero con Personal"
          sub="El huellero identifica a cada persona con un código propio (1, 2, 3…), distinto al de Personal. Las marcaciones de alguien sin enlazar no llegan a la Asistencia." />
        <div style={{ display:"flex", flexWrap:"wrap", gap:8, alignItems:"center", marginBottom:10, fontSize:12, color:"rgba(255,255,255,0.7)" }}>
          <span>✅ {nEnlazados} enlazados</span>
          <span style={{ color:"#fbbf24" }}>⏳ {nPendientes} sin enlazar</span>
          <span>🚫 {nIgnorados} no son trabajadores</span>
          <span style={{ flex:1 }} />
          {exactos.length > 0 && (
            <button disabled={ocupado} style={btnPrimario(false, ocupado)}
              onClick={() => correr(() => h.enlazarVarios(exactos.map(([pin, s]) => ({ pin, empNum: s.empNum }))), r => `${r.n} enlaces confirmados`)}>
              ✓ Confirmar las {exactos.length} coincidencias exactas de nombre
            </button>
          )}
          <button style={btnSecundario} onClick={() => setFiltro(filtro === "pendientes" ? "todos" : "pendientes")}>
            {filtro === "pendientes" ? "Ver todos" : "Ver solo sin enlazar"}
          </button>
        </div>

        <div style={{ overflowX:"auto" }}>
          <table style={{ width:"100%", borderCollapse:"collapse" }}>
            <thead><tr><th style={th}>Código</th><th style={th}>Nombre en el huellero</th><th style={th}>Persona en Personal</th><th style={th}></th></tr></thead>
            <tbody>
              {lista.length === 0 && <tr><td style={td} colSpan={4}>{filtro === "pendientes" ? "No hay nadie sin enlazar 🎉" : "Sin personas"}</td></tr>}
              {lista.map(u => {
                const sug = sugerencias[u.pin];
                const emp = u.empNum ? empPorNum[u.empNum] : null;
                return (
                  <tr key={u.pin}>
                    <td style={{ ...td, fontWeight:700 }}>{u.pin}</td>
                    <td style={td}>{u.nombre || "—"}</td>
                    <td style={td}>
                      {u.empNum ? (
                        <span style={{ color:"#00C9A7", fontWeight:700 }}>✓ {emp?.nombre || u.empNum}{emp && !emp.activo ? " (inactivo)" : ""}</span>
                      ) : u.ignorar ? (
                        <span style={{ color:"rgba(255,255,255,0.45)" }}>No es trabajador</span>
                      ) : (
                        <div style={{ display:"flex", gap:6, alignItems:"center", flexWrap:"wrap" }}>
                          <SearchableSelect value={eleccion[u.pin] ?? sug?.empNum ?? ""} onChange={e => setEleccion(p => ({ ...p, [u.pin]: e.target.value }))}
                            placeholder="Buscar persona…" style={{ ...inp, minWidth:220 }}>
                            <option value="">— Elegir —</option>
                            {h.empleados.filter(e => !enlazadosNums.has(e.num)).map(e => (
                              <option key={e.num} value={e.num}>{e.nombre}{e.activo ? "" : " (inactivo)"}</option>
                            ))}
                          </SearchableSelect>
                          {sug && !eleccion[u.pin] && (
                            <span style={{ fontSize:10.5, color: sug.tipo === "exacto" ? "#00C9A7" : "#fbbf24" }}>
                              {sug.tipo === "exacto" ? "mismo nombre" : "nombre parecido: revisa"}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td style={{ ...td, textAlign:"right" }}>
                      {u.empNum || u.ignorar ? (
                        <button disabled={ocupado} style={btnMini} onClick={() => correr(() => u.ignorar ? h.marcarIgnorar(u.pin, false) : h.enlazar(u.pin, null), "Enlace quitado")}>Quitar</button>
                      ) : (
                        <div style={{ display:"flex", gap:6, justifyContent:"flex-end" }}>
                          <button disabled={ocupado || !(eleccion[u.pin] ?? sug?.empNum)} style={btnMiniOk}
                            onClick={() => correr(() => h.enlazar(u.pin, eleccion[u.pin] ?? sug?.empNum), "Enlazado")}>Enlazar</button>
                          <button disabled={ocupado} style={btnMini} onClick={() => correr(() => h.marcarIgnorar(u.pin, true), "Marcado como no trabajador")}>No es trabajador</button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {activosSinHuellero.length > 0 && (
          <div style={{ marginTop:10, fontSize:11.5, color:"rgba(255,255,255,0.55)", lineHeight:1.5 }}>
            Activos en Personal que no aparecen en el huellero ({activosSinHuellero.length}): {activosSinHuellero.map(e => e.nombre).join(", ")}.
            Si marcan en el huellero, hay que registrarlos allá primero.
          </div>
        )}
      </div>

      {/* ── Paso 2: conversión a Asistencia ── */}
      <div style={card}>
        <PasoTitulo n={2} hecho={!!h.config} titulo="Pasar las marcaciones a la Asistencia"
          sub="Cada marcación del huellero se vuelve una entrada o salida, igual que el rostro o el QR: alterna entrada/salida, ignora la doble marcación, entra al contenedor abierto a esa hora y respeta las semanas cerradas." />
        {h.config ? (
          <div style={{ fontSize:12, color:"rgba(255,255,255,0.8)", lineHeight:1.6 }}>
            <div>🟢 <b>Activo</b> desde el {new Date(h.config.desde).toLocaleDateString("es-CO", { weekday:"long", day:"2-digit", month:"long", year:"numeric" })}{h.config.por ? ` · lo activó ${h.config.por}` : ""}</div>
            <div style={{ display:"flex", flexWrap:"wrap", gap:"4px 14px", marginTop:6 }}>
              {Object.entries(h.conteo).filter(([, n]) => n > 0).map(([p, n]) => (
                <span key={p} style={{ color: PROCESO[p]?.color }}>{PROCESO[p]?.txt || p}: <b>{n}</b></span>
              ))}
            </div>
            <button disabled={ocupado} style={{ ...btnSecundario, marginTop:10 }} onClick={() => correr(h.desactivar, "Conversión desactivada")}>Desactivar</button>
            <div style={{ fontSize:11, color:"rgba(255,255,255,0.45)", marginTop:6 }}>Desactivar no borra nada: lo que ya pasó a la Asistencia se queda; lo nuevo solo se guarda aquí.</div>
          </div>
        ) : (
          <div style={{ fontSize:12, color:"rgba(255,255,255,0.75)", lineHeight:1.55 }}>
            <div>⚪ <b>Apagado.</b> Las marcaciones se guardan y se ven abajo, pero todavía no afectan la Asistencia ni los pagos.</div>
            <div style={{ marginTop:8, padding:10, borderRadius:8, background:"rgba(251,191,36,0.08)", border:"1px solid rgba(251,191,36,0.3)", color:"#fde68a" }}>
              ⚠ Antes de activar: cada persona debe marcar <b>solo en el huellero</b> o <b>solo en el Biométrico de la app</b>.
              Si marca en los dos, las entradas y salidas se cruzan. Lo más limpio es empezar un lunes.
            </div>
            <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap", marginTop:10 }}>
              <span>Empezar desde:</span>
              <input type="date" value={fechaInicio} onChange={e => { setFechaInicio(e.target.value); setConfirmando(false); }} style={inp} />
              {!confirmando ? (
                <button disabled={!fechaInicio || ocupado} style={btnPrimario(false, ocupado)} onClick={() => setConfirmando(true)}>Activar</button>
              ) : (
                <>
                  <span style={{ color:"#fde68a" }}>¿Seguro? Las marcaciones desde el {fechaInicio} entrarán a la Asistencia.</span>
                  <button disabled={ocupado} style={btnPrimario(true, ocupado)}
                    onClick={async () => { const r = await correr(() => h.activar(`${fechaInicio}T00:00:00-05:00`), r => `Activado · ${r.n} marcaciones pasadas a Asistencia`); if (r.ok) setConfirmando(false); }}>
                    Sí, activar
                  </button>
                  <button style={btnSecundario} onClick={() => setConfirmando(false)}>Cancelar</button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Marcaciones recientes ── */}
      <div style={card}>
        <div style={{ fontSize:14, fontWeight:800, color:"white", marginBottom:8 }}>Últimas marcaciones del huellero</div>
        <div style={{ overflowX:"auto", maxHeight:420, overflowY:"auto" }}>
          <table style={{ width:"100%", borderCollapse:"collapse" }}>
            <thead><tr><th style={th}>Hora</th><th style={th}>Código</th><th style={th}>Persona</th><th style={th}>Cómo</th><th style={th}>Estado</th></tr></thead>
            <tbody>
              {h.marcas.length === 0 && <tr><td style={td} colSpan={5}>Sin marcaciones todavía</td></tr>}
              {h.marcas.map(m => {
                const u = usuarioPorPin[m.pin];
                const nombre = u?.empNum ? (empPorNum[u.empNum]?.nombre || u.nombre) : u?.nombre;
                const p = PROCESO[m.proceso] || { txt: m.proceso, color: "white" };
                return (
                  <tr key={m.id}>
                    <td style={{ ...td, whiteSpace:"nowrap" }}>{fechaHora(m.hora)}</td>
                    <td style={td}>{m.pin}</td>
                    <td style={td}>{nombre || "—"}</td>
                    <td style={td}>{VERIFICACION[m.verificacion] || (m.verificacion ?? "—")}</td>
                    <td style={{ ...td, color: p.color, fontWeight:600 }} title={m.nota}>{p.txt}{m.nota ? " ⓘ" : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
