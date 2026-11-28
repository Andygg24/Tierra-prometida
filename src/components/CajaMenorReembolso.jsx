import { useState, useMemo, useRef } from "react";
import { btnSecundario, btnPrimario } from "./buttonStyles.js";
import { construirSerie, saldoAl } from "../utils/analisisCajaMenor.js";
import { categoriaPorId } from "../utils/categoriasCajaMenor.js";
import { fechaLocalISO } from "../utils/dates.js";

// ── Pestaña "Reembolso" de Caja Menor ─────────────────────────────────────
// Informe de legalización de gastos para pedir el reembolso: relación de
// facturas de un periodo, totales por categoría, alertas de soportes y
// firmas. Por defecto el periodo arranca el día siguiente al último abono.

const fmtCOP = (v) => `${v < 0 ? "−" : ""}$${Math.abs(Math.round(Number(v) || 0)).toLocaleString("es-CO")}`;
const fmtFecha = (iso) => { if (!iso) return "—"; const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sumarDia = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); return fechaLocalISO(new Date(y, m - 1, d + n)); };
const sinSoporte = (f) => !f.tipoDocumento || f.tipoDocumento === "N/A";

const nombreUsuarioSesion = () => {
  try { return JSON.parse(localStorage.getItem("tp_session"))?.nombre || ""; } catch { return ""; }
};

async function cargarLogoBase64() {
  try {
    const res = await fetch("/logo-tp.png");
    const blob = await res.blob();
    return await new Promise(resolve => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
  } catch { return ""; }
}

function htmlLegalizacion({ desde, hasta, facturas, resumen, responsable, obs, logo, conFotos }) {
  const total = facturas.reduce((s, f) => s + f.monto, 0);
  const porCat = new Map();
  facturas.forEach(f => {
    const k = f.categoria || "";
    if (!porCat.has(k)) porCat.set(k, { total: 0, n: 0 });
    const c = porCat.get(k); c.total += f.monto; c.n++;
  });
  const cats = [...porCat.entries()].sort((a, b) => (a[0] === "") - (b[0] === "") || b[1].total - a[1].total);
  const nSinSoporte = facturas.filter(sinSoporte);
  const nSinFoto = facturas.filter(f => !f.tieneFotos);

  const filas = facturas.map((f, i) => `<tr>
    <td class="c">${i + 1}</td><td>${fmtFecha(f.fecha)}</td>
    <td>${esc(f.tipoDocumento || "—")}${f.numeroDocumento ? ` ${esc(f.numeroDocumento)}` : ""}</td>
    <td>${esc(f.nit || "—")}</td><td>${esc(f.nombre || "—")}</td><td>${esc(f.concepto)}</td>
    <td>${esc(categoriaPorId(f.categoria).label)}</td>
    <td class="c">${f.tieneFotos ? "✓" : "—"}</td>
    <td class="r">${fmtCOP(f.monto)}</td></tr>`).join("");

  const anexos = conFotos ? facturas.filter(f => f.fotos?.length).map((f) => {
    const n = facturas.indexOf(f) + 1;
    return f.fotos.map((src, j) => `<figure><img src="${src}" /><figcaption>#${n}${f.fotos.length > 1 ? `.${j + 1}` : ""} · ${fmtFecha(f.fecha)} · ${esc(f.nombre || f.concepto)} · ${fmtCOP(f.monto)}</figcaption></figure>`).join("");
  }).join("") : "";

  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Legalización Caja Menor ${fmtFecha(desde)} a ${fmtFecha(hasta)}</title><style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Segoe UI',Arial,sans-serif;background:#f4f3f8;color:#1a1a1a}
.sheet{max-width:1050px;margin:0 auto;background:#fff;padding:30px 36px}
.head{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #845EF7;padding-bottom:14px;margin-bottom:18px}
.head img{height:56px}
.head h1{font-size:17px;font-weight:800;color:#2d1f63}
.head .sub{font-size:11px;color:#555;margin-top:3px}
.cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:18px}
.card{border:1px solid #e4e0f3;border-radius:10px;padding:10px 12px;background:#faf9fe}
.card .v{font-size:17px;font-weight:800;color:#2d1f63}
.card .k{font-size:9px;color:#666;text-transform:uppercase;letter-spacing:.4px;margin-top:2px}
.neg{color:#c62828 !important}
h2{font-size:12px;font-weight:800;color:#2d1f63;text-transform:uppercase;letter-spacing:.4px;margin:18px 0 8px}
table{width:100%;border-collapse:collapse;font-size:10.5px}
th{background:#ece8fb;color:#2d1f63;text-align:left;padding:6px 5px;font-size:9.5px;text-transform:uppercase}
td{padding:5px;border-bottom:1px solid #eee;vertical-align:top}
td.r,th.r{text-align:right;white-space:nowrap}
td.c,th.c{text-align:center}
tfoot td{font-weight:800;border-top:2px solid #845EF7;background:#faf9fe}
.alert{border-left:4px solid #6366F1;background:#f3f2fd;padding:8px 12px;font-size:11px;margin-top:10px;border-radius:4px}
.obs{border:1px solid #e4e0f3;border-radius:8px;padding:10px 12px;font-size:11px;white-space:pre-wrap;margin-top:6px}
.firmas{display:flex;gap:30px;margin-top:46px}
.firma{flex:1;border-top:1.5px solid #222;padding-top:5px;font-size:10.5px}
.firma b{display:block;font-size:11px}
.anexos{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:8px}
figure{border:1px solid #ddd;border-radius:6px;padding:6px;break-inside:avoid}
figure img{width:100%;max-height:330px;object-fit:contain}
figcaption{font-size:9px;color:#555;margin-top:4px}
.meta{font-size:9px;color:#888;text-align:right;margin-top:18px}
@media print{body{background:#fff}.sheet{padding:0;max-width:100%}@page{size:A4 landscape;margin:10mm}.salto{break-before:page}}
</style></head><body><div class="sheet">
<div class="head"><div><h1>LEGALIZACIÓN DE CAJA MENOR — SOLICITUD DE REEMBOLSO</h1>
<div class="sub">Periodo del ${fmtFecha(desde)} al ${fmtFecha(hasta)} · Tierra Prometida</div></div>${logo ? `<img src="${logo}" />` : ""}</div>

<div class="cards">
  <div class="card"><div class="v">${fmtCOP(total)}</div><div class="k">Total a reembolsar</div></div>
  <div class="card"><div class="v">${facturas.length}</div><div class="k">Gastos relacionados</div></div>
  <div class="card"><div class="v ${resumen.saldoInicial < 0 ? "neg" : ""}">${fmtCOP(resumen.saldoInicial)}</div><div class="k">Saldo al iniciar el periodo</div></div>
  <div class="card"><div class="v ${resumen.saldoFinal < 0 ? "neg" : ""}">${fmtCOP(resumen.saldoFinal)}</div><div class="k">Saldo al cerrar el periodo</div></div>
</div>

<h2>Resumen por categoría</h2>
<table><thead><tr><th>Categoría</th><th class="r">N° gastos</th><th class="r">Valor</th><th class="r">%</th></tr></thead><tbody>
${cats.map(([k, c]) => `<tr><td>${esc(categoriaPorId(k).label)}</td><td class="r">${c.n}</td><td class="r">${fmtCOP(c.total)}</td><td class="r">${total ? ((c.total / total) * 100).toFixed(1) : "0"}%</td></tr>`).join("")}
</tbody><tfoot><tr><td>Total</td><td class="r">${facturas.length}</td><td class="r">${fmtCOP(total)}</td><td class="r">100%</td></tr></tfoot></table>

<h2>Relación de gastos</h2>
<table><thead><tr><th class="c">#</th><th>Fecha</th><th>Documento</th><th>NIT / C.C.</th><th>Beneficiario</th><th>Concepto</th><th>Categoría</th><th class="c">Foto</th><th class="r">Valor</th></tr></thead>
<tbody>${filas || `<tr><td colspan="9" class="c">Sin gastos en el periodo</td></tr>`}</tbody>
<tfoot><tr><td colspan="8">TOTAL</td><td class="r">${fmtCOP(total)}</td></tr></tfoot></table>

${nSinSoporte.length ? `<div class="alert"><b>${nSinSoporte.length} gasto(s) sin factura ni cuenta de cobro</b> (documento "N/A") por ${fmtCOP(nSinSoporte.reduce((s, f) => s + f.monto, 0))}: #${nSinSoporte.map(f => facturas.indexOf(f) + 1).join(", #")}.</div>` : ""}
${nSinFoto.length ? `<div class="alert"><b>${nSinFoto.length} gasto(s) sin foto del soporte</b>: #${nSinFoto.map(f => facturas.indexOf(f) + 1).join(", #")}.</div>` : ""}
${obs ? `<h2>Observaciones</h2><div class="obs">${esc(obs)}</div>` : ""}

<div class="firmas">
  <div class="firma"><b>${esc(responsable) || "&nbsp;"}</b>Elaboró — responsable de Caja Menor</div>
  <div class="firma"><b>&nbsp;</b>Revisó</div>
  <div class="firma"><b>&nbsp;</b>Aprobó</div>
</div>
<div class="meta">Generado el ${fmtFecha(fechaLocalISO())}</div>
${anexos ? `<div class="salto"></div><h2>Anexos — soportes fotográficos</h2><div class="anexos">${anexos}</div>` : ""}
</div></body></html>`;
}

export default function CajaMenorReembolso({ m, abonos, resumenFacturas, cargarFacturasRango, cardS, inp, lbl }) {
  const hoy = fechaLocalISO();
  const ultimoAbono = useMemo(() => [...abonos].filter(a => a.fecha).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id - a.id)[0] || null, [abonos]);
  const desdeDefecto = ultimoAbono ? sumarDia(ultimoAbono.fecha, 1) : (resumenFacturas.map(f => f.fecha).filter(Boolean).sort()[0] || hoy);

  const [desde, setDesde] = useState(desdeDefecto > hoy ? hoy : desdeDefecto);
  const [hasta, setHasta] = useState(hoy);
  const [responsable, setResponsable] = useState(nombreUsuarioSesion);
  const [obs, setObs] = useState("");
  const [conFotos, setConFotos] = useState(false);
  const [generando, setGenerando] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const iframeRef = useRef(null);

  const { serie } = useMemo(() => construirSerie(abonos, resumenFacturas), [abonos, resumenFacturas]);
  const enRango = useMemo(() => resumenFacturas.filter(f => f.fecha && f.fecha >= desde && f.fecha <= hasta).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id), [resumenFacturas, desde, hasta]);
  const total = enRango.reduce((s, f) => s + f.monto, 0);
  const nSinSoporte = enRango.filter(sinSoporte).length;
  const nSinCat = enRango.filter(f => !f.categoria).length;
  const saldoInicial = saldoAl(serie, sumarDia(desde, -1));
  const saldoFinal = saldoAl(serie, hasta);

  const porCat = useMemo(() => {
    const mp = new Map();
    enRango.forEach(f => { const k = f.categoria || ""; mp.set(k, (mp.get(k) || 0) + f.monto); });
    return [...mp.entries()].sort((a, b) => (a[0] === "") - (b[0] === "") || b[1] - a[1]);
  }, [enRango]);

  const atajo = (tipo) => {
    const [y, mo] = hoy.split("-").map(Number);
    if (tipo === "abono" && ultimoAbono) { setDesde(sumarDia(ultimoAbono.fecha, 1)); setHasta(hoy); }
    if (tipo === "mes") { setDesde(`${hoy.slice(0, 7)}-01`); setHasta(hoy); }
    if (tipo === "pasado") {
      const ini = fechaLocalISO(new Date(y, mo - 2, 1)), fin = fechaLocalISO(new Date(y, mo - 1, 0));
      setDesde(ini); setHasta(fin);
    }
  };

  const generar = async () => {
    if (!desde || !hasta || desde > hasta) { setError("Revisa el rango de fechas."); return; }
    setGenerando(true); setError("");
    const [r, logo] = await Promise.all([cargarFacturasRango(desde, hasta, conFotos), cargarLogoBase64()]);
    setGenerando(false);
    if (!r.ok) { setError(`No se pudieron cargar las facturas: ${r.error}`); return; }
    const html = htmlLegalizacion({ desde, hasta, facturas: r.facturas, resumen: { saldoInicial, saldoFinal }, responsable, obs, logo, conFotos });
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    setPreview(prev => { if (prev) URL.revokeObjectURL(prev.url); return { url, filename: `Legalizacion_CajaMenor_${desde}_a_${hasta}.html` }; });
  };
  const cerrar = () => { if (preview) URL.revokeObjectURL(preview.url); setPreview(null); };
  const descargar = () => {
    if (!preview) return;
    const a = document.createElement("a"); a.href = preview.url; a.download = preview.filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  };

  const chipBtn = { ...btnSecundario, padding: "6px 12px", fontSize: 11.5 };
  const tile = (v, k, neg) => (
    <div style={{ ...cardS, padding: 12, textAlign: "center" }}>
      <div style={{ fontSize: m ? 15 : 17, fontWeight: 800, color: neg ? "#FF6B6B" : "white" }}>{v}</div>
      <div style={{ fontSize: 9.5, color: "rgba(255,255,255,0.45)", marginTop: 2 }}>{k}</div>
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={cardS}>
        <div style={{ fontSize: 13, fontWeight: 700, color: "white", marginBottom: 4 }}>📑 Legalización para pedir reembolso</div>
        <div style={{ fontSize: 11, color: "rgba(255,255,255,0.45)", marginBottom: 12 }}>
          Relación de los gastos de un periodo, lista para imprimir y entregar a contabilidad.
          {ultimoAbono && <> El último abono fue el <b style={{ color: "rgba(255,255,255,0.75)" }}>{fmtFecha(ultimoAbono.fecha)}</b> ({fmtCOP(ultimoAbono.monto)}); por defecto el periodo arranca el día siguiente.</>}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          {ultimoAbono && <button onClick={() => atajo("abono")} style={chipBtn}>Desde el último abono</button>}
          <button onClick={() => atajo("mes")} style={chipBtn}>Este mes</button>
          <button onClick={() => atajo("pasado")} style={chipBtn}>Mes pasado</button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: m ? "1fr 1fr" : "repeat(3,minmax(0,1fr))", gap: 10 }}>
          <div><div style={lbl}>Desde</div><input type="date" style={inp} value={desde} onChange={e => setDesde(e.target.value)} /></div>
          <div><div style={lbl}>Hasta</div><input type="date" style={inp} value={hasta} onChange={e => setHasta(e.target.value)} /></div>
          <div style={{ gridColumn: m ? "1 / -1" : undefined }}><div style={lbl}>Responsable de Caja Menor (elaboró)</div><input style={inp} value={responsable} onChange={e => setResponsable(e.target.value)} /></div>
        </div>
        <div style={{ marginTop: 10 }}>
          <div style={lbl}>Observaciones (opcional)</div>
          <textarea style={{ ...inp, minHeight: 50, resize: "vertical" }} value={obs} onChange={e => setObs(e.target.value)} />
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, fontSize: 12, color: "rgba(255,255,255,0.75)", cursor: "pointer" }}>
          <input type="checkbox" checked={conFotos} onChange={e => setConFotos(e.target.checked)} />
          Anexar las fotos de los soportes al final del informe <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 11 }}>(tarda más y el archivo pesa más)</span>
        </label>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: m ? "repeat(2,minmax(0,1fr))" : "repeat(4,minmax(0,1fr))", gap: 8 }}>
        {tile(fmtCOP(total), "Total a reembolsar")}
        {tile(enRango.length, "Gastos en el periodo")}
        {tile(fmtCOP(saldoInicial), "Saldo al iniciar", saldoInicial < 0)}
        {tile(fmtCOP(saldoFinal), "Saldo al cerrar", saldoFinal < 0)}
      </div>

      <div style={cardS}>
        {porCat.length === 0 ? <div style={{ fontSize: 12, color: "rgba(255,255,255,0.45)" }}>No hay gastos en ese periodo.</div> : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {porCat.map(([k, v]) => (
              <span key={k || "sin"} style={{ background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, padding: "5px 10px", fontSize: 11.5, color: "rgba(255,255,255,0.8)" }}>
                {categoriaPorId(k).icon} {categoriaPorId(k).label}: <b style={{ color: "white" }}>{fmtCOP(v)}</b>
              </span>
            ))}
          </div>
        )}
        {(nSinSoporte > 0 || nSinCat > 0) && (
          <div style={{ marginTop: 10, fontSize: 11.5, color: "rgba(255,255,255,0.65)", display: "flex", flexDirection: "column", gap: 3 }}>
            {nSinSoporte > 0 && <span>⚠️ {nSinSoporte} gasto(s) sin factura ni cuenta de cobro (documento "N/A") — quedan señalados en el informe.</span>}
            {nSinCat > 0 && <span>🗂 {nSinCat} gasto(s) sin categoría — clasifícalos en la pestaña Análisis para que el resumen por categoría salga completo.</span>}
          </div>
        )}
        {error && <div style={{ marginTop: 10, fontSize: 12, color: "#FF6B6B" }}>⚠️ {error}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
          <button onClick={generar} disabled={generando || !enRango.length} style={{ ...btnPrimario(false, generando), opacity: !enRango.length ? 0.5 : 1 }}>
            {generando ? "Generando…" : "📄 Generar informe de legalización"}
          </button>
        </div>
      </div>

      {preview && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 9999, display: "flex", flexDirection: "column", padding: m ? 8 : 24 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
            <div style={{ color: "white", fontSize: 13, fontWeight: 700 }}>📄 Legalización de Caja Menor</div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => iframeRef.current?.contentWindow?.print()} style={{ background: "linear-gradient(135deg,#845EF7,#6366F1)", border: "none", borderRadius: 8, color: "white", padding: "8px 16px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>🖨 Imprimir</button>
              <button onClick={descargar} style={{ background: "rgba(132,94,247,0.15)", border: "1px solid rgba(132,94,247,0.4)", borderRadius: 8, color: "#c4b5fd", padding: "8px 16px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>⬇ Descargar</button>
              <button onClick={cerrar} style={{ background: "rgba(255,255,255,0.10)", border: "1px solid rgba(255,255,255,0.20)", borderRadius: 8, padding: "8px 14px", fontSize: 12, color: "rgba(255,255,255,0.78)", cursor: "pointer" }}>✕ Cerrar</button>
            </div>
          </div>
          <iframe ref={iframeRef} src={preview.url} style={{ flex: 1, border: "none", borderRadius: 10, background: "white" }} title="Legalización" />
        </div>
      )}
    </div>
  );
}

