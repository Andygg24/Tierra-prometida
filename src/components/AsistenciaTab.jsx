import { useState, useEffect, useRef, useMemo } from "react";
import { buildTirillaEmpleado, compartirQR } from "../utils/qrAsistencia.js";
import { supabase } from "../supabase.js";
import { usePersonal } from "../hooks/usePersonal.js";
import { useContenedores } from "../hooks/useContenedores.js";
import { useLiquidaciones } from "../hooks/useLiquidaciones.js";
import { useAsistenciaQR } from "../hooks/useAsistenciaQR.js";
import { useRostros } from "../hooks/useRostros.js";
import BiometricoPanel, { PasoTitulo } from "./AsistenciaBiometrico.jsx";
import HuelleroPanel from "./HuelleroPanel.jsx";
import AvisoHuellero from "./AvisoHuellero.jsx";
import LiquidacionSemanal from "./LiquidacionSemanal.jsx";
import { liquidarContenedor, horasFmt, PREFIJO_SIN_NUMERO, esSinNumero } from "../utils/pagoContenedores.js";
import { useReglasPago } from "../hooks/useReglasPago.js";
import { cargarCorrecciones } from "../utils/asistenciaControl.js";
import CorregirMarcaciones from "./CorregirMarcaciones.jsx";
import { buildInformeContenedor } from "../utils/informesAsistencia.js";
import { comprimirImagen } from "../utils/imagenes.js";
import CustomSelect from "./CustomSelect.jsx";
import SearchableSelect from "./SearchableSelect.jsx";
import LimonLoader from "./LimonLoader.jsx";
import { btnPrimario, btnSecundario, btnTablaEliminar } from "./buttonStyles.js";

const fmtCOP = (v) => `$ ${Math.round(v || 0).toLocaleString("es-CO")}`;
const hoyISO = () => new Date().toISOString().split("T")[0];

function playBeep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx  = new Ctx();
    const osc  = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
    osc.onended = () => ctx.close();
  } catch {}
}

export default function AsistenciaTab() {
  const { empleados, loading: loadingPersonal, recargarEmpleados } = usePersonal();
  const { procesos, grupos, guardarGrupo, guardarContenedor, eliminarContenedor, loading: loadingCont } = useContenedores();
  const { agregarLiquidacion } = useLiquidaciones();
  const reglasPago = useReglasPago();
  const reglasHoy = reglasPago.reglasPara();
  const asisQR = useAsistenciaQR({ procesos, grupos, guardarGrupo, guardarContenedor, minutosEntreMarcas: reglasHoy.minutosEntreMarcas });
  const rostros = useRostros();

  // Si alguien con rostro o con movimientos no está en la lista de Personal de
  // esta pantalla (p. ej. aprobado en línea después de abrirla), se recarga la
  // lista para que salga con su nombre en los informes.
  const numsSinNombre = loadingPersonal ? "" : [...new Set([
    ...rostros.registrados.map(r => r.num), ...asisQR.eventos.map(e => e.empNum),
  ])].filter(n => !empleados.some(e => e.num === n)).sort().join(",");
  const [nombresExtra, setNombresExtra] = useState([]);
  useEffect(() => {
    if (!numsSinNombre) return;
    recargarEmpleados();
    // Inactivos (p. ej. alguien que ya no trabaja pero tiene movimientos): solo el nombre, para los informes.
    supabase.from("empleados").select("num,nombre").in("num", numsSinNombre.split(","))
      .then(({ data }) => data && setNombresExtra(data));
  }, [numsSinNombre, recargarEmpleados]);
  const empleadosInformes = useMemo(() => [
    ...empleados,
    ...nombresExtra.filter(x => !empleados.some(e => e.num === x.num)).map(x => ({ num: x.num, nombre: x.nombre, fueraDeLista: true })),
  ], [empleados, nombresExtra]);

  const [modo, setModo]   = useState("proceso"); // proceso (biométrico) | semana (liquidación semanal) | huellero
  const [toast, setToast] = useState(null);
  const showToast = (msg, ok = true) => { setToast({ msg, ok }); setTimeout(() => setToast(null), 3500); };

  const [previewData, setPreviewData] = useState(null);
  const verPrevia = (html, filename) => setPreviewData({ url: URL.createObjectURL(new Blob([html], { type: "text/html" })), filename });
  useEffect(() => () => { if (previewData?.url) URL.revokeObjectURL(previewData.url); }, [previewData]);
  const iframeRef = useRef(null);

  if (loadingPersonal || loadingCont || asisQR.loading) return <LimonLoader texto="Cargando asistencia" />;

  const MODOS = [
    { id: "proceso", icon: "🧬", label: "Proceso (biométrico)" },
    { id: "semana",  icon: "💰", label: "Liquidación" },
    { id: "huellero", icon: "🖐", label: "Huellero" },
  ];

  return (
    <div>
      {toast && (
        <div style={{ position:"fixed", bottom:24, left:"50%", transform:"translateX(-50%)", background: toast.ok ? "#064e3b" : "#450a0a", border:`1px solid ${toast.ok ? "#059669" : "#dc2626"}`, color: toast.ok ? "#6ee7b7" : "#fca5a5", borderRadius:10, padding:"10px 20px", fontSize:12, fontWeight:600, zIndex:9999, pointerEvents:"none", whiteSpace:"nowrap" }}>
          {toast.ok ? "✅" : "❌"} {toast.msg}
        </div>
      )}

      {previewData && (
        <div style={{ position:"fixed", top:0, left:0, right:0, bottom:0, background:"rgba(0,0,0,0.88)", zIndex:9998, display:"flex", flexDirection:"column" }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"10px 16px", background:"#12121f", borderBottom:"1px solid rgba(255,255,255,0.13)", flexShrink:0, flexWrap:"wrap", gap:8 }}>
            <span style={{ color:"white", fontWeight:700, fontSize:13 }}>👁 Vista Previa — {previewData.filename}</span>
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={() => iframeRef.current?.contentWindow?.print()} style={{ background:"rgba(99,102,241,0.2)", border:"1px solid rgba(99,102,241,0.5)", borderRadius:8, padding:"7px 16px", fontSize:12, color:"#a5b4fc", cursor:"pointer", fontWeight:700 }}>🖨 Imprimir</button>
              <button onClick={() => { const a=document.createElement("a"); a.href=previewData.url; a.download=previewData.filename; a.click(); }} style={{ background:"linear-gradient(135deg,#845EF7,#6366F1)", border:"none", borderRadius:8, padding:"7px 16px", fontSize:12, color:"white", cursor:"pointer", fontWeight:700 }}>📥 Descargar</button>
              <button onClick={() => setPreviewData(null)} style={{ background:"rgba(255,255,255,0.10)", border:"1px solid rgba(255,255,255,0.20)", borderRadius:8, padding:"7px 14px", fontSize:12, color:"rgba(255,255,255,0.78)", cursor:"pointer" }}>✕ Cerrar</button>
            </div>
          </div>
          <iframe ref={iframeRef} src={previewData.url} style={{ flex:1, border:"none", background:"white" }} title="Vista previa QR" />
        </div>
      )}

      {/* Aviso en rojo si el huellero lleva más de 10 min sin sincronizar */}
      <AvisoHuellero onVer={modo === "huellero" ? null : () => setModo("huellero")} />

      {/* Selector de modo */}
      <div style={{ display:"flex", gap:6, marginBottom:12, flexWrap:"wrap" }}>
        {MODOS.map(m => (
          <button key={m.id} onClick={() => setModo(m.id)} style={{
            flex:"1 1 100px", background: modo === m.id ? "linear-gradient(135deg,#845EF7,#6366F1)" : "rgba(255,255,255,0.06)",
            border: `1px solid ${modo === m.id ? "transparent" : "rgba(255,255,255,0.15)"}`, borderRadius:9,
            padding:"9px 6px", fontSize:12, fontWeight:700, color: modo === m.id ? "white" : "rgba(255,255,255,0.6)", cursor:"pointer",
          }}>
            {m.icon} {m.label}
          </button>
        ))}
      </div>

      {modo === "semana" && (
        <LiquidacionSemanal
          procesos={procesos} empleados={empleadosInformes}
          agregarLiquidacion={agregarLiquidacion} reglasPago={reglasPago}
          verPrevia={verPrevia} showToast={showToast}
        />
      )}

      {modo === "huellero" && <HuelleroPanel showToast={showToast} />}

      {modo === "proceso" && (
        <BiometricoPanel
          asisQR={asisQR} procesos={procesos} empleados={empleadosInformes} rostros={rostros} verPrevia={verPrevia} playBeep={playBeep}
          gestion={(seccion) => (
            <SesionPanel
              seccion={seccion}
              asisQR={asisQR} procesos={procesos} grupos={grupos} empleados={empleadosInformes}
              guardarContenedor={guardarContenedor} eliminarContenedor={eliminarContenedor}
              reglasPago={reglasPago}
              verPrevia={verPrevia} showToast={showToast}
            />
          )}
        />
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// MODO SESIÓN / PAGOS — encargado: abre/cierra el proceso, registra
// temporales, ajustes de pago y evidencia fotográfica
// ═══════════════════════════════════════════════════════════════
// El Biométrico lo muestra en dos partes alrededor de la cámara:
// seccion="inicio" → paso 1 (abrir el proceso / su estado);
// seccion="resto"  → pasos 3 y 4 (revisar quién vino, pagar y cerrar).
function SesionPanel({ seccion, asisQR, procesos, grupos, empleados, guardarContenedor, eliminarContenedor, reglasPago, verPrevia, showToast }) {
  const {
    sesionActiva, ajustes, eventos, abrirSesion, cerrarSesion, registrarTemporal,
    cambiarContenedor, movimientosSinContenedor, asignarSinContenedor,
    asignarPersona, quitarAsignado, subirFoto, agregarAjuste, eliminarAjuste,
  } = asisQR;

  const [contenedorSel, setContenedorSel] = useState("");
  const [turnoSel, setTurnoSel]           = useState("Día");
  const [valorBaseInput, setValorBaseInput] = useState(null); // null = el de las reglas vigentes
  const valorPorDefecto = reglasPago.reglasPara().valorContenedor;
  const reglasSesion = reglasPago.reglasPara(sesionActiva?.abiertaEn);
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [mostrarNuevo, setMostrarNuevo]   = useState(false);
  const [numNuevo, setNumNuevo]           = useState("");
  const [fechaNuevo, setFechaNuevo]       = useState(hoyISO());

  const [asignarNum, setAsignarNum] = useState("");
  const [nombreTemp, setNombreTemp] = useState("");
  const [docTemp,    setDocTemp]    = useState("");

  const [ajusteConcepto, setAjusteConcepto] = useState("");
  const [ajusteMonto,    setAjusteMonto]    = useState("");
  const [ajusteEmpNum,   setAjusteEmpNum]   = useState("");

  const [subiendoFoto, setSubiendoFoto] = useState(false);

  const inp = { background:"rgba(255,255,255,0.08)", border:"1px solid rgba(255,255,255,0.15)", borderRadius:8, padding:"8px 10px", color:"white", fontSize:12, fontFamily:"inherit", outline:"none", width:"100%", boxSizing:"border-box" };
  const lbl = { fontSize:10, color:"rgba(255,255,255,0.55)", marginBottom:4, fontWeight:700, textTransform:"uppercase", letterSpacing:0.4 };
  const card = { background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:12, padding:14, marginBottom:12 };

  // Crea un contenedor en Contenedores y devuelve su id (o null).
  const crearContenedor = async (num, fecha) => {
    const ok = await guardarContenedor({
      fecha, numContenedor: num, turno: turnoSel,
      estado: "En proceso", proveedor:"", producto:"", cajasSalida:"",
      operadores:"", transporte:"", placa:"", trailer:"", obs:"",
      grupoDia:"", grupoNoche:"", booking:"", naviera:"", vessel:"", destino:"",
      logisticaBookingId: null, trazabilidad: [],
    }, null);
    if (!ok) return null;
    const { data } = await supabase.from("contenedores").select("id")
      .eq("num_contenedor", num).eq("fecha", fecha)
      .order("id", { ascending: false }).limit(1).maybeSingle();
    return data?.id || null;
  };

  const crearContenedorRapido = async () => {
    if (!numNuevo.trim()) { showToast("Escribe el número de contenedor", false); return; }
    const id = await crearContenedor(numNuevo.trim(), fechaNuevo || hoyISO());
    if (!id) { showToast("No se pudo crear el contenedor", false); return; }
    setContenedorSel(String(id));
    setMostrarNuevo(false);
    setNumNuevo("");
    showToast("Contenedor creado");
  };

  // Sin contenedor elegido se abre igual, con uno "SIN NÚMERO" que se asigna después.
  const [abriendo, setAbriendo] = useState(false);
  const onAbrirSesion = async () => {
    setAbriendo(true);
    let contenedorId = Number(contenedorSel);
    if (!contenedorId) {
      const ahora = new Date();
      const etiqueta = `${PREFIJO_SIN_NUMERO} ${ahora.toLocaleDateString("es-CO", { day:"2-digit", month:"2-digit" })} ${ahora.toLocaleTimeString("es-CO", { hour:"2-digit", minute:"2-digit", hour12:false })}`;
      contenedorId = await crearContenedor(etiqueta, hoyISO());
      if (!contenedorId) { setAbriendo(false); showToast("No se pudo abrir el proceso sin número", false); return; }
    }
    const r = await abrirSesion({ contenedorId, turno: turnoSel, valorBase: Number(valorBaseInput ?? valorPorDefecto) || valorPorDefecto });
    setAbriendo(false);
    if (!r.ok) showToast(r.msg || "No se pudo abrir la sesión", false);
    else { setContenedorSel(""); showToast("Proceso abierto — ahora activa el reconocimiento"); }
  };

  // ── Asignar el número a un proceso abierto "SIN NÚMERO" ──
  const [modoAsignar, setModoAsignar] = useState("escribir"); // escribir | elegir
  const [numReal, setNumReal]         = useState("");
  const [existenteSel, setExistenteSel] = useState("");
  const [asignandoNum, setAsignandoNum] = useState(false);

  // Pasa el proceso a un contenedor ya creado y borra el "SIN NÚMERO" si nadie más lo usa.
  const usarExistente = async (nuevoId) => {
    const provisionalId = sesionActiva.contenedorId;
    const r = await cambiarContenedor(nuevoId);
    if (!r.ok) return r;
    const { count } = await supabase.from("asistencia_sesiones").select("id", { count: "exact", head: true }).eq("contenedor_id", provisionalId);
    if (!count) await eliminarContenedor(provisionalId);
    return r;
  };

  const onAsignarNumero = async () => {
    const actual = procesos.find(p => p.id === sesionActiva.contenedorId);
    setAsignandoNum(true);
    try {
      if (modoAsignar === "elegir") {
        const nuevoId = Number(existenteSel);
        if (!nuevoId) { showToast("Elige un contenedor de la lista", false); return; }
        const r = await usarExistente(nuevoId);
        if (!r.ok) { showToast(r.msg || "No se pudo asignar", false); return; }
        showToast(`Proceso asignado a ${procesos.find(p => p.id === nuevoId)?.numContenedor || "el contenedor"}`);
      } else {
        const num = numReal.trim().toUpperCase();
        if (!num) { showToast("Escribe el número de contenedor", false); return; }
        const yaExiste = procesos.find(p => p.id !== actual?.id && String(p.numContenedor || "").trim().toUpperCase() === num);
        if (yaExiste && window.confirm(`El contenedor ${num} ya está creado (${yaExiste.fecha}). ¿Asignar el proceso a ese?\n\nAceptar = usar el que ya existe · Cancelar = crear otro con el mismo número`)) {
          const r = await usarExistente(yaExiste.id);
          if (!r.ok) { showToast(r.msg || "No se pudo asignar", false); return; }
        } else {
          // Se le pone el número real al contenedor "SIN NÚMERO".
          const ok = await guardarContenedor({ ...actual, numContenedor: num }, actual.id);
          if (!ok) { showToast("No se pudo guardar el número", false); return; }
          await supabase.from("asistencia").update({ contenedor: num }).eq("sesion_id", sesionActiva.id);
        }
        showToast(`Número asignado: ${num}`);
      }
      setNumReal(""); setExistenteSel("");
    } finally {
      setAsignandoNum(false);
    }
  };

  // Cambiar el contenedor del proceso abierto (p. ej. uno provisional).
  const [editandoCont, setEditandoCont] = useState(false);
  const [guardandoCont, setGuardandoCont] = useState(false);
  const abrirEdicionContenedor = () => { setContenedorSel(String(sesionActiva.contenedorId)); setMostrarNuevo(false); setEditandoCont(true); };
  const onCambiarContenedor = async () => {
    const nuevoId = Number(contenedorSel);
    if (!nuevoId) { showToast("Selecciona o crea el contenedor", false); return; }
    if (nuevoId === sesionActiva.contenedorId) { setEditandoCont(false); return; }
    const nuevo = procesos.find(p => p.id === nuevoId);
    if (!window.confirm(`¿Cambiar el contenedor de este proceso a ${nuevo?.numContenedor || `#${nuevoId}`}? Quienes ya marcaron, los ajustes y el pago pasan a ese contenedor.`)) return;
    setGuardandoCont(true);
    const r = await cambiarContenedor(nuevoId);
    setGuardandoCont(false);
    if (!r.ok) { showToast(r.msg || "No se pudo cambiar el contenedor", false); return; }
    setEditandoCont(false);
    showToast(`Contenedor cambiado a ${nuevo?.numContenedor || `#${nuevoId}`}`);
  };

  // Movimientos de hoy hechos sin proceso abierto: se pueden pasar a este.
  const [sinContenedor, setSinContenedor] = useState([]);
  const [asignandoSin, setAsignandoSin] = useState(false);
  useEffect(() => {
    if (!sesionActiva || seccion !== "inicio") { setSinContenedor([]); return; }
    let vivo = true;
    movimientosSinContenedor().then(evs => { if (vivo) setSinContenedor(evs); });
    return () => { vivo = false; };
  }, [sesionActiva?.id, eventos.length, movimientosSinContenedor, seccion]);
  const onAsignarSinContenedor = async () => {
    setAsignandoSin(true);
    const r = await asignarSinContenedor();
    setAsignandoSin(false);
    if (!r.ok) { showToast(r.msg || "No se pudieron asignar", false); return; }
    setSinContenedor([]);
    showToast(`${r.personas} persona(s) asignada(s) al contenedor`);
  };

  const informe = async (sesion) => buildInformeContenedor({
    sesion, numContenedor: contenedorActivo?.numContenedor || `#${sesionActiva.contenedorId}`,
    eventos, ajustes, nombreDe, docDe, reglas: reglasSesion,
    administrativos: empleados.filter(e => e.administrativo).map(e => e.num),
    correcciones: (await cargarCorrecciones([sesion.id])).correcciones,
  });
  const onVerVistaPrevia = async () => {
    const html = await informe(sesionActiva);
    verPrevia(html, `Vista_previa_Contenedor_${contenedorActivo?.numContenedor || sesionActiva.contenedorId}.html`);
  };

  const onCerrarSesion = async () => {
    const sinSalida = miembrosActivos.filter(num => { const evs = eventos.filter(e => e.empNum === num); return evs.length && evs[evs.length - 1].tipo === "entrada"; });
    if (!window.confirm(`¿Cerrar este proceso y ver el informe final?`
      + (esSinNumero(contenedorActivo?.numContenedor) ? `\n\n⚠️ El proceso todavía no tiene número de contenedor. Lo ideal es asignarlo antes de cerrar (paso 1). Si cierras así, después se lo pones desde el módulo Contenedores.` : "")
      + (sinSalida.length ? `\n\n⚠️ ${sinSalida.length} persona(s) siguen adentro sin marcar salida: ${sinSalida.map(nombreDe).join(", ")}. Si cierras así, ese tramo no cuenta en sus horas (queda como observación). Lo ideal es que marquen salida primero.` : "")
      + `\n\nEl personal temporal que participó quedará inactivo y podrás reactivarlo luego desde Personal.`)) return;
    const html = await informe({ ...sesionActiva, activa: false, cerradaEn: new Date().toISOString() });
    verPrevia(html, `Informe_Contenedor_${contenedorActivo?.numContenedor || sesionActiva.contenedorId}.html`);
    const r = await cerrarSesion();
    if (r.ok) showToast("Proceso cerrado");
  };

  const onAsignar = async () => {
    if (!asignarNum) { showToast("Busca y selecciona una persona", false); return; }
    await asignarPersona(asignarNum);
    setAsignarNum("");
  };

  const onRegistroRapido = async () => {
    const r = await registrarTemporal({ nombre: nombreTemp, num: docTemp, doc: "CC Nacional" });
    if (!r.ok) { showToast(r.msg || "No se pudo registrar", false); return; }
    await asignarPersona(docTemp.trim());
    showToast(`${r.nombre} registrado`);
    const html = await buildTirillaEmpleado({ nombre: r.nombre, num: docTemp.trim(), tipo: "TEMP", contenedor: contenedorActivo?.numContenedor, fecha: sesionActiva?.fecha });
    verPrevia(html, `QR_${r.nombre.replace(/\s+/g,"_")}.html`);
    setNombreTemp(""); setDocTemp("");
  };

  const onGenerarQR = async (emp) => {
    const html = await buildTirillaEmpleado({ nombre: emp.nombre, num: emp.num, tipo: emp.esTemporal ? "TEMP" : "FIJO", contenedor: contenedorActivo?.numContenedor, fecha: sesionActiva?.fecha });
    verPrevia(html, `QR_${emp.nombre.replace(/\s+/g,"_")}.html`);
  };

  const onCompartirWhatsApp = async (emp) => {
    const r = await compartirQR({ emp, tipo: emp.esTemporal ? "TEMP" : "FIJO", contenedor: contenedorActivo?.numContenedor, fecha: sesionActiva?.fecha });
    if (!r.ok) showToast(r.msg, false);
  };

  const onFoto = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSubiendoFoto(true);
    try {
      const dataUrl = await comprimirImagen(file);
      await subirFoto(dataUrl);
    } finally {
      setSubiendoFoto(false);
      e.target.value = "";
    }
  };

  const onAgregarAjuste = async () => {
    if (!ajusteConcepto.trim() || !ajusteMonto) { showToast("Falta el concepto o el monto", false); return; }
    const ok = await agregarAjuste({
      contenedorId: sesionActiva.contenedorId,
      empNum: ajusteEmpNum || null,
      concepto: ajusteConcepto.trim(),
      monto: Number(ajusteMonto),
    });
    if (ok) { setAjusteConcepto(""); setAjusteMonto(""); setAjusteEmpNum(""); }
  };

  const contenedorActivo = sesionActiva ? procesos.find(p => p.id === sesionActiva.contenedorId) : null;
  const grupoActivo       = sesionActiva ? grupos.find(g => g.id === sesionActiva.grupoTrabajoId) : null;
  // Asistieron = quienes marcaron entrada en ESTE proceso. (El grupo del
  // contenedor acumula a los de días anteriores si se procesa varios días.)
  const miembrosActivos   = sesionActiva ? Array.from(new Set(
    eventos.filter(e => e.sesionId === sesionActiva.id && e.tipo === "entrada").map(e => e.empNum)
  )) : [];
  const personasContenedor = sesionActiva ? Array.from(new Set([...sesionActiva.asignados, ...miembrosActivos])) : [];

  const nombreDe = (num) => empleados.find(e => e.num === num)?.nombre || num;
  const docDe    = (num) => empleados.find(e => e.num === num)?.num || num;

  // Elegir un contenedor existente o crear uno (también uno provisional).
  const selectorContenedor = !mostrarNuevo ? (
    <>
      <div style={lbl}>Contenedor</div>
      <CustomSelect value={contenedorSel} onChange={e => setContenedorSel(e.target.value)} style={{ ...inp, marginBottom:8 }}>
        <option value="" style={{background:"#1a1a2e"}}>{sesionActiva ? "Selecciona un contenedor..." : "Sin número todavía (lo asigno después)"}</option>
        {procesos.filter(p => !esSinNumero(p.numContenedor)).slice(0, 60).map(p => (
          <option key={p.id} value={p.id} style={{background:"#1a1a2e"}}>
            {p.numContenedor || `#${p.id}`} — {p.fecha} — {p.estado}
          </option>
        ))}
      </CustomSelect>
      <button onClick={() => setMostrarNuevo(true)} style={{ ...btnSecundario, marginBottom:12 }}>+ Nuevo contenedor de hoy</button>
    </>
  ) : (
    <div style={{ marginBottom:12 }}>
      <div style={lbl}>Número de contenedor</div>
      <input value={numNuevo} onChange={e => setNumNuevo(e.target.value)} placeholder="Ej. TCLU1234567 o PROVISIONAL" style={{ ...inp, marginBottom:8 }} />
      <div style={lbl}>Fecha</div>
      <input type="date" value={fechaNuevo} onChange={e => setFechaNuevo(e.target.value)} style={{ ...inp, marginBottom:8 }} />
      <div style={{ display:"flex", gap:8 }}>
        <button onClick={crearContenedorRapido} style={btnPrimario(false,false)}>Crear</button>
        <button onClick={() => setMostrarNuevo(false)} style={btnSecundario}>Cancelar</button>
      </div>
    </div>
  );

  // ── Paso 1: abrir el proceso (o, si ya está abierto, su estado) ──
  if (seccion === "inicio") {
    if (!sesionActiva) return (
      <div style={card}>
        <PasoTitulo n={1} titulo="Abrir el proceso del contenedor"
          sub="Elige el contenedor de hoy. ¿Todavía no tienes el número? Abre el proceso sin elegir nada y lo asignas después." />
        {selectorContenedor}
        <div style={{ display:"flex", gap:8, marginBottom:10, flexWrap:"wrap" }}>
          <div style={{ flex:"1 1 120px" }}>
            <div style={lbl}>Turno</div>
            <CustomSelect value={turnoSel} onChange={e => setTurnoSel(e.target.value)} style={inp}>
              {["Día","Noche"].map(t => <option key={t} style={{background:"#1a1a2e"}}>{t}</option>)}
            </CustomSelect>
          </div>
          <div style={{ flex:"1 1 160px" }}>
            <div style={lbl}>Valor del contenedor (por persona)</div>
            <input type="number" value={valorBaseInput ?? String(valorPorDefecto)} onChange={e => setValorBaseInput(e.target.value)} style={inp} />
          </div>
        </div>
        <button onClick={onAbrirSesion} disabled={abriendo} style={{ ...btnPrimario(false, abriendo), width:"100%", padding:"11px", fontSize:13 }}>
          {abriendo ? "Abriendo…" : contenedorSel ? "▶ Abrir proceso" : "▶ Abrir proceso sin número (lo asigno después)"}
        </button>
      </div>
    );
    return (
      <div style={{ ...card, border:"1px solid rgba(0,201,167,0.35)", background:"rgba(0,201,167,0.06)" }}>
        <PasoTitulo n={1} hecho titulo="Proceso abierto" />
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, flexWrap:"wrap" }}>
          <div>
            <div style={{ fontSize:16, fontWeight:800, color:"#00C9A7" }}>📦 {contenedorActivo?.numContenedor || `#${sesionActiva.contenedorId}`} · {sesionActiva.turno}</div>
            <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)" }}>{fmtCOP(sesionActiva.valorBase)} por persona · abierto por {sesionActiva.abiertaPor || "—"}</div>
          </div>
          {!editandoCont && !esSinNumero(contenedorActivo?.numContenedor) && <button onClick={abrirEdicionContenedor} style={btnSecundario}>✏️ Cambiar contenedor</button>}
        </div>

        {esSinNumero(contenedorActivo?.numContenedor) && (
          <div style={{ marginTop:12, padding:12, borderRadius:10, background:"rgba(245,158,11,0.1)", border:"1px solid rgba(245,158,11,0.45)" }}>
            <div style={{ fontSize:13, fontWeight:800, color:"#fbbf24", marginBottom:4 }}>⚠️ Falta el número de contenedor</div>
            <div style={{ fontSize:11, color:"rgba(255,255,255,0.6)", marginBottom:10 }}>La gente puede seguir marcando. Cuando tengas el número, asígnalo aquí: todo lo marcado pasa a ese contenedor.</div>
            <div style={{ display:"flex", gap:6, marginBottom:10 }}>
              {[["escribir","✍️ Escribir el número"],["elegir","📋 Elegir de los ya creados"]].map(([id, t]) => (
                <button key={id} onClick={() => setModoAsignar(id)} style={{ flex:1, background: modoAsignar === id ? "rgba(245,158,11,0.25)" : "rgba(255,255,255,0.05)", border:`1px solid ${modoAsignar === id ? "rgba(245,158,11,0.6)" : "rgba(255,255,255,0.12)"}`, borderRadius:8, padding:"7px 6px", fontSize:12, fontWeight:700, color: modoAsignar === id ? "#fde68a" : "rgba(255,255,255,0.6)", cursor:"pointer" }}>{t}</button>
              ))}
            </div>
            <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
              {modoAsignar === "escribir" ? (
                <input value={numReal} onChange={e => setNumReal(e.target.value)} onKeyDown={e => e.key === "Enter" && onAsignarNumero()} placeholder="Ej. TCLU1234567" style={{ ...inp, flex:"1 1 180px", width:"auto", textTransform:"uppercase" }} />
              ) : (
                <SearchableSelect value={existenteSel} onChange={e => setExistenteSel(e.target.value)} placeholder="Buscar contenedor..." style={{ ...inp, flex:"1 1 180px", width:"auto" }}>
                  <option value="">Buscar contenedor...</option>
                  {procesos.filter(p => !esSinNumero(p.numContenedor) && p.id !== sesionActiva.contenedorId).slice(0, 80).map(p => (
                    <option key={p.id} value={p.id}>{p.numContenedor || `#${p.id}`} — {p.fecha} — {p.estado}</option>
                  ))}
                </SearchableSelect>
              )}
              <button onClick={onAsignarNumero} disabled={asignandoNum} style={btnPrimario(false, asignandoNum)}>{asignandoNum ? "Guardando…" : "Asignar"}</button>
            </div>
          </div>
        )}

        {editandoCont && (
          <div style={{ marginTop:12, paddingTop:12, borderTop:"1px solid rgba(255,255,255,0.1)" }}>
            <div style={{ fontSize:12, fontWeight:800, color:"#c4b5fd", marginBottom:6 }}>✏️ Cambiar el contenedor de este proceso</div>
            <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", marginBottom:10 }}>Elige el contenedor correcto o crea uno nuevo. Quienes ya marcaron, los ajustes y el pago pasan al nuevo contenedor.</div>
            {selectorContenedor}
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={onCambiarContenedor} disabled={guardandoCont || mostrarNuevo} style={{ ...btnPrimario(false, guardandoCont), opacity: mostrarNuevo ? 0.5 : 1 }}>{guardandoCont ? "Guardando…" : "Guardar cambio"}</button>
              <button onClick={() => { setEditandoCont(false); setMostrarNuevo(false); }} style={btnSecundario}>Cancelar</button>
            </div>
          </div>
        )}

        {sinContenedor.length > 0 && (
          <div style={{ marginTop:12, padding:10, borderRadius:10, background:"rgba(132,94,247,0.1)", border:"1px solid rgba(132,94,247,0.35)", display:"flex", alignItems:"center", gap:10, flexWrap:"wrap" }}>
            <div style={{ flex:"1 1 220px", fontSize:12, color:"rgba(255,255,255,0.8)" }}>
              📎 Hoy marcaron <strong style={{ color:"white" }}>{new Set(sinContenedor.map(e => e.empNum)).size} persona(s)</strong> antes de abrir el proceso.
            </div>
            <button onClick={onAsignarSinContenedor} disabled={asignandoSin} style={btnPrimario(false, asignandoSin)}>
              {asignandoSin ? "Asignando…" : `Pasarlas a ${contenedorActivo?.numContenedor || "este contenedor"}`}
            </button>
          </div>
        )}
      </div>
    );
  }

  // ── Pasos 3 y 4: solo con un proceso abierto ──
  if (!sesionActiva) return null;
  // Estimado en vivo (mismo cálculo del informe): quien se fue antes que el grupo ya sale "por horas".
  // Los administrativos no se liquidan por contenedor (ni cuentan como jornada del grupo).
  const esAdm = new Set(empleados.filter(e => e.administrativo).map(e => e.num));
  const liqVivo = liquidarContenedor({ sesion: sesionActiva, eventos: eventos.filter(e => !esAdm.has(e.empNum)), ajustes, reglas: reglasSesion });
  const totalPago = liqVivo.total;

  return (
    <>
      {corrigiendo && (
        <CorregirMarcaciones
          sesion={sesionActiva} numContenedor={contenedorActivo?.numContenedor || `#${sesionActiva.contenedorId}`}
          eventos={eventos} empleados={empleados} nombreDe={nombreDe} showToast={showToast}
          onCambio={asisQR.recargarEventos} onClose={() => setCorrigiendo(false)}
        />
      )}
      <div style={card}>
        <PasoTitulo n={3} titulo="Revisar quién vino"
          sub="Quien marca con su cara aparece aquí solo. Agrega a alguien a mano solo si no tiene rostro registrado (marca con QR)." />

        {personasContenedor.length === 0 ? (
          <div style={{ fontSize:11, color:"rgba(255,255,255,0.45)", textAlign:"center", padding:"14px 10px", background:"rgba(255,255,255,0.03)", borderRadius:8, marginBottom:10 }}>
            Todavía nadie ha marcado en este proceso.
          </div>
        ) : (
          <div style={{ display:"flex", flexDirection:"column", gap:6, maxHeight:320, overflowY:"auto", marginBottom:10 }}>
            {[...personasContenedor].sort((a, b) => esAdm.has(a) - esAdm.has(b)).map(num => {
              const emp = empleados.find(e => e.num === num);
              const asistio = miembrosActivos.includes(num);
              const propios = eventos.filter(ev => ev.empNum === num);
              const ultimo = propios[propios.length - 1];
              let estadoTexto, estadoColor;
              if (!ultimo) { estadoTexto = "⏳ Agregado a mano, todavía no marca"; estadoColor = "rgba(255,255,255,0.4)"; }
              else if (ultimo.tipo === "entrada") { estadoTexto = `🟢 Adentro desde ${new Date(ultimo.hora).toLocaleTimeString("es-CO",{hour:"2-digit",minute:"2-digit"})}`; estadoColor = "#00C9A7"; }
              else { estadoTexto = `🔴 Salió a las ${new Date(ultimo.hora).toLocaleTimeString("es-CO",{hour:"2-digit",minute:"2-digit"})}`; estadoColor = "#FF6B6B"; }
              const vueltas = propios.filter(ev => ev.tipo === "entrada").length;
              const liqP = liqVivo.personas.find(h => h.num === num);
              return (
                <div key={num} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", flexWrap:"wrap", gap:8, fontSize:12, color:"white", background:"rgba(255,255,255,0.04)", borderRadius:8, padding:"9px 10px" }}>
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontWeight:700 }}>
                      {nombreDe(num)}
                      {esAdm.has(num) && <span style={{ fontSize:9, background:"rgba(99,102,241,0.2)", color:"#a5b4fc", borderRadius:5, padding:"2px 6px", fontWeight:700, marginLeft:6 }}>👔 ADMINISTRATIVO · no se liquida</span>}
                    </div>
                    <div style={{ fontSize:10, color: estadoColor, fontWeight:700 }}>
                      {estadoTexto}{vueltas > 1 ? ` · ${vueltas}ª entrada` : ""}
                    </div>
                    {liqP && (liqP.ms + liqP.enCursoMs) > 0 && (
                      <div style={{ fontSize:10.5, color:"#93c5fd", fontWeight:700, marginTop:2 }} title="Horas que lleva × valor hora">
                        💰 Va ganando {fmtCOP(liqP.vaGanando)} · {horasFmt(liqP.ms + liqP.enCursoMs)}{liqP.parcial ? " · por horas" : ""}
                      </div>
                    )}
                  </div>
                  <div style={{ display:"flex", gap:6, flexShrink:0, flexWrap:"wrap" }}>
                    {emp && !asistio && <button onClick={() => onGenerarQR(emp)} style={{ ...btnSecundario, padding:"5px 9px", fontSize:11 }}>📇 QR</button>}
                    {emp && !asistio && <button onClick={() => onCompartirWhatsApp(emp)} style={{ background:"rgba(37,211,102,0.15)", border:"1px solid rgba(37,211,102,0.4)", borderRadius:8, color:"#4ade80", padding:"5px 9px", fontSize:11, fontWeight:700, cursor:"pointer" }}>💬 Enviar QR</button>}
                    {!asistio && <button onClick={() => quitarAsignado(num)} title="Quitar de la lista" style={{ ...btnTablaEliminar, padding:"5px 9px" }}>✕</button>}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <details style={{ background:"rgba(255,255,255,0.03)", borderRadius:8, padding:"8px 10px", marginBottom:8 }}>
          <summary style={{ fontSize:12, fontWeight:700, color:"#c4b5fd", cursor:"pointer" }}>➕ Agregar a alguien a mano (sin rostro registrado)</summary>
          <div style={{ marginTop:10 }}>
            <div style={{ display:"flex", gap:8, marginBottom:8, flexWrap:"wrap" }}>
              <SearchableSelect value={asignarNum} onChange={e => setAsignarNum(e.target.value)} placeholder="Buscar en Personal..." style={{ ...inp, flex:"1 1 200px" }}>
                <option value="">Buscar en Personal...</option>
                {empleados.filter(e => !e.esTemporal && !e.fueraDeLista && !personasContenedor.includes(e.num)).map(e => <option key={e.num} value={e.num}>{e.nombre}</option>)}
              </SearchableSelect>
              <button onClick={onAsignar} style={btnSecundario}>Agregar</button>
            </div>
            <div style={{ fontSize:10, color:"rgba(255,255,255,0.45)", marginBottom:6 }}>¿No está en Personal? Regístralo rápido (queda como temporal):</div>
            <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
              <input value={nombreTemp} onChange={e => setNombreTemp(e.target.value)} placeholder="Nombre" style={{ ...inp, flex:"2 1 140px" }} />
              <input value={docTemp} onChange={e => setDocTemp(e.target.value)} placeholder="Documento" style={{ ...inp, flex:"1 1 100px" }} />
              <button onClick={onRegistroRapido} style={btnSecundario}>Registrar</button>
            </div>
          </div>
        </details>

        <details style={{ background:"rgba(255,255,255,0.03)", borderRadius:8, padding:"8px 10px", marginBottom:8 }}>
          <summary style={{ fontSize:12, fontWeight:700, color:"#c4b5fd", cursor:"pointer" }}>💵 Ajustes de pago {ajustes.length > 0 && `(${ajustes.length})`}</summary>
          <div style={{ marginTop:10 }}>
            <div style={{ display:"flex", gap:8, marginBottom:8, flexWrap:"wrap" }}>
              <CustomSelect value={ajusteEmpNum} onChange={e => setAjusteEmpNum(e.target.value)} style={{ ...inp, flex:"1 1 160px" }}>
                <option value="" style={{background:"#1a1a2e"}}>General (se reparte entre todos)</option>
                {miembrosActivos.map(num => <option key={num} value={num} style={{background:"#1a1a2e"}}>{nombreDe(num)}</option>)}
              </CustomSelect>
              <input value={ajusteConcepto} onChange={e => setAjusteConcepto(e.target.value)} placeholder="Concepto (ej. bono, descuento)" style={{ ...inp, flex:"1 1 160px" }} />
              <input type="number" value={ajusteMonto} onChange={e => setAjusteMonto(e.target.value)} placeholder="Monto (+/-)" style={{ ...inp, flex:"0 1 120px" }} />
              <button onClick={onAgregarAjuste} style={btnSecundario}>Agregar</button>
            </div>
            {ajustes.map(a => (
              <div key={a.id} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", fontSize:11, background:"rgba(255,255,255,0.04)", borderRadius:7, padding:"6px 10px", marginTop:5 }}>
                <span style={{ color:"white" }}>{a.concepto} <span style={{ color:"rgba(255,255,255,0.4)" }}>({a.empNum ? nombreDe(a.empNum) : "General"})</span></span>
                <span style={{ display:"flex", alignItems:"center", gap:8 }}>
                  <span style={{ color: a.monto >= 0 ? "#00C9A7" : "#FF6B6B", fontWeight:700 }}>{a.monto >= 0 ? "+" : ""}{fmtCOP(a.monto)}</span>
                  <button onClick={() => eliminarAjuste(a.id)} style={{ ...btnTablaEliminar, padding:"2px 7px" }}>✕</button>
                </span>
              </div>
            ))}
          </div>
        </details>

        <details style={{ background:"rgba(255,255,255,0.03)", borderRadius:8, padding:"8px 10px" }}>
          <summary style={{ fontSize:12, fontWeight:700, color:"#c4b5fd", cursor:"pointer" }}>📷 Foto de evidencia del grupo {sesionActiva.fotos.length > 0 && `(${sesionActiva.fotos.length})`}</summary>
          <div style={{ marginTop:10 }}>
            <input type="file" accept="image/*" capture="environment" onChange={onFoto} disabled={subiendoFoto} style={{ fontSize:11, color:"rgba(255,255,255,0.6)", marginBottom:10 }} />
            {sesionActiva.fotos.length > 0 && (
              <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
                {sesionActiva.fotos.map((f, i) => (
                  <img key={i} src={f} alt={`Evidencia ${i+1}`} style={{ width:70, height:70, objectFit:"cover", borderRadius:8, border:"1px solid rgba(255,255,255,0.15)" }} />
                ))}
              </div>
            )}
          </div>
        </details>
      </div>

      <div style={card}>
        <PasoTitulo n={4} titulo="Cerrar el proceso"
          sub="Al terminar el contenedor: revisa horas y observaciones y cierra el proceso (ahí sale el informe). El pago, con las horas extra, se liquida cada semana en 💰 Liquidación semanal." />
        {liqVivo.personas.length > 0 && (
          <>
            <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", marginBottom:8 }}>
              {liqVivo.personas.length} persona(s) · {fmtCOP(sesionActiva.valorBase)} por contenedor completo{liqVivo.parciales > 0 && <> · {liqVivo.parciales} por horas</>}
            </div>
            <div style={{ display:"flex", flexDirection:"column", gap:4, marginBottom:10 }}>
              {liqVivo.personas.map(h => (
                <div key={h.num} style={{ display:"flex", justifyContent:"space-between", gap:8, fontSize:12, color:"white" }}>
                  <span>{nombreDe(h.num)}{h.obs.length > 0 && <span title={h.obs.join("\n")} style={{ color:"#fbbf24" }}> ⚠️</span>}</span>
                  <span style={{ color:"rgba(255,255,255,0.55)", marginLeft:"auto" }}>{horasFmt(h.ms + h.enCursoMs)}{h.sigueAdentro ? " ⏱" : ""}{h.parcial && <span style={{ color:"#fbbf24" }}> · por horas</span>}</span>
                  {h.sigueAdentro && <span style={{ color:"#93c5fd", minWidth:110, textAlign:"right" }} title="Horas que lleva × valor hora">va {fmtCOP(h.vaGanando)}</span>}
                  <span style={{ fontWeight:700, minWidth:90, textAlign:"right" }} title="Si termina con el grupo">{fmtCOP(h.total)}</span>
                </div>
              ))}
            </div>
            <div style={{ display:"flex", justifyContent:"space-between", fontSize:13, fontWeight:800, color:"#00C9A7", borderTop:"1px solid rgba(255,255,255,0.1)", paddingTop:8, marginBottom:12 }}>
              <span>Total del contenedor</span>
              <span>{fmtCOP(totalPago)}</span>
            </div>
          </>
        )}
        <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
          <button onClick={() => setCorrigiendo(true)} style={{ ...btnSecundario, textAlign:"left" }}>✏️ Corregir marcaciones (alguien olvidó marcar o marcó doble)</button>
          <button onClick={onVerVistaPrevia} style={{ ...btnSecundario, textAlign:"left" }}>👁 Ver el informe antes de cerrar</button>
          <button onClick={onCerrarSesion} style={{ ...btnPrimario(false,false), padding:"11px", fontSize:13 }}>🏁 Cerrar el proceso y ver el informe final</button>
        </div>
      </div>
    </>
  );
}
