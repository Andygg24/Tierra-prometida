import { useState, useMemo, useRef } from "react";
import FirmaPad from "./FirmaPad.jsx";
import LimonLoader from "./LimonLoader.jsx";
import { btnSecundario, btnPrimario, btnTablaEditar, btnTablaEliminar } from "./buttonStyles.js";
import { useControlCanastillas, totalMov, efectoSaldo, claveProveedor } from "../hooks/useControlCanastillas.js";
import { registrarActividad } from "../hooks/useActividad.js";
import { fechaLocalISO } from "../utils/dates.js";
import { PREDIOS } from "../reportes/informesProceso.js";

// ── Control de Canastillas ────────────────────────────────────────────────
// Formato "CONTROL INGRESO Y SALIDA DE CANASTILLAS" (Moldes/ENTREGA Y
// RECEPCIÓN DE CANASTILLAS.pdf): entrega de canastillas a proveedor y recibo
// de canastillas del proveedor. Se lleva por cantidad y por proveedor.
// Saldo = saldo inicial + entregas − recibos (lo que el proveedor tiene de TP).
// Independiente del módulo de canastillas con QR de Inventario.

const TIPOS = {
  entrega:       { label: "Entrega a proveedor",  corto: "Entrega",       icon: "⬆️", color: "#845EF7", titulo: "ENTREGA DE CANASTILLAS A PROVEEDOR", persona: "Nombre de quien entrega" },
  recibo:        { label: "Recibo del proveedor", corto: "Recibo",        icon: "⬇️", color: "#00C9A7", titulo: "RECIBO DE CANASTILLAS A PROVEEDOR",  persona: "Nombre de quien recibe" },
  saldo_inicial: { label: "Saldo inicial",        corto: "Saldo inicial", icon: "🧾", color: "#6366F1", titulo: "SALDO INICIAL DE CANASTILLAS",       persona: "" },
};

const horaActual = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const formVacio = (tipo = "entrega") => ({
  tipo, fecha: fechaLocalISO(), hora: tipo === "saldo_inicial" ? "" : horaActual(),
  proveedor: "", persona: "", placa: "", cantBuenEstado: "", cantDanadas: "",
  observaciones: "", firmaRecibe: "", firmaEntrega: "",
});

const nombreUsuarioSesion = () => {
  try { return JSON.parse(localStorage.getItem("tp_session"))?.nombre || ""; } catch { return ""; }
};

const n = (v) => Number(v || 0).toLocaleString("es-CO");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtFecha = (iso) => { if (!iso) return "—"; const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; };
const ordenAsc = (a, b) => (a.fecha || "").localeCompare(b.fecha || "") || (a.hora || "").localeCompare(b.hora || "") || (a.id - b.id);

async function cargarLogoBase64() {
  try {
    const res  = await fetch("/logo-tp.png");
    const blob = await res.blob();
    return await new Promise(resolve => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.readAsDataURL(blob);
    });
  } catch { return ""; }
}

const CSS_BASE = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Segoe UI',Arial,sans-serif;background:#f3f5f3;color:#1a1a1a}
.sheet{max-width:820px;margin:0 auto;background:#fff;padding:34px 40px 30px}
.head{display:flex;justify-content:space-between;align-items:center;margin-bottom:22px}
.head img{height:58px}
.head h1{font-size:15px;font-weight:800;letter-spacing:0.3px}
.head .sub{font-size:10.5px;color:#666;margin-top:3px}
.bar{background:#d9f2d0;text-align:center;font-weight:800;font-size:12px;padding:5px;margin:14px 0 12px;letter-spacing:0.3px}
.row{display:flex;align-items:flex-end;gap:14px;min-height:34px;margin-bottom:6px}
.row .l{width:220px;flex-shrink:0;font-weight:800;font-size:11.5px;padding-bottom:4px}
.row .v{flex:1;border-bottom:1.5px solid #222;font-size:12.5px;padding:0 4px 4px;min-height:22px}
.boxes{display:flex;flex:1;align-items:stretch}
.box{border:1px solid #222;min-width:84px;padding:4px 8px;text-align:center;font-size:12.5px}
.box small{display:block;font-size:8.5px;color:#888;text-transform:uppercase}
.box.big{min-width:120px;font-size:18px;font-weight:800}
.firmas{display:flex;justify-content:space-between;gap:40px;margin-top:40px}
.firma{flex:1;max-width:280px}
.firma .img{height:80px;display:flex;align-items:flex-end;justify-content:center}
.firma .img img{max-height:80px;max-width:100%}
.firma .line{border-top:1.5px solid #222;padding-top:5px;font-size:10.5px}
.saldo{margin-top:18px;border:1.5px solid #845EF7;border-radius:8px;padding:10px 14px;display:flex;justify-content:space-between;font-size:12px}
.saldo b{color:#845EF7;font-size:15px}
.meta{margin-top:26px;font-size:9.5px;color:#888;text-align:right}
table{width:100%;border-collapse:collapse;font-size:11px;margin-top:8px}
th{background:#d9f2d0;text-align:left;padding:6px;font-size:10px;text-transform:uppercase}
td{padding:6px;border-bottom:1px solid #e5e5e5}
td.r,th.r{text-align:right}
.cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:6px 0 10px}
.card{border:1px solid #dfe8df;border-radius:10px;padding:10px;text-align:center}
.card .v{font-size:18px;font-weight:800}
.card .k{font-size:9px;color:#666;text-transform:uppercase;margin-top:3px}
@media print{body{background:#fff}.sheet{padding:0}@page{size:A4;margin:12mm}}
`;

function htmlFormato(mov, saldoDespues, logo) {
  const t = TIPOS[mov.tipo];
  const [y, mm, d] = (mov.fecha || "--").split("-");
  const firmaImg = (src) => src ? `<img src="${src}" />` : "";
  const cuerpo = mov.tipo === "saldo_inicial" ? `
    <div class="row"><div class="l">FECHA</div><div class="boxes"><div class="box"><small>Día</small>${esc(d)}</div><div class="box"><small>Mes</small>${esc(mm)}</div><div class="box"><small>Año</small>${esc(y)}</div></div></div>
    <div class="row"><div class="l">NOMBRE DE PROVEEDOR</div><div class="v">${esc(mov.proveedor)}</div></div>
    <div class="row"><div class="l">CANTIDAD DE CANASTILLAS</div><div class="boxes"><div class="box big">${n(totalMov(mov))}</div></div></div>
    <div class="row"><div class="l">OBSERVACIONES</div><div class="v">${esc(mov.observaciones)}</div></div>
  ` : `
    <div class="row"><div class="l">FECHA</div><div class="boxes"><div class="box"><small>Día</small>${esc(d)}</div><div class="box"><small>Mes</small>${esc(mm)}</div><div class="box"><small>Año</small>${esc(y)}</div><div style="font-weight:800;font-size:11.5px;padding:0 10px;align-self:center">HORA</div><div class="box">${esc(mov.hora) || "&nbsp;"}</div></div></div>
    <div class="row"><div class="l">NOMBRE DE PROVEEDOR</div><div class="v">${esc(mov.proveedor)}</div></div>
    <div class="row"><div class="l">${esc(t.persona.toUpperCase())}</div><div class="v">${esc(mov.persona)}</div></div>
    <div class="row"><div class="l">PLACA VEHÍCULO</div><div class="v">${esc(mov.placa)}</div></div>
    <div class="row"><div class="l">CANTIDAD DE CANASTILLAS</div><div class="boxes"><div class="box big">${n(totalMov(mov))}</div></div></div>
    <div class="row"><div class="l">ESTADO</div><div class="boxes"><div class="box"><small>Dañada</small>${n(mov.cantDanadas)}</div><div class="box"><small>Buen estado</small>${n(mov.cantBuenEstado)}</div></div></div>
    <div class="row"><div class="l">OBSERVACIONES</div><div class="v">${esc(mov.observaciones)}</div></div>
    <div class="firmas">
      <div class="firma"><div class="img">${firmaImg(mov.firmaRecibe)}</div><div class="line">FIRMA QUIEN RECIBE</div></div>
      <div class="firma"><div class="img">${firmaImg(mov.firmaEntrega)}</div><div class="line">FIRMA QUIEN ENTREGA</div></div>
    </div>
  `;
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(t.titulo)} — ${esc(mov.proveedor)}</title><style>${CSS_BASE}</style></head><body><div class="sheet">
    <div class="head"><div><h1>CONTROL INGRESO Y SALIDA DE CANASTILLAS</h1><div class="sub">Tierra Prometida</div></div>${logo ? `<img src="${logo}" />` : ""}</div>
    <div class="bar">${esc(t.titulo)}</div>
    ${cuerpo}
    <div class="saldo"><span>Saldo de canastillas de <b style="font-size:12px;color:#1a1a1a">${esc(mov.proveedor)}</b> después de este movimiento</span><b>${n(saldoDespues)}</b></div>
    <div class="meta">${mov.registradoPor ? `Registrado por ${esc(mov.registradoPor)}` : ""}</div>
  </div></body></html>`;
}

function htmlEstadoCuenta(prov, movsAsc, logo) {
  let saldo = 0;
  const filas = movsAsc.map(m => {
    saldo += efectoSaldo(m);
    const t = TIPOS[m.tipo];
    const entra = m.tipo === "recibo" ? n(totalMov(m)) : "";
    const sale  = m.tipo !== "recibo" ? n(totalMov(m)) : "";
    return `<tr><td>${fmtFecha(m.fecha)} ${esc(m.hora)}</td><td>${esc(t.corto)}</td><td>${esc(m.persona) || "—"}</td><td>${esc(m.placa) || "—"}</td><td class="r">${sale}</td><td class="r">${entra}</td><td class="r">${m.cantDanadas ? n(m.cantDanadas) : ""}</td><td class="r"><b>${n(saldo)}</b></td></tr>`;
  }).join("");
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Estado de canastillas — ${esc(prov.nombre)}</title><style>${CSS_BASE}</style></head><body><div class="sheet">
    <div class="head"><div><h1>ESTADO DE CUENTA DE CANASTILLAS</h1><div class="sub">${esc(prov.nombre)} · generado ${fmtFecha(fechaLocalISO())}</div></div>${logo ? `<img src="${logo}" />` : ""}</div>
    <div class="cards">
      <div class="card"><div class="v">${n(prov.inicial)}</div><div class="k">Saldo inicial</div></div>
      <div class="card"><div class="v" style="color:#845EF7">${n(prov.entregadas)}</div><div class="k">Entregadas</div></div>
      <div class="card"><div class="v" style="color:#00a589">${n(prov.recibidas)}</div><div class="k">Recibidas</div></div>
      <div class="card"><div class="v">${n(prov.saldo)}</div><div class="k">Saldo actual</div></div>
    </div>
    <div class="bar">MOVIMIENTOS</div>
    <table><thead><tr><th>Fecha</th><th>Tipo</th><th>Entrega / recibe</th><th>Placa</th><th class="r">Entregadas</th><th class="r">Recibidas</th><th class="r">Dañadas</th><th class="r">Saldo</th></tr></thead>
    <tbody>${filas || `<tr><td colspan="8" style="text-align:center;color:#888">Sin movimientos</td></tr>`}</tbody></table>
  </div></body></html>`;
}

export default function ControlCanastillasTab({ m, inp, lbl }) {
  const { movimientos, loading, errorCarga, guardarMovimiento, eliminarMovimiento, obtenerMovimientoCompleto } = useControlCanastillas();

  const [form, setForm]           = useState(() => formVacio());
  const [editId, setEditId]       = useState(null);
  const [firmasKey, setFirmasKey] = useState(0); // remonta los FirmaPad al limpiar/cargar
  const [guardando, setGuardando] = useState(false);
  const [guardadoOk, setGuardadoOk] = useState(false);
  const [filtroProv, setFiltroProv] = useState("");
  const [filtroTipo, setFiltroTipo] = useState("");
  const [busqSaldo, setBusqSaldo]   = useState("");
  const [preview, setPreview]       = useState(null);
  const iframeRef = useRef(null);
  const formRef   = useRef(null);

  const setCampo = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // ── Saldos por proveedor + saldo después de cada movimiento ──
  const { proveedores, saldoDespuesDe } = useMemo(() => {
    const mapa = new Map();
    const despues = new Map();
    [...movimientos].sort(ordenAsc).forEach(mv => {
      const k = claveProveedor(mv.proveedor);
      if (!mapa.has(k)) mapa.set(k, { clave: k, nombre: mv.proveedor.trim(), inicial: 0, entregadas: 0, recibidas: 0, danadasRecibidas: 0, saldo: 0, ultimo: "", movs: 0 });
      const p = mapa.get(k);
      p.nombre = mv.proveedor.trim(); // la escritura más reciente
      p.movs++;
      if (mv.tipo === "saldo_inicial") p.inicial += totalMov(mv);
      else if (mv.tipo === "entrega") p.entregadas += totalMov(mv);
      else { p.recibidas += totalMov(mv); p.danadasRecibidas += mv.cantDanadas; }
      p.saldo += efectoSaldo(mv);
      if (mv.tipo !== "saldo_inicial") p.ultimo = mv.fecha;
      despues.set(mv.id, p.saldo);
    });
    return { proveedores: [...mapa.values()].sort((a, b) => b.saldo - a.saldo || a.nombre.localeCompare(b.nombre)), saldoDespuesDe: despues };
  }, [movimientos]);

  const sugerenciasProveedor = useMemo(() => {
    const set = new Map();
    proveedores.forEach(p => set.set(p.clave, p.nombre));
    PREDIOS.forEach(p => { const k = claveProveedor(p.nombre); if (!set.has(k)) set.set(k, p.nombre); });
    return [...set.values()].sort((a, b) => a.localeCompare(b));
  }, [proveedores]);

  const provForm = proveedores.find(p => p.clave === claveProveedor(form.proveedor));
  const totalForm = (Number(form.cantBuenEstado) || 0) + (Number(form.cantDanadas) || 0);
  // Al editar, el saldo "actual" excluye el propio movimiento que se edita.
  const movEditado = editId ? movimientos.find(x => x.id === editId) : null;
  const saldoActualForm = !provForm ? 0
    : provForm.saldo - (movEditado && claveProveedor(movEditado.proveedor) === provForm.clave ? efectoSaldo(movEditado) : 0);
  const saldoProyectado = saldoActualForm + (form.tipo === "recibo" ? -totalForm : totalForm);

  const totales = useMemo(() => ({
    enPoder: proveedores.reduce((s, p) => s + Math.max(0, p.saldo), 0),
    conSaldo: proveedores.filter(p => p.saldo > 0).length,
    danadas: proveedores.reduce((s, p) => s + p.danadasRecibidas, 0),
  }), [proveedores]);

  const historial = useMemo(() => movimientos.filter(mv =>
    (!filtroProv || claveProveedor(mv.proveedor) === filtroProv) &&
    (!filtroTipo || mv.tipo === filtroTipo)
  ), [movimientos, filtroProv, filtroTipo]);

  const proveedoresFiltrados = proveedores.filter(p => !busqSaldo || p.clave.includes(claveProveedor(busqSaldo)));

  // ── Acciones ──
  const cambiarTipo = (tipo) => {
    if (editId) return; // el tipo no cambia al editar
    setForm(f => ({ ...formVacio(tipo), proveedor: f.proveedor }));
    setFirmasKey(k => k + 1);
  };

  const limpiar = () => {
    setForm(formVacio(form.tipo));
    setEditId(null);
    setFirmasKey(k => k + 1);
  };

  const guardar = async () => {
    const prov = form.proveedor.trim();
    if (!prov) { alert("Escribe el nombre del proveedor."); return; }
    if (!form.fecha) { alert("Falta la fecha."); return; }
    if (form.tipo === "saldo_inicial") {
      if (form.cantBuenEstado === "" || Number(form.cantBuenEstado) < 0) { alert("Escribe la cantidad del saldo inicial."); return; }
      const yaTiene = movimientos.find(x => x.tipo === "saldo_inicial" && claveProveedor(x.proveedor) === claveProveedor(prov) && x.id !== editId);
      if (yaTiene) { alert(`${prov} ya tiene un saldo inicial (${n(totalMov(yaTiene))}). Edítalo desde el historial en vez de crear otro.`); return; }
    } else {
      if (totalForm <= 0) { alert("La cantidad de canastillas debe ser mayor a 0."); return; }
      if (form.tipo === "recibo" && saldoProyectado < 0 &&
          !window.confirm(`Con este recibo el saldo de ${prov} quedaría en ${n(saldoProyectado)} (recibe más de lo que tenía registrado).\n\n¿Guardar de todas formas?`)) return;
    }
    setGuardando(true);
    const usuario = nombreUsuarioSesion();
    const datos = form.tipo === "saldo_inicial" ? { ...form, hora: "", persona: "", placa: "", cantDanadas: 0, firmaRecibe: "", firmaEntrega: "" } : form;
    const res = await guardarMovimiento({ ...datos, proveedor: prov, registradoPor: usuario }, editId);
    setGuardando(false);
    if (!res.ok) { alert("No se pudo guardar: " + (res.error || "error desconocido")); return; }
    registrarActividad({
      usuario, modulo: "Recepción", accion: editId ? "editar_control_canastillas" : "control_canastillas",
      detalle: `${usuario || "Alguien"} ${editId ? "editó" : "registró"} ${TIPOS[form.tipo].label.toLowerCase()} — ${prov}: ${n(form.tipo === "saldo_inicial" ? Number(form.cantBuenEstado) : totalForm)} canastillas`,
      referencia: String(res.id),
    });
    setGuardadoOk(true);
    setTimeout(() => setGuardadoOk(false), 1800);
    setForm(formVacio(form.tipo));
    setEditId(null);
    setFirmasKey(k => k + 1);
  };

  const editar = async (mv) => {
    const full = await obtenerMovimientoCompleto(mv.id);
    if (!full) { alert("No se pudo cargar el movimiento."); return; }
    setForm({
      tipo: full.tipo, fecha: full.fecha, hora: full.hora, proveedor: full.proveedor, persona: full.persona, placa: full.placa,
      cantBuenEstado: String(full.cantBuenEstado), cantDanadas: full.cantDanadas ? String(full.cantDanadas) : "",
      observaciones: full.observaciones, firmaRecibe: full.firmaRecibe || "", firmaEntrega: full.firmaEntrega || "",
    });
    setEditId(full.id);
    setFirmasKey(k => k + 1);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const eliminar = async (mv) => {
    if (!window.confirm(`¿Eliminar este movimiento?\n\n${TIPOS[mv.tipo].label} · ${mv.proveedor} · ${n(totalMov(mv))} canastillas · ${fmtFecha(mv.fecha)}\n\nEl saldo del proveedor se recalcula.`)) return;
    const ok = await eliminarMovimiento(mv.id);
    if (!ok) { alert("No se pudo eliminar."); return; }
    if (editId === mv.id) limpiar();
    const usuario = nombreUsuarioSesion();
    registrarActividad({ usuario, modulo: "Recepción", accion: "eliminar_control_canastillas",
      detalle: `${usuario || "Alguien"} eliminó ${TIPOS[mv.tipo].label.toLowerCase()} — ${mv.proveedor}: ${n(totalMov(mv))} canastillas (${fmtFecha(mv.fecha)})`, referencia: String(mv.id) });
  };

  const abrirPreview = (html, filename, titulo) => {
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    setPreview(prev => { if (prev) URL.revokeObjectURL(prev.url); return { url, filename, titulo }; });
  };

  const verFormato = async (mv) => {
    const [full, logo] = await Promise.all([obtenerMovimientoCompleto(mv.id), cargarLogoBase64()]);
    if (!full) { alert("No se pudo cargar el movimiento."); return; }
    abrirPreview(htmlFormato(full, saldoDespuesDe.get(mv.id) ?? 0, logo),
      `Canastillas_${TIPOS[mv.tipo].corto.replace(/\s/g, "_")}_${mv.proveedor.replace(/\s+/g, "_")}_${mv.fecha}.html`,
      `Formato — ${TIPOS[mv.tipo].label}`);
  };

  const verEstadoCuenta = async (p) => {
    const logo = await cargarLogoBase64();
    const movs = movimientos.filter(x => claveProveedor(x.proveedor) === p.clave).sort(ordenAsc);
    abrirPreview(htmlEstadoCuenta(p, movs, logo), `Estado_Canastillas_${p.nombre.replace(/\s+/g, "_")}_${fechaLocalISO()}.html`, `Estado de cuenta — ${p.nombre}`);
  };

  const cerrarPreview = () => { if (preview) URL.revokeObjectURL(preview.url); setPreview(null); };
  const descargar = () => {
    if (!preview) return;
    const a = document.createElement("a");
    a.href = preview.url; a.download = preview.filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  };

  if (loading) return <LimonLoader texto="Cargando control de canastillas" />;

  const card = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 14, padding: m ? 14 : 18 };
  const h3 = { color: "white", fontSize: m ? 14 : 13, fontWeight: 800, marginBottom: 12, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
  const grid = (cols) => ({ display: "grid", gridTemplateColumns: m ? "minmax(0,1fr)" : `repeat(${cols},minmax(0,1fr))`, gap: 10 });
  const tdS = { padding: "7px 6px", borderBottom: "1px solid rgba(255,255,255,0.05)", whiteSpace: "nowrap" };
  const thS = { padding: "6px", textAlign: "left", color: "rgba(255,255,255,0.45)", fontWeight: 700, fontSize: 10, textTransform: "uppercase", letterSpacing: 0.3, whiteSpace: "nowrap" };
  const t = TIPOS[form.tipo];
  const esSaldoIni = form.tipo === "saldo_inicial";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {errorCarga && (
        <div style={{ ...card, borderColor: "rgba(255,107,107,0.4)", color: "#FF6B6B", fontSize: 12 }}>
          No se pudieron cargar los movimientos: {errorCarga}. Si es la primera vez, falta correr <b>supabase-control-canastillas-migration.sql</b> en Supabase.
        </div>
      )}

      {/* ── Resumen ── */}
      <div style={{ display: "grid", gridTemplateColumns: m ? "repeat(3,minmax(0,1fr))" : "repeat(3,minmax(0,220px))", gap: 10 }}>
        {[
          { v: totales.enPoder, k: "En poder de proveedores", c: "#845EF7" },
          { v: totales.conSaldo, k: "Proveedores con saldo", c: "#6366F1" },
          { v: totales.danadas, k: "Recibidas dañadas", c: "#FF6B6B" },
        ].map(x => (
          <div key={x.k} style={{ ...card, padding: 12, textAlign: "center" }}>
            <div style={{ fontSize: m ? 18 : 22, fontWeight: 800, color: x.c }}>{n(x.v)}</div>
            <div style={{ fontSize: 9.5, color: "rgba(255,255,255,0.45)", marginTop: 3, textTransform: "uppercase", letterSpacing: 0.3 }}>{x.k}</div>
          </div>
        ))}
      </div>

      {/* ── Formulario ── */}
      <div ref={formRef} style={{ ...card, borderTop: `2px solid ${t.color}` }}>
        <div style={h3}>
          🧺 {editId ? "Editar movimiento" : "Control ingreso y salida de canastillas"}
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
          {Object.entries(TIPOS).map(([k, v]) => (
            <button key={k} onClick={() => cambiarTipo(k)} disabled={!!editId && form.tipo !== k} style={{
              flex: m ? "1 1 30%" : "0 0 auto",
              background: form.tipo === k ? `${v.color}26` : "rgba(255,255,255,0.04)",
              border: `1px solid ${form.tipo === k ? v.color : "rgba(255,255,255,0.1)"}`,
              color: form.tipo === k ? "white" : "rgba(255,255,255,0.5)",
              borderRadius: 8, padding: m ? "10px 8px" : "8px 14px", fontSize: 12, fontWeight: 700, fontFamily: "inherit",
              cursor: editId ? "not-allowed" : "pointer", opacity: editId && form.tipo !== k ? 0.35 : 1,
            }}>{v.icon} {v.label}</button>
          ))}
        </div>

        <div style={{ background: "#d9f2d01a", border: "1px solid #d9f2d040", borderRadius: 8, textAlign: "center", fontWeight: 800, fontSize: 11.5, color: "#cfeec4", padding: 6, marginBottom: 12, letterSpacing: 0.3 }}>
          {t.titulo}
        </div>

        <div style={grid(esSaldoIni ? 2 : 3)}>
          <div><div style={lbl}>FECHA</div><input type="date" style={inp} value={form.fecha} onChange={e => setCampo("fecha", e.target.value)} /></div>
          {!esSaldoIni && <div><div style={lbl}>HORA</div><input type="time" style={inp} value={form.hora} onChange={e => setCampo("hora", e.target.value)} /></div>}
          <div>
            <div style={lbl}>NOMBRE DE PROVEEDOR</div>
            <input style={inp} list="cc-proveedores" value={form.proveedor} onChange={e => setCampo("proveedor", e.target.value)} placeholder="Predio / proveedor" />
            <datalist id="cc-proveedores">{sugerenciasProveedor.map(p => <option key={p} value={p} />)}</datalist>
          </div>
        </div>

        {!esSaldoIni && (
          <div style={{ ...grid(2), marginTop: 10 }}>
            <div><div style={lbl}>{t.persona.toUpperCase()}</div><input style={inp} value={form.persona} onChange={e => setCampo("persona", e.target.value)} /></div>
            <div><div style={lbl}>PLACA VEHÍCULO</div><input style={{ ...inp, textTransform: "uppercase" }} value={form.placa} onChange={e => setCampo("placa", e.target.value)} /></div>
          </div>
        )}

        <div style={{ ...grid(esSaldoIni ? 2 : 3), marginTop: 10 }}>
          {esSaldoIni ? (
            <div><div style={lbl}>CANTIDAD DE CANASTILLAS (saldo inicial)</div><input type="number" min="0" inputMode="numeric" style={inp} value={form.cantBuenEstado} onChange={e => setCampo("cantBuenEstado", e.target.value)} placeholder="0" /></div>
          ) : (<>
            <div><div style={lbl}>ESTADO · BUEN ESTADO</div><input type="number" min="0" inputMode="numeric" style={inp} value={form.cantBuenEstado} onChange={e => setCampo("cantBuenEstado", e.target.value)} placeholder="0" /></div>
            <div><div style={lbl}>ESTADO · DAÑADAS</div><input type="number" min="0" inputMode="numeric" style={inp} value={form.cantDanadas} onChange={e => setCampo("cantDanadas", e.target.value)} placeholder="0" /></div>
            <div>
              <div style={lbl}>CANTIDAD DE CANASTILLAS</div>
              <div style={{ ...inp, display: "flex", alignItems: "center", fontWeight: 800, color: t.color, background: "rgba(255,255,255,0.03)" }}>{n(totalForm)}</div>
            </div>
          </>)}
          {esSaldoIni && <div><div style={lbl}>OBSERVACIONES</div><input style={inp} value={form.observaciones} onChange={e => setCampo("observaciones", e.target.value)} /></div>}
        </div>

        {!esSaldoIni && (
          <div style={{ marginTop: 10 }}>
            <div style={lbl}>OBSERVACIONES</div>
            <textarea rows={2} style={{ ...inp, resize: "vertical", minHeight: 54 }} value={form.observaciones} onChange={e => setCampo("observaciones", e.target.value)} />
          </div>
        )}

        {!esSaldoIni && (
          <div style={{ ...grid(2), marginTop: 12 }}>
            <div><div style={lbl}>FIRMA QUIEN RECIBE</div><FirmaPad key={`r-${firmasKey}`} m={m} value={form.firmaRecibe} onChange={v => setCampo("firmaRecibe", v)} /></div>
            <div><div style={lbl}>FIRMA QUIEN ENTREGA</div><FirmaPad key={`e-${firmasKey}`} m={m} value={form.firmaEntrega} onChange={v => setCampo("firmaEntrega", v)} /></div>
          </div>
        )}

        {form.proveedor.trim() && (
          <div style={{ marginTop: 12, fontSize: 11.5, color: "rgba(255,255,255,0.6)", background: "rgba(132,94,247,0.08)", border: "1px solid rgba(132,94,247,0.25)", borderRadius: 8, padding: "8px 12px" }}>
            {esSaldoIni
              ? <>Saldo inicial para <b style={{ color: "white" }}>{form.proveedor.trim()}</b>{provForm && provForm.movs > (editId ? 1 : 0) ? <> · saldo actual registrado: <b style={{ color: "#a78bfa" }}>{n(provForm.saldo)}</b></> : null}</>
              : <>Saldo de <b style={{ color: "white" }}>{form.proveedor.trim()}</b>: {n(saldoActualForm)} → <b style={{ color: saldoProyectado < 0 ? "#FF6B6B" : "#a78bfa" }}>{n(saldoProyectado)}</b> después de este {t.corto.toLowerCase()}</>}
          </div>
        )}

        <div style={{ display: "flex", gap: 8, marginTop: 14, justifyContent: "flex-end", flexWrap: "wrap" }}>
          {(editId || form.proveedor || form.cantBuenEstado) && <button onClick={limpiar} style={btnSecundario}>{editId ? "Cancelar edición" : "Limpiar"}</button>}
          <button onClick={guardar} disabled={guardando} style={{ ...btnPrimario(guardadoOk, guardando), flex: m ? 1 : "0 0 auto", padding: m ? "12px 18px" : undefined }}>
            {guardadoOk ? "✓ Guardado" : guardando ? "Guardando…" : editId ? "Guardar cambios" : `Guardar ${t.corto.toLowerCase()}`}
          </button>
        </div>
      </div>

      {/* ── Saldos por proveedor ── */}
      <div style={card}>
        <div style={{ ...h3, justifyContent: "space-between" }}>
          <span>📊 Saldo por proveedor</span>
          <input value={busqSaldo} onChange={e => setBusqSaldo(e.target.value)} placeholder="🔍 Buscar proveedor..." style={{ ...inp, width: m ? "100%" : 220 }} />
        </div>
        {proveedoresFiltrados.length === 0 ? (
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.4)", padding: "10px 0" }}>Aún no hay movimientos registrados.</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, color: "rgba(255,255,255,0.82)" }}>
              <thead><tr>
                <th style={thS}>Proveedor</th><th style={{ ...thS, textAlign: "right" }}>Inicial</th><th style={{ ...thS, textAlign: "right" }}>Entregadas</th>
                <th style={{ ...thS, textAlign: "right" }}>Recibidas</th><th style={{ ...thS, textAlign: "right" }}>Dañadas rec.</th><th style={{ ...thS, textAlign: "right" }}>Saldo</th>
                <th style={thS}>Último mov.</th><th style={thS}></th>
              </tr></thead>
              <tbody>
                {proveedoresFiltrados.map(p => (
                  <tr key={p.clave}>
                    <td style={{ ...tdS, fontWeight: 700, color: "white" }}>{p.nombre}</td>
                    <td style={{ ...tdS, textAlign: "right" }}>{n(p.inicial)}</td>
                    <td style={{ ...tdS, textAlign: "right", color: "#a78bfa" }}>{n(p.entregadas)}</td>
                    <td style={{ ...tdS, textAlign: "right", color: "#00C9A7" }}>{n(p.recibidas)}</td>
                    <td style={{ ...tdS, textAlign: "right", color: p.danadasRecibidas ? "#FF6B6B" : undefined }}>{n(p.danadasRecibidas)}</td>
                    <td style={{ ...tdS, textAlign: "right", fontWeight: 800, fontSize: 13, color: p.saldo < 0 ? "#FF6B6B" : "white" }}>{n(p.saldo)}</td>
                    <td style={tdS}>{p.ultimo ? fmtFecha(p.ultimo) : "—"}</td>
                    <td style={{ ...tdS, textAlign: "right" }}>
                      <button onClick={() => setFiltroProv(p.clave)} style={btnTablaEditar}>Movimientos</button>
                      <button onClick={() => verEstadoCuenta(p)} style={{ ...btnTablaEditar, marginRight: 0 }}>📄 Estado</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Historial ── */}
      <div style={card}>
        <div style={{ ...h3, justifyContent: "space-between" }}>
          <span>🗂 Historial de movimientos</span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", width: m ? "100%" : "auto" }}>
            <select value={filtroProv} onChange={e => setFiltroProv(e.target.value)} style={{ ...inp, width: m ? "100%" : 200 }}>
              <option value="">Todos los proveedores</option>
              {proveedores.map(p => <option key={p.clave} value={p.clave}>{p.nombre}</option>)}
            </select>
            <select value={filtroTipo} onChange={e => setFiltroTipo(e.target.value)} style={{ ...inp, width: m ? "100%" : 160 }}>
              <option value="">Todos los tipos</option>
              {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </div>
        </div>
        {historial.length === 0 ? (
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.4)", padding: "10px 0" }}>Sin movimientos{filtroProv || filtroTipo ? " con ese filtro" : ""}.</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, color: "rgba(255,255,255,0.82)" }}>
              <thead><tr>
                <th style={thS}>Fecha</th><th style={thS}>Tipo</th><th style={thS}>Proveedor</th><th style={thS}>Entrega / recibe</th><th style={thS}>Placa</th>
                <th style={{ ...thS, textAlign: "right" }}>Buen est.</th><th style={{ ...thS, textAlign: "right" }}>Dañadas</th><th style={{ ...thS, textAlign: "right" }}>Total</th>
                <th style={{ ...thS, textAlign: "right" }}>Saldo</th><th style={thS}></th>
              </tr></thead>
              <tbody>
                {historial.map(mv => {
                  const tt = TIPOS[mv.tipo];
                  return (
                    <tr key={mv.id}>
                      <td style={tdS}>{fmtFecha(mv.fecha)}{mv.hora ? <span style={{ color: "rgba(255,255,255,0.4)" }}> {mv.hora}</span> : null}</td>
                      <td style={tdS}><span style={{ background: `${tt.color}22`, border: `1px solid ${tt.color}66`, color: "white", borderRadius: 6, padding: "2px 7px", fontSize: 10.5, fontWeight: 700 }}>{tt.icon} {tt.corto}</span></td>
                      <td style={{ ...tdS, fontWeight: 700, color: "white" }}>{mv.proveedor}</td>
                      <td style={tdS}>{mv.persona || "—"}</td>
                      <td style={tdS}>{mv.placa || "—"}</td>
                      <td style={{ ...tdS, textAlign: "right" }}>{n(mv.cantBuenEstado)}</td>
                      <td style={{ ...tdS, textAlign: "right", color: mv.cantDanadas ? "#FF6B6B" : undefined }}>{n(mv.cantDanadas)}</td>
                      <td style={{ ...tdS, textAlign: "right", fontWeight: 800, color: tt.color === "#845EF7" ? "#a78bfa" : tt.color }}>{mv.tipo === "recibo" ? "−" : "+"}{n(totalMov(mv))}</td>
                      <td style={{ ...tdS, textAlign: "right", fontWeight: 700 }}>{n(saldoDespuesDe.get(mv.id) ?? 0)}</td>
                      <td style={{ ...tdS, textAlign: "right" }}>
                        <button onClick={() => verFormato(mv)} style={btnTablaEditar} title="Ver / imprimir formato">📄</button>
                        <button onClick={() => editar(mv)} style={btnTablaEditar}>✏️</button>
                        <button onClick={() => eliminar(mv)} style={btnTablaEliminar}>🗑</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Vista previa ── */}
      {preview && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 9999, display: "flex", flexDirection: "column", padding: m ? 8 : 24 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
            <div style={{ color: "white", fontSize: 13, fontWeight: 700 }}>📄 {preview.titulo}</div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => iframeRef.current?.contentWindow?.print()} style={{ background: "linear-gradient(135deg,#845EF7,#6366F1)", border: "none", borderRadius: 8, color: "white", padding: "8px 16px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>🖨 Imprimir</button>
              <button onClick={descargar} style={{ background: "rgba(132,94,247,0.15)", border: "1px solid rgba(132,94,247,0.4)", borderRadius: 8, color: "#c4b5fd", padding: "8px 16px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>⬇ Descargar</button>
              <button onClick={cerrarPreview} style={{ background: "rgba(255,255,255,0.10)", border: "1px solid rgba(255,255,255,0.20)", borderRadius: 8, padding: "8px 14px", fontSize: 12, color: "rgba(255,255,255,0.78)", cursor: "pointer" }}>✕ Cerrar</button>
            </div>
          </div>
          <iframe ref={iframeRef} src={preview.url} style={{ flex: 1, border: "none", borderRadius: 10, background: "white" }} title="Vista previa" />
        </div>
      )}
    </div>
  );
}
