import { useState, useEffect, useMemo, useRef } from "react";
import QRCode from "qrcode";
import CustomSelect from "./CustomSelect.jsx";
import SearchableSelect from "./SearchableSelect.jsx";
import LimonLoader from "./LimonLoader.jsx";
import { btnSecundario, btnPrimario, btnTablaEditar, btnTablaEliminar } from "./buttonStyles.js";
import { useRecepciones, prefijoLoteHoy } from "../hooks/useRecepciones.js";
import { useVerificacionesEstibas } from "../hooks/useVerificacionesEstibas.js";
import ControlCanastillasTab from "./ControlCanastillasTab.jsx";
import { usePackingList } from "../hooks/usePackingList.js";
import { useContenedores } from "../hooks/useContenedores.js";
import { registrarActividad } from "../hooks/useActividad.js";
import { fechaLocalISO } from "../utils/dates.js";
import { PREDIOS } from "../reportes/informesProceso.js";
import { generarExcelInspeccionVehiculos, generarInformeInspeccionVehiculosHtml, TIPOS_CARGA, CONCEPTOS_INGRESO } from "../reportes/formatoInspeccionVehiculos.js";

// Logo de Tierra Prometida embebido como base64 — así los informes HTML
// descargados muestran el logo aunque se abran después, sin servidor.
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

// Mismos helpers de cámara que usa Verificación de Pallets — se duplican
// aquí (son pequeños y sin dependencias) en vez de exportarlos, para no
// acoplar este módulo al de Packing List.
function mensajeErrorCamara(err) {
  if (!window.isSecureContext) {
    return "El navegador solo permite usar la cámara en sitios seguros (https://). Esta página se está abriendo sin HTTPS.";
  }
  const nombre = err?.name || "";
  if (nombre === "NotAllowedError" || nombre === "PermissionDeniedError") {
    return "El navegador bloqueó el permiso de cámara. Revisa los permisos del sitio (ícono de candado o ajustes del navegador) y vuelve a intentar.";
  }
  if (nombre === "NotFoundError" || nombre === "OverconstrainedError") {
    return "No se encontró una cámara trasera en este dispositivo.";
  }
  if (nombre === "NotReadableError" || nombre === "TrackStartError") {
    return "La cámara está siendo usada por otra app o pestaña. Ciérrala e intenta de nuevo.";
  }
  return "No se pudo acceder a la cámara.";
}

function playBeep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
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
  } catch { /* beep opcional — si el navegador bloquea audio, seguimos sin sonido */ }
}

// Redimensiona/comprime la foto de evidencia antes de guardarla como base64
// (mismo helper que usa Caja Menor) — una foto de cámara sin comprimir puede
// pesar varios MB, esto la deja liviana (~200KB).
function comprimirImagen(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const MAX = 1280;
        let { width, height } = img;
        if (width > MAX || height > MAX) {
          const ratio = Math.min(MAX / width, MAX / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

const nombreUsuarioSesion = () => {
  try { return JSON.parse(localStorage.getItem("tp_session"))?.nombre || ""; } catch { return ""; }
};

const rolUsuarioSesion = () => {
  try { return JSON.parse(localStorage.getItem("tp_session"))?.rol || ""; } catch { return ""; }
};

const TIPOS = [
  { value: "entrada", label: "Entrada de fruta" },
  { value: "salida",  label: "Salida de fruta"  },
];

const TIPOS_CANASTILLA = [
  { value: "2",   label: "2 kg"   },
  { value: "2.4", label: "2.4 kg" },
];

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

function nuevaTipoCanastilla() {
  return { tipo: "2", cantidad: "" };
}

// Compatibilidad con estibas guardadas antes de soportar mezcla de tipos
// (tenían un solo tipoCanastilla/cantCanastillas en vez del arreglo canastillas).
function canastillasDeEstiba(e) {
  if (Array.isArray(e.canastillas) && e.canastillas.length) return e.canastillas;
  if (e.tipoCanastilla != null || e.cantCanastillas != null) {
    return [{ tipo: e.tipoCanastilla ?? "2", cantidad: e.cantCanastillas ?? "" }];
  }
  return [nuevaTipoCanastilla()];
}

function pesoCanastillasEstiba(e) {
  return canastillasDeEstiba(e).reduce((s, c) => s + num(c.cantidad) * num(c.tipo), 0);
}

// El descuento de la estiba es el resultado de sumar peso canastillas + peso estiba
function descuentoEstiba(e) {
  return pesoCanastillasEstiba(e) + num(e.pesoEstiba);
}

function pesoNetoEstiba(e) {
  return num(e.pesoBruto) - descuentoEstiba(e);
}

// Métrica aparte, no toca los cálculos de arriba — kilos netos ÷ 23.
const DIVISOR_KILOS_NETOS = 23;
function kilosNetosEntre23(pesoNeto) {
  return num(pesoNeto) / DIVISOR_KILOS_NETOS;
}

// Cuánto de una estiba se usó vs. lo que faltó, en canastillas y en kilos —
// el kilaje se reparte proporcional (peso neto total ÷ canastillas totales)
// porque no se guarda el peso exacto de cada canastilla individual.
function calcularUsoEstiba(estiba, cantidadUsadaVal) {
  const totalCant = canastillasDeEstiba(estiba).reduce((s, c) => s + num(c.cantidad), 0);
  const usadas = Math.min(num(cantidadUsadaVal), totalCant);
  const faltantes = Math.max(totalCant - usadas, 0);
  const kgTotalEstiba = pesoNetoEstiba(estiba);
  const kgPorCanastilla = totalCant > 0 ? kgTotalEstiba / totalCant : 0;
  const kgUsados = kgPorCanastilla * usadas;
  const kgFaltantes = kgTotalEstiba - kgUsados;
  return { totalCant, usadas, faltantes, kgUsados, kgFaltantes };
}

function nuevaEstiba(numero) {
  return {
    numero,
    pesoBruto: "",
    fotoPesoBruto: "", // evidencia fotográfica del peso mostrado en la pesadora
    estibaPlastica: "si",
    canastillas: [nuevaTipoCanastilla()],
    pesoEstiba: "",
    usada: false, usadaPor: "", usadaEn: "",
  };
}

// Prefijo propio del QR de la tirilla de estiba (distinto al "TPQR" de las
// tirillas de pallet), para que el escáner sepa a qué se está leyendo.
const QR_ESTIBA_PREFIX = "TPRE";
function textoQrEstiba(recepcionId, numeroEstiba) {
  return `${QR_ESTIBA_PREFIX}|${recepcionId}|${numeroEstiba}`;
}

// Inspección del vehículo entrante (formato TP-DOP-REG-013). C = cumple,
// NC = no cumple.
function inspeccionVacia() {
  return { inspTipoCarga: "Fruta", inspHigiene: "", inspPiso: "", inspPlagas: "", inspConcepto: "", inspInspector: "" };
}
const CHECKS_INSPECCION = [
  ["inspHigiene", "Higiene / Olores"],
  ["inspPiso",    "Piso / Paredes"],
  ["inspPlagas",  "Ausencia de plagas"],
];

function formVacio() {
  const hoy = fechaLocalISO();
  return {
    remision: "", fecha: hoy, tipo: "entrada",
    placa: "", conductor: "", cedulaConductor: "", origen: "", proveedor: "", lote: "", supervisor: "",
    horaInicio: "", horaFin: "", observaciones: "",
    ...inspeccionVacia(),
    fotosComparacionProveedor: [], // fotos del cuaderno del proveedor, para cruzar datos
    estibas: [nuevaEstiba(1)],
  };
}

function esc(s) { return String(s ?? "").replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c])); }

const kg = (n) => Number(n || 0).toLocaleString("es-CO", { maximumFractionDigits: 2 });

// Paleta por tipo — entrada en verde (tema histórico del módulo), salida en
// ámbar (mismo acento que ya usa el chip "Salida" del historial y el informe
// de Cargue de Camión), así entradas y salidas se distinguen de un vistazo
// aunque se impriman sin el chip de color.
const TEMA_RECEPCION = {
  entrada: {
    dark:"#173d1a", mid:"#1D6F42", light:"#3fa142",
    estadoBg:"#e9f7ef", totalboxBg:"#e8f5e9", echipBg:"#eef7ee", echipBorder:"#cfe3cf",
    divider:"#dfe8df", label:"⬇️ Informe de Entrada de Fruta", tituloDoc:"Entrada de Fruta",
  },
  salida: {
    dark:"#7a3d05", mid:"#c2620a", light:"#e8862c",
    estadoBg:"#fdf3e7", totalboxBg:"#fdf0e0", echipBg:"#fdf3e7", echipBorder:"#f3d9b8",
    divider:"#f0e3d3", label:"⬆️ Informe de Salida de Fruta", tituloDoc:"Salida de Fruta",
  },
};

async function generarInformeHTML(r) {
  const logoSrc  = await cargarLogoBase64();
  const fmtFecha = r.fecha ? new Date(r.fecha + "T12:00:00").toLocaleDateString("es-CO", { day:"2-digit", month:"long", year:"numeric" }) : "—";
  const t = TEMA_RECEPCION[r.tipo] || TEMA_RECEPCION.entrada;

  const pesoBrutoTotal = r.estibas.reduce((s, e) => s + num(e.pesoBruto), 0);
  const descuentoTotal = r.estibas.reduce((s, e) => s + descuentoEstiba(e), 0);
  const canastillasTotal = r.estibas.reduce((s, e) => s + canastillasDeEstiba(e).reduce((a, c) => a + num(c.cantidad), 0), 0);

  const estibaCards = r.estibas.map(e => {
    const tipos  = canastillasDeEstiba(e);
    const chips  = tipos.filter(c => num(c.cantidad) > 0).map(c =>
      `<span class="echip">${num(c.tipo).toLocaleString("es-CO",{maximumFractionDigits:1})} kg × ${num(c.cantidad)}</span>`
    ).join("");
    return `<div class="estiba-card">
      <div class="estiba-top"><span class="eid">Estiba #${esc(e.numero)}</span><span class="eneto">${kg(pesoNetoEstiba(e))} kg neto</span></div>
      ${chips ? `<div class="echips">${chips}</div>` : ""}
      <div class="erow"><span>Peso bruto</span><b>${kg(e.pesoBruto)} kg</b></div>
      <div class="erow"><span>Estiba plástica</span><b>${e.estibaPlastica==="si" ? "Sí" : "No"}</b></div>
      <div class="erow"><span>Peso canastillas</span><b>${kg(pesoCanastillasEstiba(e))} kg</b></div>
      <div class="erow"><span>Peso estiba</span><b>${kg(e.pesoEstiba)} kg</b></div>
      <div class="erow"><span>Descuento total</span><b>${kg(descuentoEstiba(e))} kg</b></div>
      <div class="erow"><span>Canastillas en kilos</span><b>${kg(kilosNetosEntre23(pesoNetoEstiba(e)))}</b></div>
    </div>`;
  }).join("");

  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t.tituloDoc} ${esc(r.remision || r.id)} - Tierra Prometida</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Segoe UI",Arial,sans-serif;color:#1e2b1e;background:#f4f7f3;font-size:12px}
.sheet{max-width:960px;margin:0 auto;background:#fff}

.banner{background:linear-gradient(120deg,${t.dark},${t.mid} 60%,${t.light});color:#fff;padding:30px 34px 26px;position:relative;overflow:hidden}
.banner::after{content:"🍋";position:absolute;right:-10px;top:-22px;font-size:130px;opacity:0.12;transform:rotate(12deg)}
.banner-row{display:flex;align-items:center;justify-content:space-between;gap:16px;position:relative}
.banner img{width:58px;height:58px;object-fit:contain;background:#fff;border-radius:12px;padding:6px;box-shadow:0 4px 14px rgba(0,0,0,0.25)}
.banner h1{font-size:22px;font-weight:800;letter-spacing:0.2px}
.banner .sub{font-size:11.5px;opacity:0.88;margin-top:4px}
.banner .chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;position:relative}
.banner .chip{background:rgba(255,255,255,0.14);border:1px solid rgba(255,255,255,0.28);border-radius:20px;padding:5px 12px;font-size:10.5px;font-weight:600}

.estado-bar{margin:0 34px;margin-top:-16px;position:relative;background:${t.estadoBg};border:1px solid ${t.mid}33;color:${t.mid};border-radius:12px;padding:12px 18px;font-weight:700;font-size:12.5px;box-shadow:0 6px 18px rgba(0,0,0,0.08)}

.content{padding:28px 34px 8px}

.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:26px}
.card{background:#fbfdfb;border:1px solid #e2ede2;border-radius:12px;padding:14px 10px;text-align:center}
.card-ic{font-size:16px;margin-bottom:2px}
.card-val{font-size:18px;font-weight:800;color:${t.mid};line-height:1.15}
.card-lbl{font-size:8.5px;color:#5a5a5a;margin-top:4px;text-transform:uppercase;letter-spacing:0.4px}

h2{display:flex;align-items:center;gap:8px;color:${t.dark};font-size:13.5px;font-weight:800;margin:26px 0 12px;text-transform:uppercase;letter-spacing:0.3px}
h2::after{content:"";flex:1;height:1px;background:${t.divider}}

.info-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:8px}
.info-item{background:#fbfdfb;border:1px solid #e2ede2;border-radius:10px;padding:10px 14px}
.info-item .l{font-size:9px;color:#5a5a5a;text-transform:uppercase;letter-spacing:0.4px;margin-bottom:3px}
.info-item .v{font-size:13px;font-weight:700;color:#1a1a1a}

.estiba-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
.estiba-card{border:1px solid ${t.divider};border-left:4px solid ${t.mid};border-radius:10px;padding:12px 14px;background:#fbfdfb;break-inside:avoid}
.estiba-top{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}
.eid{font-weight:800;font-size:12px;color:${t.dark}}
.eneto{font-size:11px;font-weight:800;color:${t.mid}}
.echips{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px}
.echip{border:1px solid ${t.echipBorder};background:${t.echipBg};color:${t.mid};border-radius:6px;padding:2px 8px;font-size:9.5px;font-weight:700}
.erow{display:flex;justify-content:space-between;font-size:10.5px;color:#555;padding:3px 0;border-bottom:1px dashed #eef2ee}
.erow:last-child{border-bottom:none}
.erow b{color:#222}

.total{display:flex;justify-content:flex-end;margin-top:20px;gap:10px;flex-wrap:wrap}
.totalbox{background:${t.totalboxBg};border:2px solid ${t.mid};border-radius:10px;padding:12px 22px;text-align:right}
.totalbox.alt{background:#fbfdfb;border:1px solid #e2ede2}
.totalbox .l{font-size:10px;color:${t.mid};text-transform:uppercase;letter-spacing:0.5px}
.totalbox.alt .l{color:#5a5a5a}
.totalbox .v{font-size:22px;font-weight:800;color:${t.mid}}
.totalbox.alt .v{font-size:16px;color:#333;font-weight:800}

.obs{background:#fbfdfb;border:1px solid #e2ede2;border-left:4px solid ${t.light};border-radius:10px;padding:12px 16px;font-size:11.5px;margin-top:4px;white-space:pre-wrap;color:#333}
.firma-row{display:flex;gap:20px;margin-top:26px}
.firma-box{flex:1}
.firma-line{border-bottom:1.5px solid #b8c8b8;height:34px}
.firma-lbl{font-size:10px;color:#4a4a4a;margin-top:6px;font-weight:700;text-transform:uppercase;letter-spacing:0.4px}
.firma-val{font-size:12px;color:#222;font-weight:600;margin-top:2px}

.footer{background:${t.dark};color:rgba(255,255,255,0.85);text-align:center;font-size:10px;padding:16px;margin-top:30px}

@media print{
  body{background:#fff}
  .sheet{max-width:100%}
  .banner::after{display:none}
  @page{size:A4;margin:10mm}
}
</style></head><body>
<div class="sheet">

  <div class="banner">
    <div class="banner-row">
      <div>
        <h1>🍋 ${t.label}</h1>
        <div class="sub">Detalle de estibas, canastillas y descuentos de peso</div>
      </div>
      ${logoSrc ? `<img src="${logoSrc}" />` : ""}
    </div>
    <div class="chips">
      <span class="chip">${r.tipo === "entrada" ? "⬇️ ENTRADA DE FRUTA" : "⬆️ SALIDA DE FRUTA"}</span>
      <span class="chip">📋 Remisión ${esc(r.remision) || "—"}</span>
      <span class="chip">📅 ${fmtFecha}</span>
      <span class="chip">🪧 ${esc(r.placa) || "Sin placa"}</span>
    </div>
  </div>

  <div class="estado-bar">✅ ${r.estibas.length} estiba${r.estibas.length !== 1 ? "s" : ""} registrada${r.estibas.length !== 1 ? "s" : ""} · ${kg(r.total)} kg netos en total</div>

  <div class="content">

    <div class="cards">
      <div class="card"><div class="card-ic">🧱</div><div class="card-val">${r.estibas.length}</div><div class="card-lbl">Estibas</div></div>
      <div class="card"><div class="card-ic">📦</div><div class="card-val">${canastillasTotal.toLocaleString("es-CO")}</div><div class="card-lbl">Canastillas</div></div>
      <div class="card"><div class="card-ic">⚖️</div><div class="card-val">${kg(pesoBrutoTotal)}</div><div class="card-lbl">Peso bruto (kg)</div></div>
      <div class="card"><div class="card-ic">✅</div><div class="card-val">${kg(r.total)}</div><div class="card-lbl">Peso neto (kg)</div></div>
    </div>

    <h2>🚚 Datos del transporte</h2>
    <div class="info-grid">
      <div class="info-item"><div class="l">Conductor</div><div class="v">${esc(r.conductor) || "—"}</div></div>
      <div class="info-item"><div class="l">Cédula conductor</div><div class="v">${esc(r.cedulaConductor) || "—"}</div></div>
      <div class="info-item"><div class="l">Origen</div><div class="v">${esc(r.origen) || "—"}</div></div>
      <div class="info-item"><div class="l">Proveedor</div><div class="v">${esc(r.proveedor) || "—"}</div></div>
      <div class="info-item"><div class="l">N° de lote</div><div class="v">${esc(r.lote) || "—"}</div></div>
      <div class="info-item"><div class="l">Supervisor</div><div class="v">${esc(r.supervisor) || "—"}</div></div>
      <div class="info-item"><div class="l">Hora inicio — Hora fin</div><div class="v">${esc(r.horaInicio) || "—"} — ${esc(r.horaFin) || "—"}</div></div>
    </div>

    <h2>🧱 Detalle de estibas</h2>
    <div class="estiba-grid">
      ${estibaCards}
    </div>

    <div class="total">
      <div class="totalbox alt"><div class="l">Peso bruto</div><div class="v">${kg(pesoBrutoTotal)} kg</div></div>
      <div class="totalbox alt"><div class="l">Descuento total</div><div class="v">${kg(descuentoTotal)} kg</div></div>
      <div class="totalbox"><div class="l">Total peso neto</div><div class="v">${kg(r.total)} kg</div></div>
      <div class="totalbox alt"><div class="l">Canastillas en kilos</div><div class="v">${kg(kilosNetosEntre23(r.total))}</div></div>
    </div>

    ${r.observaciones ? `
    <h2>📝 Observaciones</h2>
    <div class="obs">${esc(r.observaciones).replace(/\n/g,"<br>")}</div>
    ` : ""}

    <div class="firma-row">
      <div class="firma-box">
        <div class="firma-line"></div>
        <div class="firma-lbl">Conductor</div>
        <div class="firma-val">${esc(r.conductor) || "—"}</div>
      </div>
      <div class="firma-box">
        <div class="firma-line"></div>
        <div class="firma-lbl">Supervisor</div>
        <div class="firma-val">${esc(r.supervisor) || "—"}</div>
      </div>
    </div>

  </div>

  <div class="footer">Tierra Prometida Trading 🍋 · JARVIS · Informe generado el ${new Date().toLocaleDateString("es-CO")} a las ${new Date().toLocaleTimeString("es-CO",{hour:"2-digit",minute:"2-digit"})}</div>
</div>
</body></html>`;
  return html;
}

async function generarInformeGeneralHTML(recs, desde, hasta, tipo) {
  const logoSrc = await cargarLogoBase64();
  const t = TEMA_RECEPCION[tipo] || TEMA_RECEPCION.entrada;
  const nombrePlural = tipo === "salida" ? "Salidas" : "Entradas";
  const fmt = (f) => f ? new Date(f + "T12:00:00").toLocaleDateString("es-CO", { day:"2-digit", month:"long", year:"numeric" }) : "";
  const totalNeto    = recs.reduce((a, r) => a + num(r.total), 0);
  const totalEstibas = recs.reduce((a, r) => a + (r.estibas?.length || 0), 0);
  const totalCanastillas = recs.reduce((a, r) => a + (r.estibas || []).reduce((s, e) => s + canastillasDeEstiba(e).reduce((x, c) => x + num(c.cantidad), 0), 0), 0);
  const totalCanastillasKg = kilosNetosEntre23(totalNeto);
  const promedio      = recs.length ? totalNeto / recs.length : 0;

  const filas = recs.map(r => `
    <tr>
      <td>${esc(r.remision) || "—"}</td>
      <td>${esc(r.fecha) || "—"}</td>
      <td>${esc(r.placa) || "—"}</td>
      <td>${esc(r.proveedor) || "—"}</td>
      <td>${esc(r.lote) || "—"}</td>
      <td>${esc(r.supervisor) || "—"}</td>
      <td style="text-align:center">${r.estibas?.length || 0}</td>
      <td style="text-align:right;font-weight:700;color:${t.mid}">${kg(r.total)}</td>
      <td style="text-align:right;font-weight:700;color:#845EF7">${kg(kilosNetosEntre23(r.total))}</td>
    </tr>`).join("");

  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Informe General de ${nombrePlural} - Tierra Prometida</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Segoe UI",Arial,sans-serif;color:#1e2b1e;background:#f4f7f3;font-size:12px}
.sheet{max-width:960px;margin:0 auto;background:#fff}

.banner{background:linear-gradient(120deg,${t.dark},${t.mid} 60%,${t.light});color:#fff;padding:30px 34px 26px;position:relative;overflow:hidden}
.banner::after{content:"🍋";position:absolute;right:-10px;top:-22px;font-size:130px;opacity:0.12;transform:rotate(12deg)}
.banner-row{display:flex;align-items:center;justify-content:space-between;gap:16px;position:relative}
.banner img{width:58px;height:58px;object-fit:contain;background:#fff;border-radius:12px;padding:6px;box-shadow:0 4px 14px rgba(0,0,0,0.25)}
.banner h1{font-size:22px;font-weight:800;letter-spacing:0.2px}
.banner .sub{font-size:11.5px;opacity:0.88;margin-top:4px}
.banner .chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;position:relative}
.banner .chip{background:rgba(255,255,255,0.14);border:1px solid rgba(255,255,255,0.28);border-radius:20px;padding:5px 12px;font-size:10.5px;font-weight:600}

.content{padding:28px 34px 8px}

.cards{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;margin-bottom:26px;margin-top:-16px;position:relative}
.card{background:#fbfdfb;border:1px solid #e2ede2;border-radius:12px;padding:14px 10px;text-align:center;box-shadow:0 6px 18px rgba(0,0,0,0.05)}
.card-ic{font-size:16px;margin-bottom:2px}
.card-val{font-size:18px;font-weight:800;color:${t.mid};line-height:1.15}
.card-lbl{font-size:8.5px;color:#5a5a5a;margin-top:4px;text-transform:uppercase;letter-spacing:0.4px}

h2{display:flex;align-items:center;gap:8px;color:${t.dark};font-size:13.5px;font-weight:800;margin:26px 0 12px;text-transform:uppercase;letter-spacing:0.3px}
h2::after{content:"";flex:1;height:1px;background:${t.divider}}

table{width:100%;border-collapse:collapse;font-size:11px}
th{background:${t.mid};color:#fff;padding:8px 9px;text-align:left;border:1px solid ${t.dark}}
td{padding:7px 9px;border:1px solid #e2ede2}
tr:nth-child(even) td{background:#fbfdfb}
tfoot td{background:${t.totalboxBg};font-weight:800;border-top:2px solid ${t.mid}}

.footer{background:${t.dark};color:rgba(255,255,255,0.85);text-align:center;font-size:10px;padding:16px;margin-top:30px}

@media print{
  body{background:#fff}
  .sheet{max-width:100%}
  .banner::after{display:none}
  @page{size:A4;margin:10mm}
}
</style></head><body>
<div class="sheet">

  <div class="banner">
    <div class="banner-row">
      <div>
        <h1>${tipo === "salida" ? "⬆️" : "⬇️"} Informe General de ${nombrePlural}</h1>
        <div class="sub">${nombrePlural} de fruta, estibas y peso neto</div>
      </div>
      ${logoSrc ? `<img src="${logoSrc}" />` : ""}
    </div>
    <div class="chips">
      <span class="chip">📅 ${desde || hasta ? `${fmt(desde) || "Inicio"} — ${fmt(hasta) || "Hoy"}` : `Últimas ${recs.length} registradas`}</span>
      <span class="chip">${tipo === "salida" ? "⬆️" : "⬇️"} ${recs.length} ${nombrePlural.toLowerCase()}</span>
    </div>
  </div>

  <div class="content">

    <div class="cards">
      <div class="card"><div class="card-ic">🍋</div><div class="card-val">${recs.length}</div><div class="card-lbl">${nombrePlural}</div></div>
      <div class="card"><div class="card-ic">🧱</div><div class="card-val">${totalEstibas}</div><div class="card-lbl">Estibas totales</div></div>
      <div class="card"><div class="card-ic">📦</div><div class="card-val">${totalCanastillas.toLocaleString("es-CO")}</div><div class="card-lbl">Canastillas totales</div></div>
      <div class="card"><div class="card-ic">⚖️</div><div class="card-val">${totalNeto.toLocaleString("es-CO",{maximumFractionDigits:1})}</div><div class="card-lbl">Kg netos totales</div></div>
      <div class="card"><div class="card-ic">📊</div><div class="card-val">${kg(promedio)}</div><div class="card-lbl">Kg promedio</div></div>
      <div class="card"><div class="card-ic">🧺</div><div class="card-val" style="color:#845EF7">${kg(totalCanastillasKg)}</div><div class="card-lbl">Canastillas en kilos</div></div>
    </div>

    <h2>📋 Detalle de ${nombrePlural.toLowerCase()}</h2>
    <table>
      <thead>
        <tr>
          <th>Remisión</th><th>Fecha</th><th>Placa</th><th>Proveedor</th><th>Lote</th><th>Supervisor</th><th style="text-align:center">Estibas</th><th style="text-align:right">Peso neto</th><th style="text-align:right">Canastillas en kg</th>
        </tr>
      </thead>
      <tbody>
        ${filas || `<tr><td colspan="9" style="text-align:center;color:#999;padding:16px">Sin ${nombrePlural.toLowerCase()} en el rango seleccionado</td></tr>`}
      </tbody>
      ${recs.length ? `<tfoot><tr><td colspan="7" style="text-align:right">TOTAL · Promedio ${kg(promedio)} kg/recepción</td><td style="text-align:right;color:${t.mid}">${kg(totalNeto)} kg</td><td style="text-align:right;color:#845EF7">${kg(totalCanastillasKg)} kg</td></tr></tfoot>` : ""}
    </table>

  </div>

  <div class="footer">Tierra Prometida Trading 🍋 · JARVIS · Informe generado el ${new Date().toLocaleDateString("es-CO")} a las ${new Date().toLocaleTimeString("es-CO",{hour:"2-digit",minute:"2-digit"})}</div>
</div>
</body></html>`;
  return html;
}

// Datos comunes a las dos versiones de tirilla (Rollo y Word) — el QR
// necesita el id ya guardado en Supabase, sin él no se podría buscar después.
async function datosTirillaEstiba(form, e, recepcionId) {
  const logoSrc = await cargarLogoBase64();
  const cantCanastillas = canastillasDeEstiba(e).reduce((s, c) => s + num(c.cantidad), 0);
  const qrTexto   = textoQrEstiba(recepcionId, e.numero);
  const qrDataUrl = await QRCode.toDataURL(qrTexto, { errorCorrectionLevel: "M", margin: 1, width: 320 });
  const fechaFmt  = form.fecha ? new Date(form.fecha + "T12:00:00").toLocaleDateString("es-CO", { day:"2-digit", month:"2-digit", year:"numeric" }) : "—";
  const filas = [
    ["Fecha de ingreso", fechaFmt],
    ["Hora", form.horaInicio || "—"],
    ["Remisión N°", form.remision || "—"],
    ["N° de Estiba", e.numero],
    ["N° de Canastillas", cantCanastillas.toLocaleString("es-CO")],
    ["Proveedor", form.proveedor || "—"],
    ["Peso Neto", `${kg(pesoNetoEstiba(e))} kg`],
  ];
  return { logoSrc, qrDataUrl, filas };
}

// Tirilla para impresora de rollo (Rollo) — formato angosto tipo térmica
// (100x50mm), idénticas medidas a las que ya usamos en el QR de pallets.
async function buildTirillaEstibaRollo(form, e, recepcionId) {
  const { logoSrc, qrDataUrl, filas } = await datosTirillaEstiba(form, e, recepcionId);
  const filasHtml = filas.map(([l, v]) => `<div class="frow"><span class="flbl">${esc(l)}</span><span class="fval">${esc(v)}</span></div>`).join("");

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<title>Tirilla Estiba ${recepcionId}-${e.numero}</title>
<style>
  *{box-sizing:border-box}
  @page{size:100mm 50mm;margin:0}
  html,body{margin:0;padding:0}
  body{font-family:Arial,sans-serif;color:#111;width:100mm;height:50mm}
  .box{width:100mm;height:50mm;padding:1.8mm;display:flex;gap:2.5mm;overflow:hidden}
  .left{flex:1;min-width:0;display:flex;flex-direction:column}
  .top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:0.5mm solid #111;padding-bottom:0.4mm;margin-bottom:1mm}
  .brand{display:flex;align-items:center;gap:1.3mm;min-width:0}
  .brand img{width:6.5mm;height:6.5mm;object-fit:contain;flex-shrink:0}
  .brand .nom{font-size:2.8mm;font-weight:800;line-height:1.15}
  .brand .sub{font-size:2mm;color:#555;font-weight:600}
  .estiba-no{text-align:right;flex-shrink:0}
  .estiba-no .lbl{font-size:2mm;color:#555;font-weight:800;letter-spacing:0.3mm}
  .estiba-no .num{font-size:8mm;font-weight:900;line-height:0.85}
  .frow{display:flex;justify-content:space-between;align-items:baseline;padding:0.5mm 0;border-bottom:0.25mm solid #ddd}
  .flbl{font-size:2.4mm;color:#555;font-weight:700}
  .fval{font-size:2.9mm;font-weight:800;color:#111;text-align:right}
  .right{width:30mm;flex-shrink:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1mm}
  .right img{width:28mm;height:28mm}
  .qr-lbl{font-size:1.9mm;color:#777;text-align:center;line-height:1.2;font-weight:600}
  @media print{ body{padding:0} }
</style></head>
<body>
  <div class="box">
    <div class="left">
      <div class="top">
        <div class="brand">
          ${logoSrc ? `<img src="${logoSrc}"/>` : ""}
          <div>
            <div class="nom">TIERRA PROMETIDA</div>
            <div class="sub">Recepción de fruta</div>
          </div>
        </div>
        <div class="estiba-no">
          <div class="lbl">ESTIBA</div>
          <div class="num">${e.numero}</div>
        </div>
      </div>
      ${filasHtml}
    </div>

    <div class="right">
      <img src="${qrDataUrl}" alt="QR estiba ${e.numero}" />
      <div class="qr-lbl">Escanear al usar la estiba</div>
    </div>
  </div>
</body></html>`;
}

// Tirilla para impresora normal (Word) — hoja carta con la etiqueta
// ocupando 1/6 de página (2 columnas x 3 filas), el resto de la hoja queda
// en blanco. Pensada para imprimirse desde cualquier impresora de oficina.
async function buildTirillaEstibaWord(form, e, recepcionId) {
  const { logoSrc, qrDataUrl, filas } = await datosTirillaEstiba(form, e, recepcionId);
  const filasHtml = filas.map(([l, v]) => `<div class="frow"><span class="flbl">${esc(l)}</span><span class="fval">${esc(v)}</span></div>`).join("");

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<title>Tirilla Estiba ${recepcionId}-${e.numero} (hoja carta)</title>
<style>
  *{box-sizing:border-box}
  @page{size:letter;margin:0}
  html,body{margin:0;padding:0}
  body{font-family:Arial,sans-serif;color:#111}
  .page{width:8.5in;height:11in;display:grid;grid-template-columns:repeat(2,4.25in);grid-template-rows:repeat(3,3.6667in)}
  .cell{padding:0.2in;overflow:hidden}
  .label{width:100%;height:100%;border:1px solid #ccc;border-radius:0.08in;padding:0.18in;display:flex;flex-direction:column}
  .top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:1px solid #111;padding-bottom:0.06in;margin-bottom:0.1in}
  .brand{display:flex;align-items:center;gap:0.08in;min-width:0}
  .brand img{width:0.35in;height:0.35in;object-fit:contain;flex-shrink:0}
  .brand .nom{font-size:13px;font-weight:800;line-height:1.15}
  .brand .sub{font-size:10px;color:#555;font-weight:600}
  .estiba-no{text-align:right;flex-shrink:0}
  .estiba-no .lbl{font-size:9px;color:#555;font-weight:800;letter-spacing:0.5px}
  .estiba-no .num{font-size:30px;font-weight:900;line-height:0.85}
  .body-row{flex:1;display:flex;gap:0.14in}
  .info{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center}
  .frow{display:flex;justify-content:space-between;align-items:baseline;padding:0.04in 0;border-bottom:1px solid #ddd}
  .flbl{font-size:10px;color:#555;font-weight:700}
  .fval{font-size:12px;font-weight:800;color:#111;text-align:right}
  .qrbox{width:1.5in;flex-shrink:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.06in}
  .qrbox img{width:1.4in;height:1.4in}
  .qr-lbl{font-size:8px;color:#777;text-align:center;line-height:1.2;font-weight:600}
  @media print{ body{padding:0} }
</style></head>
<body>
  <div class="page">
    <div class="cell">
      <div class="label">
        <div class="top">
          <div class="brand">
            ${logoSrc ? `<img src="${logoSrc}"/>` : ""}
            <div>
              <div class="nom">TIERRA PROMETIDA</div>
              <div class="sub">Recepción de fruta</div>
            </div>
          </div>
          <div class="estiba-no">
            <div class="lbl">ESTIBA</div>
            <div class="num">${e.numero}</div>
          </div>
        </div>
        <div class="body-row">
          <div class="info">${filasHtml}</div>
          <div class="qrbox">
            <img src="${qrDataUrl}" alt="QR estiba ${e.numero}" />
            <div class="qr-lbl">Escanear al usar la estiba</div>
          </div>
        </div>
      </div>
    </div>
    <div class="cell"></div><div class="cell"></div>
    <div class="cell"></div><div class="cell"></div><div class="cell"></div>
  </div>
</body></html>`;
}

// Tirilla del lote de materia prima (código MP-MEN01-AA-JJJ-NN). El QR lleva
// el código tal cual, para que cualquier lector lo muestre legible.
// formato: "rollo" (100x50mm térmica) | "word" (hoja carta, 1/6 página).
async function buildTirillaLote(r, formato) {
  const logoSrc   = await cargarLogoBase64();
  const qrDataUrl = await QRCode.toDataURL(r.codigoLote, { errorCorrectionLevel: "M", margin: 1, width: 320 });
  const fechaFmt  = r.fecha ? new Date(r.fecha + "T12:00:00").toLocaleDateString("es-CO", { day:"2-digit", month:"2-digit", year:"numeric" }) : "—";
  const filas = [
    ["Fecha de ingreso", fechaFmt],
    ["Remisión N°", r.remision || "—"],
    ["Proveedor", r.proveedor || "—"],
    ["Predio", r.lote || "—"],
    ["Placa", r.placa || "—"],
    ["Estibas", String(r.estibas.length)],
    ["Peso Neto", `${kg(r.total)} kg`],
  ];
  const filasHtml = filas.map(([l, v]) => `<div class="frow"><span class="flbl">${esc(l)}</span><span class="fval">${esc(v)}</span></div>`).join("");
  const word = formato === "word";
  const etiqueta = `
      <div class="top">
        <div class="brand">
          ${logoSrc ? `<img src="${logoSrc}"/>` : ""}
          <div>
            <div class="nom">TIERRA PROMETIDA</div>
            <div class="sub">Lote materia prima</div>
          </div>
        </div>
      </div>
      <div class="codigo">${esc(r.codigoLote)}</div>
      <div class="body-row">
        <div class="info">${filasHtml}</div>
        <div class="qrbox"><img src="${qrDataUrl}" alt="QR lote ${esc(r.codigoLote)}" /></div>
      </div>`;

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<title>Tirilla Lote ${esc(r.codigoLote)}${word ? " (hoja carta)" : ""}</title>
<style>
  *{box-sizing:border-box}
  html,body{margin:0;padding:0}
  body{font-family:Arial,sans-serif;color:#111}
  .top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:${word ? "1px" : "0.5mm"} solid #111}
  .brand{display:flex;align-items:center;min-width:0}
  .brand img{object-fit:contain;flex-shrink:0}
  .brand .nom{font-weight:800;line-height:1.15}
  .brand .sub{color:#555;font-weight:600}
  .codigo{font-weight:900;text-align:center;letter-spacing:0.02em;white-space:nowrap}
  .body-row{flex:1;display:flex;min-height:0}
  .info{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center}
  .frow{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid #ddd}
  .flbl{color:#555;font-weight:700}
  .fval{font-weight:800;color:#111;text-align:right}
  .qrbox{flex-shrink:0;display:flex;align-items:center;justify-content:center}
  ${word ? `
  @page{size:letter;margin:0}
  .page{width:8.5in;height:11in;display:grid;grid-template-columns:repeat(2,4.25in);grid-template-rows:repeat(3,3.6667in)}
  .cell{padding:0.2in;overflow:hidden}
  .label{width:100%;height:100%;border:1px solid #ccc;border-radius:0.08in;padding:0.16in;display:flex;flex-direction:column}
  .top{padding-bottom:0.05in}
  .brand{gap:0.08in} .brand img{width:0.35in;height:0.35in}
  .brand .nom{font-size:13px} .brand .sub{font-size:10px}
  .codigo{font-size:21px;margin:0.06in 0}
  .body-row{gap:0.12in}
  .frow{padding:0.03in 0} .flbl{font-size:10px} .fval{font-size:11.5px}
  .qrbox{width:1.4in} .qrbox img{width:1.35in;height:1.35in}` : `
  @page{size:100mm 50mm;margin:0}
  body{width:100mm;height:50mm}
  .label{width:100mm;height:50mm;padding:1.8mm;display:flex;flex-direction:column;overflow:hidden}
  .top{padding-bottom:0.4mm}
  .brand{gap:1.3mm} .brand img{width:6mm;height:6mm}
  .brand .nom{font-size:2.8mm} .brand .sub{font-size:2mm}
  .codigo{font-size:5.6mm;margin:0.8mm 0}
  .body-row{gap:2.5mm}
  .frow{padding:0.35mm 0;border-bottom-width:0.25mm} .flbl{font-size:2.3mm} .fval{font-size:2.7mm}
  .qrbox{width:29mm} .qrbox img{width:28mm;height:28mm}`}
  @media print{ body{padding:0} }
</style></head>
<body>
  ${word
    ? `<div class="page"><div class="cell"><div class="label">${etiqueta}</div></div>
    <div class="cell"></div><div class="cell"></div>
    <div class="cell"></div><div class="cell"></div><div class="cell"></div></div>`
    : `<div class="label">${etiqueta}</div>`}
</body></html>`;
}

export default function RecepcionesTab({ mob }) {
  // "Asociar Contenedor" y "Verificación de Estibas" apuntan al contenedor de
  // producción (el mismo que usa Packing List, Nómina y Asistencia QR) — no
  // al booking de Logística, que es una entidad distinta con otro id. Antes
  // se usaba el booking por error, lo que hacía que Packing List nunca
  // encontrara el lote de una remisión ya "asociada".
  const { procesos: contenedoresProduccion } = useContenedores();
  const labelContenedor = (c) => c ? (c.numContenedor || `#${c.id}`) : "—";
  const [isMobLocal, setIsMobLocal] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 680
  );
  const [isLandscape, setIsLandscape] = useState(() =>
    typeof window !== "undefined" &&
    window.matchMedia("(max-height: 500px) and (orientation: landscape)").matches
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-height: 500px) and (orientation: landscape)");
    const h = () => {
      setIsMobLocal(window.innerWidth < 680);
      setIsLandscape(mq.matches);
    };
    window.addEventListener("resize", h);
    mq.addEventListener ? mq.addEventListener("change", h) : mq.addListener(h);
    return () => {
      window.removeEventListener("resize", h);
      mq.removeEventListener ? mq.removeEventListener("change", h) : mq.removeListener(h);
    };
  }, []);
  const m = mob || isMobLocal;

  // El historial NO carga todo: por defecto trae las últimas N de cada tipo, y
  // si se elige un rango de fechas la consulta se hace en la base con ese rango.
  const [filtroDesde, setFiltroDesde] = useState("");
  const [filtroHasta, setFiltroHasta] = useState("");
  const [limiteHistorial, setLimiteHistorial] = useState("5"); // últimas N de cada tipo cuando no hay rango de fechas

  const { recepciones, conocidas: recepcionesConocidas, asignaciones, loading, refrescando, errorCarga, recargar, guardarRecepcion, eliminarRecepcion, actualizarEstibas, actualizarCajasLote, generarCodigoLote, asignarCodigoLoteManual, eliminarCodigoLote, guardarAsignacion, eliminarAsignacion, obtenerRecepcionCompleta, cargarRecepcionPorId } =
    useRecepciones({ ultimas: Number(limiteHistorial), desde: filtroDesde, hasta: filtroHasta });
  const { cargarPalletsPorContenedores } = usePackingList();
  const { verificaciones, guardarVerificacion, eliminarVerificacion } = useVerificacionesEstibas();

  const [form,       setForm]       = useState(formVacio);
  const [editId,     setEditId]     = useState(null);
  const [guardando,  setGuardando]  = useState(false);
  const [guardadoOk, setGuardadoOk] = useState(false);
  const [preview,    setPreview]    = useState(null); // { url, filename }
  const previewIframeRef = useRef(null); // para imprimir lo que se ve en la vista previa
  const [subiendoFotoIdx, setSubiendoFotoIdx] = useState(null); // idx de la estiba cuya foto de peso se está procesando
  const [imagenAmpliada, setImagenAmpliada]   = useState(null); // url de la foto de peso en vista ampliada
  const [subiendoFotoComparacion, setSubiendoFotoComparacion] = useState(false); // foto(s) del cuaderno del proveedor
  const [tipoTab,    setTipoTab]     = useState("entrada"); // pestaña del historial: entradas o salidas por separado
  const [seccion,     setSeccion]     = useState("form"); // "stats" muestra las tarjetas KPI, ocultas por defecto; formulario e historial siempre visibles
  const [tabRec,      setTabRec]      = useState(0); // 0 = Recepciones, 1 = Asociar Contenedor, 2 = Verificación de Estibas, 3 = Control de Canastillas

  // ── Estilos ───────────────────────────────────────────────────
  const inp = {
    background:"rgba(255,255,255,0.07)", border:"1px solid rgba(255,255,255,0.12)",
    borderRadius:8, padding: isLandscape ? "7px 10px" : (m ? "10px 11px" : "7px 10px"), color:"white",
    fontSize: m ? 16 : 12, fontFamily:"inherit", width:"100%", minWidth:0,
    boxSizing:"border-box", minHeight: isLandscape ? 36 : (m ? 44 : 32),
  };
  const lbl = {
    fontSize: m ? 11 : 9, color:"rgba(255,255,255,0.45)",
    marginBottom:4, fontWeight:600, letterSpacing:0.3,
  };
  // Variante compacta de `inp` para las filas de tipo/cantidad de canastilla:
  // ahí caben varias filas cuando la estiba es mixta, así que necesitan menos
  // alto/relleno que un campo normal del formulario.
  const inpCan = {
    ...inp,
    padding: isLandscape ? "4px 7px" : (m ? "7px 9px" : "4px 7px"),
    minHeight: isLandscape ? 28 : (m ? 34 : 26),
  };
  // Para valores calculados de solo lectura (descuento, peso neto, canastillas
  // en kilos): no son campos donde se escribe, así que no necesitan el mismo
  // tamaño táctil que `inp` — una fuente más chica y sin overflow evita que
  // los números largos se vean apretados o se corten en móvil.
  const valBox = {
    background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.08)",
    borderRadius:8, padding: m ? "8px 10px" : "6px 8px", color:"rgba(255,255,255,0.75)",
    fontSize: m ? 13 : 11, fontFamily:"inherit", display:"flex", alignItems:"center",
    minHeight: m ? 36 : 28, boxSizing:"border-box", overflow:"hidden",
    textOverflow:"ellipsis", whiteSpace:"nowrap",
  };
  const cardS = {
    background:"rgba(255,255,255,0.03)", border:"1px solid rgba(255,255,255,0.07)",
    borderRadius:10, padding: isLandscape ? 10 : (m ? 14 : 16),
  };
  // minWidth:0 en los items del grid: por defecto un <input>/<select> le da a su
  // celda un tamaño mínimo automático basado en su ancho intrínseco, que en
  // landscape (4 columnas angostas) hace que las celdas se desborden y los
  // bordes de los campos se superpongan.
  const campoBox = { minWidth: 0 };
  // En landscape mobile hay mucho ancho pero poca altura: usar grid de 4
  // columnas (igual que desktop) en vez del de 2 columnas de portrait.
  // minmax(132px,1fr) evita que input[type=time] se achique más de lo que
  // Safari/iOS necesita para su control nativo (hora + AM/PM); por debajo de
  // ese piso Safari no lo encoge y termina dibujándolo fuera de su celda,
  // "pegando" visualmente los dos campos de hora.
  const camposCols = isLandscape ? "repeat(4, minmax(132px, 1fr))" : (m ? "1fr 1fr" : "repeat(4,1fr)");

  const totalNeto = useMemo(
    () => form.estibas.reduce((acc, e) => acc + pesoNetoEstiba(e), 0),
    [form.estibas]
  );

  const setCampo = (campo, valor) => setForm(f => ({ ...f, [campo]: valor }));

  // Campos de la inspección del vehículo. Al marcar Cumple/No cumple se
  // sugiere el concepto: cualquier "No cumple" → Rechazado; los tres en
  // "Cumple" y sin concepto aún → Aprobado. Se puede cambiar a mano después.
  const setInsp = (campo, valor) => setForm(f => {
    const n = { ...f, [campo]: valor };
    if (CHECKS_INSPECCION.some(([k]) => k === campo)) {
      const vals = CHECKS_INSPECCION.map(([k]) => n[k]);
      if (vals.includes("NC")) n.inspConcepto = "Rechazado";
      else if (vals.every(v => v === "C") && !f.inspConcepto) n.inspConcepto = "Aprobado";
    }
    return n;
  });

  const setEstiba = (idx, campo, valor) => {
    setForm(f => ({
      ...f,
      estibas: f.estibas.map((e, i) => i === idx ? { ...e, [campo]: valor } : e),
    }));
  };

  // Foto de evidencia del peso bruto — la que muestra la pesadora al pesar
  // la estiba, para poder cruzar información si hay una discrepancia después.
  const onFotoPesoSeleccionada = async (idx, ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    setSubiendoFotoIdx(idx);
    try {
      const dataUrl = await comprimirImagen(file);
      setEstiba(idx, "fotoPesoBruto", dataUrl);
    } catch {
      alert("No se pudo procesar la foto — intenta con otra imagen.");
    }
    setSubiendoFotoIdx(null);
  };
  const quitarFotoPeso = (idx) => setEstiba(idx, "fotoPesoBruto", "");
  const verImagenPeso  = (url) => { if (url) setImagenAmpliada(url); };

  // Foto(s) del cuaderno físico del proveedor — para comparar/cruzar sus
  // datos con lo registrado en el sistema. Es a nivel de toda la recepción
  // (no por estiba), y admite varias fotos por si el cuaderno tiene más de
  // una página.
  const onFotosComparacionSeleccionadas = async (ev) => {
    const files = Array.from(ev.target.files || []);
    ev.target.value = "";
    if (!files.length) return;
    setSubiendoFotoComparacion(true);
    try {
      const nuevas = await Promise.all(files.map(comprimirImagen));
      setForm(f => ({ ...f, fotosComparacionProveedor: [...(f.fotosComparacionProveedor || []), ...nuevas] }));
    } catch {
      alert("No se pudo procesar una de las fotos — intenta con otra imagen.");
    }
    setSubiendoFotoComparacion(false);
  };
  const quitarFotoComparacion = (idx) => {
    setForm(f => ({ ...f, fotosComparacionProveedor: (f.fotosComparacionProveedor || []).filter((_, i) => i !== idx) }));
  };

  // Una estiba es "mixta" cuando trae más de un tipo de canastilla (p.ej.
  // x canastillas de 2 kg + x de 2.4 kg). setCanastilla edita un tipo puntual;
  // agregar/quitarTipoCanastilla arman o deshacen la mezcla.
  const setCanastilla = (idxEstiba, idxTipo, campo, valor) => {
    setForm(f => ({
      ...f,
      estibas: f.estibas.map((e, i) => i !== idxEstiba ? e : {
        ...e,
        canastillas: canastillasDeEstiba(e).map((c, j) => j !== idxTipo ? c : { ...c, [campo]: valor }),
      }),
    }));
  };

  const agregarTipoCanastilla = (idxEstiba) => {
    setForm(f => ({
      ...f,
      estibas: f.estibas.map((e, i) => i !== idxEstiba ? e : {
        ...e,
        canastillas: [...canastillasDeEstiba(e), nuevaTipoCanastilla()],
      }),
    }));
  };

  const quitarTipoCanastilla = (idxEstiba, idxTipo) => {
    setForm(f => ({
      ...f,
      estibas: f.estibas.map((e, i) => {
        if (i !== idxEstiba) return e;
        const tipos = canastillasDeEstiba(e);
        return tipos.length <= 1 ? e : { ...e, canastillas: tipos.filter((_, j) => j !== idxTipo) };
      }),
    }));
  };

  const agregarEstiba = () => {
    setForm(f => ({ ...f, estibas: [...f.estibas, nuevaEstiba(f.estibas.length + 1)] }));
  };

  const quitarEstiba = (idx) => {
    setForm(f => {
      const restantes = f.estibas.filter((_, i) => i !== idx).map((e, i) => ({ ...e, numero: i + 1 }));
      return { ...f, estibas: restantes.length ? restantes : [nuevaEstiba(1)] };
    });
  };

  // Al desasociar una remisión de su contenedor la estiba puede quedar
  // marcada "usada" sin ninguna asignación real (la tirilla física ya se
  // botó, así que no se puede re-escanear para arreglarlo) — esto permite
  // desmarcarla a mano para poder usarla en otra cosa.
  const [desmarcandoUsada, setDesmarcandoUsada] = useState(null); // idx de la estiba en proceso

  const desmarcarEstibaUsada = async (idx) => {
    if (!editId) return;
    const e = form.estibas[idx];
    if (!e?.usada) return;
    if (!window.confirm(`¿Desmarcar la estiba #${e.numero} como usada? Quedará disponible para usarla o asociarla a otro contenedor.`)) return;
    setDesmarcandoUsada(idx);
    const recepcion = recepcionesConocidas.find(r => r.id === editId);
    if (recepcion) {
      const nuevasEstibas = recepcion.estibas.map(re => re.numero !== e.numero ? re : { ...re, usada: false, usadaPor: "", usadaEn: "" });
      await actualizarEstibas(editId, nuevasEstibas);
    }
    setForm(f => ({ ...f, estibas: f.estibas.map((it, i) => i !== idx ? it : { ...it, usada: false, usadaPor: "", usadaEn: "" }) }));
    setDesmarcandoUsada(null);
  };

  // Desmarca de un solo golpe TODAS las estibas de la recepción abierta —
  // para pruebas/ejercicios donde se necesita repetir el proceso completo,
  // sin tener que ir estiba por estiba.
  const desmarcarTodasLasEstibas = async () => {
    if (!editId) return;
    const usadasCount = form.estibas.filter(e => e.usada).length;
    if (!usadasCount) return;
    if (!window.confirm(`¿Desmarcar las ${usadasCount} estiba(s) usada(s) de esta recepción? Todas quedarán disponibles de nuevo. Esta acción no se puede deshacer.`)) return;
    setDesmarcandoUsada("todas");
    const recepcion = recepcionesConocidas.find(r => r.id === editId);
    if (recepcion) {
      const nuevasEstibas = recepcion.estibas.map(re => re.usada ? { ...re, usada: false, usadaPor: "", usadaEn: "" } : re);
      await actualizarEstibas(editId, nuevasEstibas);
    }
    setForm(f => ({ ...f, estibas: f.estibas.map(it => it.usada ? { ...it, usada: false, usadaPor: "", usadaEn: "" } : it) }));
    setDesmarcandoUsada(null);
  };

  // Versión general (no depende de tener la recepción abierta en el
  // formulario) — desmarca "usada" en varias estibas de golpe, agrupadas por
  // recepción. Se usa cuando se deshace algo que dependía de ese uso: quitar
  // una asociación a contenedor, borrar una reserva, o eliminar una
  // verificación guardada.
  const desmarcarEstibasPorPares = async (pares) => {
    const porRecepcion = new Map();
    (pares || []).forEach(({ recepcionId, numeroEstiba }) => {
      if (recepcionId == null || numeroEstiba == null) return;
      if (!porRecepcion.has(recepcionId)) porRecepcion.set(recepcionId, new Set());
      porRecepcion.get(recepcionId).add(numeroEstiba);
    });
    for (const [recepcionId, numeros] of porRecepcion) {
      const recepcion = recepcionesConocidas.find(r => r.id === recepcionId);
      if (!recepcion) continue;
      if (!recepcion.estibas.some(e => numeros.has(e.numero) && e.usada)) continue;
      const nuevasEstibas = recepcion.estibas.map(e => numeros.has(e.numero) ? { ...e, usada: false, usadaPor: "", usadaEn: "" } : e);
      await actualizarEstibas(recepcionId, nuevasEstibas);
    }
  };

  // Lo que había en el formulario justo antes de darle "Editar" (p. ej. una
  // recepción nueva a medio llenar). Cancelar la edición vuelve a eso en vez
  // de dejar el formulario en blanco — cancelar nunca toca la base de datos.
  const formAntesDeEditar = useRef(null);
  const salirDeRecepcion = () => {
    setForm(formAntesDeEditar.current || formVacio());
    formAntesDeEditar.current = null;
    setEditId(null);
  };

  const editarRecepcion = async (r) => {
    // La lista carga sin fotos (para no repetir el timeout de Recepciones);
    // al editar se trae esta fila puntual completa, con fotos incluidas.
    const completa = await obtenerRecepcionCompleta(r.id);
    if (!completa) {
      // Sin la fila completa el formulario quedaría sin fotos, y al guardar
      // se borrarían las de la recepción — mejor no abrirla.
      window.alert("No se pudo cargar la recepción completa (con sus fotos). Intenta de nuevo en unos segundos.");
      return;
    }
    const src = completa;
    if (!editId) formAntesDeEditar.current = form;
    const formCargado = {
      remision: src.remision, fecha: src.fecha, tipo: src.tipo,
      placa: src.placa, conductor: src.conductor, cedulaConductor: src.cedulaConductor || "", origen: src.origen || "",
      proveedor: src.proveedor, lote: src.lote || "", supervisor: src.supervisor,
      horaInicio: src.horaInicio, horaFin: src.horaFin, observaciones: src.observaciones || "",
      inspTipoCarga: src.inspTipoCarga || "", inspHigiene: src.inspHigiene || "", inspPiso: src.inspPiso || "",
      inspPlagas: src.inspPlagas || "", inspConcepto: src.inspConcepto || "", inspInspector: src.inspInspector || "",
      fotosComparacionProveedor: src.fotosComparacionProveedor || [],
      estibas: src.estibas.length
        ? src.estibas.map(e => ({
            numero: e.numero, pesoBruto: e.pesoBruto, fotoPesoBruto: e.fotoPesoBruto || "", estibaPlastica: e.estibaPlastica,
            pesoEstiba: e.pesoEstiba, canastillas: canastillasDeEstiba(e),
            usada: !!e.usada, usadaPor: e.usadaPor || "", usadaEn: e.usadaEn || "",
          }))
        : [nuevaEstiba(1)],
    };
    setForm(formCargado);
    setEditId(r.id);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const verInforme = async (r) => {
    const html = await generarInformeHTML(r);
    const url  = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    setPreview(prev => { if (prev) URL.revokeObjectURL(prev.url); return { url, filename: `Recepcion_${r.remision || r.id}.html` }; });
  };

  const recepcionesFiltradas = useMemo(() => {
    return recepciones.filter(r => {
      if (r.tipo !== tipoTab) return false;
      if (filtroDesde && r.fecha < filtroDesde) return false;
      if (filtroHasta && r.fecha > filtroHasta) return false;
      return true;
    });
  }, [recepciones, filtroDesde, filtroHasta, tipoTab]);

  // Lo que se pinta en la tabla: el hook ya trae solo las últimas N de cada
  // tipo, o el rango de fechas elegido — no hay que recortar más aquí.
  const recepcionesMostradas = recepcionesFiltradas;

  const verInformeGeneral = async () => {
    const html = await generarInformeGeneralHTML(recepcionesFiltradas, filtroDesde, filtroHasta, tipoTab);
    const url  = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const sufijo = filtroDesde || filtroHasta ? `${filtroDesde || "inicio"}_a_${filtroHasta || "hoy"}` : `ultimas_${recepcionesFiltradas.length}`;
    const nombreTipo = tipoTab === "salida" ? "Salidas" : "Entradas";
    setPreview(prev => { if (prev) URL.revokeObjectURL(prev.url); return { url, filename: `Informe_General_${nombreTipo}_${sufijo}.html` }; });
  };

  // Formato oficial TP-DOP-REG-013 en Excel con las entradas del filtro
  // actual (rango de fechas, o las últimas N), todas en una sola hoja.
  const [generandoFormatoInsp, setGenerandoFormatoInsp] = useState(false);
  const descargarFormatoInspeccion = async () => {
    setGenerandoFormatoInsp(true);
    try {
      const blob = await generarExcelInspeccionVehiculos(recepcionesFiltradas);
      const fechas = recepcionesFiltradas.map(r => r.fecha).filter(Boolean).sort();
      const sufijo = `${filtroDesde || fechas[0] || ""}_a_${filtroHasta || fechas[fechas.length - 1] || ""}`;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `TP-DOP-REG-013_Inspeccion_Vehiculos_${sufijo}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (err) {
      alert(`No se pudo generar el formato.

${err?.message || err}`);
    } finally {
      setGenerandoFormatoInsp(false);
    }
  };

  // El mismo formato para solo verlo: vista previa imprimible (→ PDF).
  const verFormatoInspeccion = async () => {
    const html = await generarInformeInspeccionVehiculosHtml(recepcionesFiltradas, { desde: filtroDesde, hasta: filtroHasta });
    const url  = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const fechas = recepcionesFiltradas.map(r => r.fecha).filter(Boolean).sort();
    const sufijo = `${filtroDesde || fechas[0] || ""}_a_${filtroHasta || fechas[fechas.length - 1] || ""}`;
    setPreview(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { url, filename: `TP-DOP-REG-013_Inspeccion_Vehiculos_${sufijo}.html`, titulo: "Inspección de Vehículos Entrantes — TP-DOP-REG-013" };
    });
  };

  // Solo disponible reabriendo (Editar) una recepción ya guardada — el QR
  // necesita el id real en Supabase para poder buscarla después al escanear.
  // formato: "rollo" (100x50mm térmica) | "word" (hoja carta, 1/6 página).
  const imprimirTirillaEstiba = async (e, formato) => {
    if (!editId) return;
    const html = formato === "word"
      ? await buildTirillaEstibaWord(form, e, editId)
      : await buildTirillaEstibaRollo(form, e, editId);
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    setPreview(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { url, filename: `Tirilla-Estiba-${editId}-${e.numero}-${formato}.html`, titulo: `Tirilla — Estiba #${e.numero} (${formato === "word" ? "hoja carta" : "rollo"})` };
    });
  };

  // "Generar QR del lote" — al terminar la recepción del camión. La primera
  // vez asigna el código (MP-MEN01-AA-JJJ-NN); después solo reimprime el mismo.
  const [loteQr, setLoteQr] = useState(null); // recepción (con codigoLote) cuyo QR se va a imprimir
  const [generandoLoteId, setGenerandoLoteId] = useState(null);
  const [loteRecienGuardado, setLoteRecienGuardado] = useState(null); // aviso tras guardar una entrada
  const generarQrLote = async (r) => {
    let codigo = r.codigoLote;
    if (!codigo) {
      setGenerandoLoteId(r.id);
      const res = await generarCodigoLote(r.id);
      setGenerandoLoteId(null);
      if (res.error) {
        // Respaldo: que el usuario lo escriba a mano.
        abrirLoteManual(r, `No se pudo generar el código automáticamente (${res.error}). Puedes escribirlo a mano:`);
        return;
      }
      codigo = res.codigo;
      const usuario = nombreUsuarioSesion();
      registrarActividad({
        usuario,
        modulo: "Recepción",
        accion: "generar_lote",
        detalle: `${usuario || "Alguien"} generó el lote ${codigo}${r.remision ? ` para la remisión ${r.remision}` : ""}`,
        referencia: codigo,
      });
    }
    setLoteQr({ ...r, codigoLote: codigo });
  };
  // Código manual — si la generación automática falla, o si el usuario lo
  // prefiere. Se sugiere el prefijo de hoy para que solo complete el consecutivo.
  const [loteManual, setLoteManual] = useState(null); // { r, codigo, aviso, error, guardando }
  const abrirLoteManual = (r, aviso = "") => setLoteManual({ r, codigo: prefijoLoteHoy(), aviso, error: "", guardando: false });
  const guardarLoteManual = async () => {
    if (!loteManual) return;
    const { r, codigo } = loteManual;
    setLoteManual(s => ({ ...s, guardando: true, error: "" }));
    const res = await asignarCodigoLoteManual(r.id, codigo);
    if (res.error) { setLoteManual(s => ({ ...s, guardando: false, error: res.error })); return; }
    const usuario = nombreUsuarioSesion();
    registrarActividad({
      usuario,
      modulo: "Recepción",
      accion: "generar_lote",
      detalle: `${usuario || "Alguien"} asignó a mano el lote ${res.codigo}${r.remision ? ` para la remisión ${r.remision}` : ""}`,
      referencia: res.codigo,
    });
    setLoteManual(null);
    setLoteQr({ ...r, codigoLote: res.codigo });
  };

  const borrarQrLote = async () => {
    if (!loteQr) return;
    const codigo = loteQr.codigoLote;
    if (!window.confirm(`¿Eliminar el código de lote ${codigo}?\n\nLa recepción queda sin código (se puede generar uno nuevo después, con la fecha y consecutivo de ese momento). Los pallets que ya tengan este lote asignado lo conservan.`)) return;
    const res = await eliminarCodigoLote(loteQr.id);
    if (res.error) { alert(`No se pudo eliminar el código del lote.\n\n${res.error}`); return; }
    const usuario = nombreUsuarioSesion();
    registrarActividad({
      usuario,
      modulo: "Recepción",
      accion: "eliminar_lote",
      detalle: `${usuario || "Alguien"} eliminó el lote ${codigo}${loteQr.remision ? ` de la remisión ${loteQr.remision}` : ""}`,
      referencia: codigo,
    });
    setLoteQr(null);
  };
  const imprimirTirillaLote = async (formato) => {
    if (!loteQr) return;
    const html = await buildTirillaLote(loteQr, formato);
    const url  = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    setPreview(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { url, filename: `Tirilla-Lote-${loteQr.codigoLote}-${formato}.html`, titulo: `Lote ${loteQr.codigoLote} (${formato === "word" ? "hoja carta" : "rollo"})` };
    });
    setLoteQr(null);
  };

  const descargarInforme = () => {
    if (!preview) return;
    const a = document.createElement("a");
    a.href = preview.url;
    a.download = preview.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const cerrarPreview = () => {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  const guardar = async () => {
    if (!form.fecha) {
      alert("Falta la fecha de la recepción.");
      return;
    }
    const esNueva = !editId;
    // Evidencia obligatoria del peso bruto (foto de la pesadora) — solo para
    // recepciones nuevas (no bloquea la edición de recepciones antiguas que
    // se registraron antes de exigir esta foto) y solo para el rol Operario;
    // Supervisor/Administrador/Owner pueden guardar sin ella.
    if (esNueva && rolUsuarioSesion() === "Operario") {
      const faltantes = form.estibas.filter(e => !e.fotoPesoBruto).map(e => e.numero);
      if (faltantes.length) {
        alert(`Falta tomar la foto del peso bruto en la${faltantes.length > 1 ? "s" : ""} estiba${faltantes.length > 1 ? "s" : ""} #${faltantes.join(", ")}.\n\nUsa el botón "📷 Tomar foto" en cada estiba antes de guardar.`);
        return;
      }
      // La foto del cuaderno del proveedor (sección "Comparar con proveedor")
      // queda disponible pero NO es obligatoria para guardar.
    }
    setGuardando(true);
    const estibasCalc = form.estibas.map(e => ({ ...e, descuentoEstiba: descuentoEstiba(e), pesoNeto: pesoNetoEstiba(e) }));
    let formGuardado = { ...form, estibas: estibasCalc, total: totalNeto };
    if (form.tipo !== "entrada") {
      // La inspección es solo para vehículos que entran.
      formGuardado = { ...formGuardado, ...inspeccionVacia(), inspTipoCarga: "" };
    } else if (!form.inspInspector && (form.inspHigiene || form.inspPiso || form.inspPlagas || form.inspConcepto)) {
      // Firma del inspector: si no se escribió, quien recibió (Supervisor).
      formGuardado.inspInspector = (form.supervisor || "").trim();
    }
    const ok = await guardarRecepcion(formGuardado, editId);
    setGuardando(false);
    if (ok) {
      // Recepción de camión terminada → se ofrece generar el QR del lote.
      if (form.tipo === "entrada") {
        const yaConCodigo = recepcionesConocidas.find(r => r.id === ok)?.codigoLote || "";
        setLoteRecienGuardado({ ...formGuardado, id: ok, codigoLote: yaConCodigo });
      }
      setGuardadoOk(true);
      setTimeout(() => setGuardadoOk(false), 2000);
      const usuario = nombreUsuarioSesion();
      registrarActividad({
        usuario,
        modulo: "Recepción",
        accion: esNueva ? "nueva_recepcion" : "editar_recepcion",
        detalle: `${usuario || "Alguien"} ${esNueva ? "registró" : "editó"} la recepción${form.remision ? ` de la remisión ${form.remision}` : ""}${form.proveedor ? ` (${form.proveedor})` : ""} — ${kg(totalNeto)} kg netos`,
        referencia: form.remision || "",
      });
      salirDeRecepcion();
    }
  };

  // ══════════════ VERIFICACIÓN DE ESTIBAS (se escanea la tirilla al usarla) ══════════════
  // Las tirillas se pegan a la estiba física; cuando el operario la usa, la
  // quita y la echa al buzón. Al final del proceso se recogen y se escanean
  // una por una para marcar cada estiba como "usada" — así se concilia cuáles
  // de las registradas realmente se usaron.
  const [camActiva, setCamActiva]         = useState(false);
  const [camError, setCamError]           = useState("");
  const [resultadoEstiba, setResultadoEstiba] = useState(null); // null | {estado:"no-encontrado"|"ok", recepcion, estiba}
  const [marcandoUsada, setMarcandoUsada] = useState(false);
  const [modoCantidadUsada, setModoCantidadUsada] = useState(null); // null | "parcial"
  const [cantidadRealUsada, setCantidadRealUsada] = useState("");
  const [cantidadUsadaConfirmada, setCantidadUsadaConfirmada] = useState(null); // canastillas usadas de la última marcación, para mostrar el resumen de usado/faltante
  // Acumulado de toda la sesión de verificación (escaneando o marcando manual
  // varias estibas seguidas) — se reinicia a mano con el botón del resumen.
  const [resumenVerificacion, setResumenVerificacion] = useState({ estibas: 0, canastillasUsadas: 0, canastillasFaltantes: 0, kgUsados: 0, kgFaltantes: 0 });
  const [detalleVerificacion, setDetalleVerificacion] = useState([]); // [{recepcionId, numeroEstiba}] marcadas en esta sesión — para poder revertir "usada" si se elimina la verificación guardada
  const [notaVerificacion, setNotaVerificacion]     = useState(""); // ej. contenedor o comentario de la sesión
  const [editandoVerifId, setEditandoVerifId]       = useState(null); // id de la verificación guardada que se está editando
  const [guardandoVerificacion, setGuardandoVerificacion] = useState(false);
  const [mostrarEdicionResumen, setMostrarEdicionResumen] = useState(false); // los valores del resumen solo se vuelven editables si el usuario lo pide
  // Cajas empacadas del lote de la recepción que se está viendo ahora mismo
  // — el supervisor lo escribe a mano, o el botón "Calcular" lo llena
  // sumando desde Packing List. Se resincroniza cada vez que cambia la
  // recepción mostrada (buscarEstibaPorQr / seleccionarEstibaManual).
  const [cajasLoteInput, setCajasLoteInput]     = useState("");
  const [calculandoCajasLote, setCalculandoCajasLote] = useState(false);
  const [guardandoCajasLote, setGuardandoCajasLote]   = useState(false);
  useEffect(() => {
    const r = resultadoEstiba?.estado === "ok" ? resultadoEstiba.recepcion : null;
    setCajasLoteInput(r?.cajasLote != null ? String(r.cajasLote) : "");
  }, [resultadoEstiba?.recepcion?.id]);
  const html5QrRef    = useRef(null);
  const procesandoRef = useRef(false);
  const ignoradoRef   = useRef(null);
  const READER_ID_ESTIBA = "qr-reader-estiba-verification";

  const detenerCamaraEstiba = async () => {
    try { await html5QrRef.current?.stop(); html5QrRef.current?.clear(); } catch { /* ya se había detenido */ }
    html5QrRef.current = null;
    setCamActiva(false);
  };
  useEffect(() => () => { html5QrRef.current?.stop().then(() => html5QrRef.current?.clear()).catch(() => { /* ya se había detenido */ }); }, []);

  const buscarEstibaPorQr = async (recepcionIdRaw, numeroRaw) => {
    // La tirilla puede ser de una recepción vieja que no está cargada en la
    // lista — si no está, se trae por id.
    const recepcion = recepcionesConocidas.find(r => r.id === Number(recepcionIdRaw))
      || await cargarRecepcionPorId(recepcionIdRaw);
    const estiba = recepcion?.estibas?.find(e => e.numero === Number(numeroRaw));
    setResultadoEstiba(recepcion && estiba ? { estado: "ok", recepcion, estiba } : { estado: "no-encontrado" });
  };

  const onScanEstiba = async (decodedText) => {
    if (procesandoRef.current) return;
    const primeraLinea = (decodedText || "").split("\n")[0].trim();
    const partes = primeraLinea.split("|");
    if (partes[0] !== QR_ESTIBA_PREFIX || partes.length < 3) {
      ignoradoRef.current = primeraLinea;
      return;
    }
    ignoradoRef.current = null;
    procesandoRef.current = true;
    playBeep();
    await detenerCamaraEstiba();
    await buscarEstibaPorQr(partes[1], partes[2]);
    procesandoRef.current = false;
  };

  const iniciarCamaraEstiba = async () => {
    setCamError("");
    setResultadoEstiba(null);
    ignoradoRef.current = null;
    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      const inst = new Html5Qrcode(READER_ID_ESTIBA);
      html5QrRef.current = inst;
      await inst.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: 240 },
        (decoded) => onScanEstiba(decoded),
        () => {}
      );
      setCamActiva(true);
    } catch (err) {
      setCamError(mensajeErrorCamara(err));
    }
  };

  // Si se usaron menos canastillas de las que ya tenía asignadas a un
  // contenedor, hay que reducir esa asignación a lo realmente usado — si no,
  // quedaría contado de más y el sobrante no se detectaría después. Solo se
  // ajusta automáticamente el caso normal (una sola asignación existente);
  // si hay varias (repartida a mano entre contenedores) no se toca, y el
  // sobrante que sí se detecte se resuelve con el aviso de siempre.
  const ajustarAsignacionAUsoReal = async (recepcionId, numeroEstiba, cantidadReal) => {
    const existentes = asignacionesPorEstiba(recepcionId, numeroEstiba);
    if (existentes.length === 1) {
      const asig = existentes[0];
      await eliminarAsignacion(asig.id);
      await guardarAsignacion({
        recepcionId, numeroEstiba, contenedorId: asig.contenedorId,
        cantidadCanastillas: cantidadReal, registradoPor: nombreUsuarioSesion(),
      });
    }
  };

  const marcarEstibaUsada = async (cantidadRealUsadaVal = null) => {
    if (resultadoEstiba?.estado !== "ok") return;
    setMarcandoUsada(true);
    const { recepcion, estiba } = resultadoEstiba;
    if (cantidadRealUsadaVal != null) {
      await ajustarAsignacionAUsoReal(recepcion.id, estiba.numero, cantidadRealUsadaVal);
    }
    const nuevasEstibas = recepcion.estibas.map(e => e.numero !== estiba.numero ? e : {
      ...e, usada: true, usadaPor: nombreUsuarioSesion() || "Sin nombre", usadaEn: new Date().toISOString(),
    });
    const ok = await actualizarEstibas(recepcion.id, nuevasEstibas);
    setMarcandoUsada(false);
    if (ok) {
      const totalCant = canastillasDeEstiba(estiba).reduce((s, c) => s + num(c.cantidad), 0);
      const cantidadFinal = cantidadRealUsadaVal != null ? cantidadRealUsadaVal : totalCant;
      setCantidadUsadaConfirmada(cantidadFinal);
      const uso = calcularUsoEstiba(estiba, cantidadFinal);
      setResumenVerificacion(r => ({
        estibas: r.estibas + 1,
        canastillasUsadas: r.canastillasUsadas + uso.usadas,
        canastillasFaltantes: r.canastillasFaltantes + uso.faltantes,
        kgUsados: r.kgUsados + uso.kgUsados,
        kgFaltantes: r.kgFaltantes + uso.kgFaltantes,
      }));
      setDetalleVerificacion(d => [...d, { recepcionId: recepcion.id, numeroEstiba: estiba.numero }]);
      setResultadoEstiba({ estado: "ok", recepcion: { ...recepcion, estibas: nuevasEstibas }, estiba: nuevasEstibas.find(e => e.numero === estiba.numero) });
      setModoCantidadUsada(null);
      setCantidadRealUsada("");
    }
  };

  // Si se reinicia una sesión que NUNCA se guardó como verificación, las
  // marcas de "usada" que ya se escribieron en cada estiba (al escanear o
  // marcar manual) quedarían huérfanas — sin ningún registro que las
  // respalde — si solo se limpiara el contador en pantalla. Por eso este
  // reinicio también revierte esas marcas reales. Si en cambio se estaba
  // editando una verificación YA guardada, cancelar no debe tocar datos
  // reales — solo se abandona la edición.
  const reiniciarResumenVerificacion = async () => {
    if (editandoVerifId) {
      if (!window.confirm("¿Cancelar la edición? Los cambios no guardados se perderán (la verificación ya guardada no se modifica).")) return;
      setResumenVerificacion({ estibas: 0, canastillasUsadas: 0, canastillasFaltantes: 0, kgUsados: 0, kgFaltantes: 0 });
      setDetalleVerificacion([]);
      setNotaVerificacion("");
      setEditandoVerifId(null);
      setMostrarEdicionResumen(false);
      return;
    }
    const n = resumenVerificacion.estibas;
    if (!window.confirm(`¿Reiniciar el resumen? Como todavía no lo has guardado, esto también desmarca como "usada" la${n > 1 ? "s" : ""} ${n} estiba${n > 1 ? "s" : ""} que marcaste en esta sesión, para que no queden huérfanas.`)) return;
    await desmarcarEstibasPorPares(detalleVerificacion);
    setResumenVerificacion({ estibas: 0, canastillasUsadas: 0, canastillasFaltantes: 0, kgUsados: 0, kgFaltantes: 0 });
    setDetalleVerificacion([]);
    setNotaVerificacion("");
    setEditandoVerifId(null);
    setMostrarEdicionResumen(false);
  };

  const guardarResumenVerificacion = async () => {
    setGuardandoVerificacion(true);
    const form = {
      fecha: fechaLocalISO(),
      nota: notaVerificacion,
      estibasMarcadas: resumenVerificacion.estibas,
      canastillasUsadas: resumenVerificacion.canastillasUsadas,
      canastillasFaltantes: resumenVerificacion.canastillasFaltantes,
      kgUsados: resumenVerificacion.kgUsados,
      kgFaltantes: resumenVerificacion.kgFaltantes,
      detalle: detalleVerificacion,
      registradoPor: nombreUsuarioSesion(),
    };
    const { ok } = await guardarVerificacion(form, editandoVerifId);
    setGuardandoVerificacion(false);
    if (ok) {
      setResumenVerificacion({ estibas: 0, canastillasUsadas: 0, canastillasFaltantes: 0, kgUsados: 0, kgFaltantes: 0 });
      setDetalleVerificacion([]);
      setNotaVerificacion("");
      setEditandoVerifId(null);
      setMostrarEdicionResumen(false);
    } else {
      alert("No se pudo guardar la verificación. Revisa tu conexión e intenta de nuevo.");
    }
  };

  const editarVerificacionGuardada = (v) => {
    setResumenVerificacion({
      estibas: v.estibasMarcadas, canastillasUsadas: v.canastillasUsadas, canastillasFaltantes: v.canastillasFaltantes,
      kgUsados: v.kgUsados, kgFaltantes: v.kgFaltantes,
    });
    setDetalleVerificacion(v.detalle || []);
    setNotaVerificacion(v.nota);
    setEditandoVerifId(v.id);
    setMostrarEdicionResumen(true);
    if (typeof window !== "undefined") window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
  };

  // Al eliminar una verificación guardada, se revierte el "usada" de las
  // estibas que se marcaron en esa sesión — así vuelven a quedar disponibles
  // en vez de quedar marcadas usadas sin ningún registro que lo respalde.
  const eliminarVerificacionGuardada = async (v) => {
    if (!window.confirm(`¿Eliminar esta verificación guardada (${v.fecha}${v.nota ? ` — ${v.nota}` : ""})? Las estibas que se marcaron en esa sesión volverán a quedar disponibles. Esta acción no se puede deshacer.`)) return;
    await desmarcarEstibasPorPares(v.detalle || []);
    eliminarVerificacion(v.id);
    if (editandoVerifId === v.id) reiniciarResumenVerificacion();
  };

  const [subVistaVerif, setSubVistaVerif]   = useState("escanear"); // "escanear" | "manual" | "revision" — dentro de Verificación de Estibas
  const [busquedaManualVerif, setBusquedaManualVerif] = useState("");
  const [contenedorManualId, setContenedorManualId]   = useState(""); // contenedor elegido antes de listar sus estibas pendientes
  const [vistaManualContenedor, setVistaManualContenedor] = useState("marcar"); // "marcar" | "resumen" — evita mostrar todo junto y saturar

  const escanearOtraEstiba = () => {
    setResultadoEstiba(null);
    setModoCantidadUsada(null);
    setCantidadRealUsada("");
    setCantidadUsadaConfirmada(null);
    iniciarCamaraEstiba();
  };

  // Volver desde la tarjeta de resultado a donde corresponda según el modo:
  // reinicia la cámara si se venía escaneando, o simplemente vuelve a la
  // lista si se venía marcando manual.
  const volverDesdeResultadoEstiba = () => {
    setResultadoEstiba(null);
    setModoCantidadUsada(null);
    setCantidadRealUsada("");
    setCantidadUsadaConfirmada(null);
    if (subVistaVerif === "escanear") iniciarCamaraEstiba();
  };

  // ── Marcado manual — mismo resultado que escanear el QR, pero primero se
  // elige el contenedor y de ahí salen solo las estibas asignadas a él que
  // todavía no se marcaron como usadas (para cuando no se tiene o no sirve
  // la tirilla física).
  const estibasPendientesManual = useMemo(() => {
    if (!contenedorManualId) return [];
    const match = contenedorManualId === "reserva"
      ? (a) => a.contenedorId == null
      : (a) => a.contenedorId === Number(contenedorManualId);
    const vistas = new Set();
    const lista = [];
    asignaciones.filter(match).forEach(a => {
      const recepcion = recepcionesConocidas.find(r => r.id === a.recepcionId);
      const estiba = recepcion?.estibas.find(e => e.numero === a.numeroEstiba);
      if (!recepcion || !estiba || estiba.usada) return;
      const clave = `${recepcion.id}-${estiba.numero}`;
      if (vistas.has(clave)) return; // por si quedó más de una asignación de la misma estiba a este contenedor
      vistas.add(clave);
      lista.push({ recepcion, estiba });
    });
    lista.sort((a, b) => (a.recepcion.fecha || "").localeCompare(b.recepcion.fecha || "") || a.estiba.numero - b.estiba.numero);
    const q = busquedaManualVerif.trim().toLowerCase();
    if (!q) return lista;
    return lista.filter(({ recepcion }) =>
      (recepcion.remision || "").toLowerCase().includes(q) ||
      (recepcion.proveedor || "").toLowerCase().includes(q) ||
      (recepcion.placa || "").toLowerCase().includes(q)
    );
  }, [recepcionesConocidas, asignaciones, contenedorManualId, busquedaManualVerif]);

  const seleccionarEstibaManual = (recepcion, estiba) => {
    setCantidadUsadaConfirmada(null);
    setResultadoEstiba({ estado: "ok", recepcion, estiba });
  };

  // Corrige desde la tabla de "Ver resumen" una estiba que quedó marcada
  // usada sin ninguna asignación/verificación real detrás (ej. de pruebas
  // viejas) — así vuelve a aparecer disponible en "Marcar estibas".
  const [desmarcandoResumenId, setDesmarcandoResumenId] = useState(null);
  const desmarcarDesdeResumenManual = async (fila) => {
    const clave = `${fila.recepcionId}-${fila.numeroEstiba}`;
    setDesmarcandoResumenId(clave);
    await desmarcarEstibasPorPares([{ recepcionId: fila.recepcionId, numeroEstiba: fila.numeroEstiba }]);
    setDesmarcandoResumenId(null);
  };

  // Información agregada del contenedor elegido en "Marcar manual" — todas
  // sus asignaciones (usadas y pendientes), con el detalle de qué recepción
  // aportó cada una, y los totales de kilos/canastillas.
  const infoContenedorManual = useMemo(() => {
    if (!contenedorManualId) return null;
    const match = contenedorManualId === "reserva"
      ? (a) => a.contenedorId == null
      : (a) => a.contenedorId === Number(contenedorManualId);
    const filas = asignaciones.filter(match).map(a => {
      const recepcion = recepcionesConocidas.find(r => r.id === a.recepcionId) || null;
      const estiba = recepcion?.estibas.find(e => e.numero === a.numeroEstiba) || null;
      const uso = estiba ? calcularUsoEstiba(estiba, a.cantidadCanastillas) : null;
      return { ...a, recepcion, estiba, kgAsignados: uso ? uso.kgUsados : 0 };
    }).sort((a, b) => (a.recepcion?.fecha || "").localeCompare(b.recepcion?.fecha || ""));
    const totalCanastillas = filas.reduce((s, f) => s + (Number(f.cantidadCanastillas) || 0), 0);
    const totalKg = filas.reduce((s, f) => s + f.kgAsignados, 0);
    const contenedorInfo = contenedorManualId === "reserva" ? null : contenedoresProduccion.find(c => c.id === Number(contenedorManualId));
    const fechaContenedor = contenedorInfo?.fecha || "";
    return { filas, totalCanastillas, totalKg, fechaContenedor, contenedorInfo };
  }, [asignaciones, recepcionesConocidas, contenedorManualId, contenedoresProduccion]);

  // ══════════════ ASOCIAR CONTENEDOR (remisión completa → contenedor) ══════════════
  // Se asocia la remisión completa: cada estiba queda asignada al contenedor
  // con su cantidad total de canastillas. Si al validar el uso (Verificación
  // de Estibas) resulta que no se usó todo, ahí se ajusta y aparece el
  // sobrante para reasignar a otro contenedor o dejar en reserva.
  const [busquedaAsoc, setBusquedaAsoc]     = useState("");
  const [limiteHistorialAsoc, setLimiteHistorialAsoc] = useState("5"); // mismo patrón que "Ver últimas" del listado principal
  const [filtroDesdeAsoc, setFiltroDesdeAsoc] = useState("");
  const [filtroHastaAsoc, setFiltroHastaAsoc] = useState("");
  // Lista propia de esta pestaña: se consulta en la base con su rango/búsqueda
  // (y solo mientras la pestaña está abierta). Las asignaciones y las
  // recepciones referenciadas las sigue trayendo la consulta principal.
  const { recepciones: recepcionesAsoc, refrescando: refrescandoAsoc, errorCarga: errorCargaAsoc, recargar: recargarAsoc } = useRecepciones({
    ultimas: Number(limiteHistorialAsoc), desde: filtroDesdeAsoc, hasta: filtroHastaAsoc, busqueda: busquedaAsoc,
    conAsignaciones: false, activo: tabRec === 1,
  });
  // Recuerda las recepciones vistas aquí: una remisión seleccionada debe poder
  // asociarse aunque después el filtro/búsqueda ya no la muestre.
  const recepcionesAsocCache = useRef(new Map());
  useEffect(() => { recepcionesAsoc.forEach(r => recepcionesAsocCache.current.set(r.id, r)); }, [recepcionesAsoc]);
  const [seleccionAsoc, setSeleccionAsoc]   = useState([]); // ids de recepciones elegidas
  const [contenedorAsocSel, setContenedorAsocSel] = useState("");
  const [guardandoAsociacion, setGuardandoAsociacion] = useState(false);

  const asignacionesPorEstiba = (recepcionId, numeroEstiba) =>
    asignaciones.filter(a => a.recepcionId === recepcionId && a.numeroEstiba === numeroEstiba);
  const cantidadAsignadaEstiba = (recepcionId, numeroEstiba) =>
    asignacionesPorEstiba(recepcionId, numeroEstiba).reduce((s, a) => s + (Number(a.cantidadCanastillas) || 0), 0);

  // Contenedores (todos, de cualquier estiba) a los que fue esta remisión —
  // para saber en qué packing lists buscar las cajas de su lote.
  const contenedoresDeRecepcion = (recepcionId) => [...new Set(
    asignaciones.filter(a => a.recepcionId === recepcionId && a.contenedorId != null).map(a => a.contenedorId)
  )];

  // Suma, en Packing List, todas las filas de calibre marcadas con el lote
  // de esta remisión, en cualquier contenedor al que haya ido — es la misma
  // cuenta que ya muestra el informe de planta, disponible aquí también
  // para que el supervisor la vea (o la corrija) al verificar.
  const calcularCajasLote = async (recepcion) => {
    if (!recepcion.lote && !recepcion.codigoLote) return;
    const contenedorIds = contenedoresDeRecepcion(recepcion.id);
    if (!contenedorIds.length) {
      alert("Esta remisión todavía no está asociada a ningún contenedor — no hay cajas empacadas que sumar todavía.");
      return;
    }
    setCalculandoCajasLote(true);
    try {
      const { data, error } = await cargarPalletsPorContenedores(contenedorIds);
      if (error) { alert("No se pudo calcular: " + error.message); return; }
      let total = 0;
      (data || []).forEach(pl => (pl.pallets || []).forEach(p => (p.calibres || []).forEach(c => {
        // Pallets marcados con el código de lote, o con el predio (forma vieja).
        if (c.lote && (c.lote === recepcion.codigoLote || c.lote === recepcion.lote)) total += Number(c.cajas || 0);
      })));
      setCajasLoteInput(String(total));
    } finally {
      setCalculandoCajasLote(false);
    }
  };

  const guardarCajasLote = async (recepcionId) => {
    setGuardandoCajasLote(true);
    const valor = cajasLoteInput.trim() === "" ? null : Number(cajasLoteInput);
    await actualizarCajasLote(recepcionId, valor);
    setGuardandoCajasLote(false);
  };

  // Canastillas que quedaron "en reserva" (sobrante de una estiba que se dejó
  // sin contenedor) — disponibles para asignar a otro contenedor más tarde.
  const asignacionesEnReserva = useMemo(() => {
    return asignaciones
      .filter(a => a.contenedorId == null)
      .map(a => {
        const recepcion = recepcionesConocidas.find(r => r.id === a.recepcionId) || null;
        const estiba = recepcion?.estibas.find(e => e.numero === a.numeroEstiba) || null;
        return { ...a, recepcion, estiba };
      })
      .filter(a => a.recepcion && a.estiba)
      .sort((a, b) => (a.recepcion.fecha || "").localeCompare(b.recepcion.fecha || ""));
  }, [asignaciones, recepcionesConocidas]);

  const [reasignandoId, setReasignandoId] = useState(null); // id de la asignación en reserva que se está pasando a un contenedor
  const [contenedorReasignarSel, setContenedorReasignarSel] = useState("");
  const [guardandoReasignacion, setGuardandoReasignacion] = useState(false);

  const reasignarReservaAContenedor = async (asignacion) => {
    if (!contenedorReasignarSel) return;
    setGuardandoReasignacion(true);
    await eliminarAsignacion(asignacion.id);
    await guardarAsignacion({
      recepcionId: asignacion.recepcionId, numeroEstiba: asignacion.numeroEstiba,
      contenedorId: contenedorReasignarSel, cantidadCanastillas: asignacion.cantidadCanastillas,
      registradoPor: nombreUsuarioSesion(),
    });
    setGuardandoReasignacion(false);
    setReasignandoId(null);
    setContenedorReasignarSel("");
  };

  // Al eliminar una reserva sin asignarla a ningún contenedor, también se
  // desmarca esa estiba como usada (ya no queda ninguna asignación real que
  // la respalde).
  const eliminarReservaYDesmarcar = async (asignacion) => {
    await eliminarAsignacion(asignacion.id);
    await desmarcarEstibasPorPares([{ recepcionId: asignacion.recepcionId, numeroEstiba: asignacion.numeroEstiba }]);
  };

  const recepcionesAsocFiltradas = useMemo(() => {
    const q = busquedaAsoc.trim().toLowerCase();
    return recepcionesAsoc.filter(r => {
      if (filtroDesdeAsoc && r.fecha < filtroDesdeAsoc) return false;
      if (filtroHastaAsoc && r.fecha > filtroHastaAsoc) return false;
      if (!q) return true;
      return [r.remision, r.proveedor, r.placa, r.lote].some(v => (v || "").toLowerCase().includes(q));
    });
  }, [recepcionesAsoc, busquedaAsoc, filtroDesdeAsoc, filtroHastaAsoc]);

  // Igual que el listado principal: la consulta ya trae solo lo pedido.
  const recepcionesAsocMostradas = recepcionesAsocFiltradas;

  const estadoAsociacionRecepcion = (r) => {
    // Las estibas sin canastillas cargadas no cuentan: no hay nada que asociar.
    const estibasConCarga = r.estibas.filter(e => canastillasDeEstiba(e).reduce((s, c) => s + num(c.cantidad), 0) > 0);
    if (!estibasConCarga.length) return "sin-estibas";
    const asociadas = estibasConCarga.filter(e => asignacionesPorEstiba(r.id, e.numero).length > 0).length;
    if (asociadas === 0) return "sin-asociar";
    return asociadas === estibasConCarga.length ? "asociada" : "parcial";
  };

  const toggleSeleccionAsoc = (id) => {
    setSeleccionAsoc(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  // Asocia cada remisión elegida por completo: por cada estiba que aún no
  // tenga ninguna asignación, crea una con su cantidad total de canastillas
  // hacia el contenedor elegido. Las estibas que ya tienen asignación se
  // saltan (no se duplican).
  const asociarRemisionesSeleccionadas = async () => {
    if (!contenedorAsocSel || seleccionAsoc.length === 0) return;
    setGuardandoAsociacion(true);
    let hechas = 0, fallidas = 0, primerError = null;
    for (const recepcionId of seleccionAsoc) {
      const rec = recepcionesAsocCache.current.get(recepcionId) || recepcionesConocidas.find(r => r.id === recepcionId);
      if (!rec) continue;
      for (const e of rec.estibas) {
        if (asignacionesPorEstiba(recepcionId, e.numero).length > 0) continue;
        const total = canastillasDeEstiba(e).reduce((s, c) => s + num(c.cantidad), 0);
        if (total <= 0) continue;
        const { ok, error } = await guardarAsignacion({
          recepcionId, numeroEstiba: e.numero, contenedorId: contenedorAsocSel,
          cantidadCanastillas: total, registradoPor: nombreUsuarioSesion(),
        });
        if (ok) hechas++; else { fallidas++; primerError = primerError || error; }
      }
    }
    setGuardandoAsociacion(false);
    setSeleccionAsoc([]);
    setContenedorAsocSel("");
    if (fallidas > 0) {
      alert(`Se asociaron ${hechas}, pero ${fallidas} fallaron.\n\n${primerError?.message || "Error desconocido"}`);
    } else if (hechas === 0) {
      alert("No había nada nuevo para asociar (revisa si esas remisiones ya estaban asociadas, o si sus estibas no tienen canastillas cargadas).");
    }
  };

  // Quita todas las asignaciones (a cualquier contenedor, o en reserva) de
  // las remisiones seleccionadas — para deshacer asociaciones de prueba o
  // corregir un error, sin tener que borrar fila por fila en Revisión. También
  // revierte el "usada" de esas estibas, para que no queden marcadas usadas
  // sin ninguna asignación real detrás.
  const desasociarRemisionesSeleccionadas = async () => {
    if (seleccionAsoc.length === 0) return;
    if (!window.confirm(`¿Quitar toda la asociación a contenedor de ${seleccionAsoc.length} remisión(es) seleccionada(s)? Las estibas afectadas que ya estaban marcadas usadas volverán a quedar disponibles. Esta acción no se puede deshacer.`)) return;
    setGuardandoAsociacion(true);
    const aEliminar = asignaciones.filter(a => seleccionAsoc.includes(a.recepcionId));
    for (const a of aEliminar) {
      await eliminarAsignacion(a.id);
    }
    await desmarcarEstibasPorPares(aEliminar.map(a => ({ recepcionId: a.recepcionId, numeroEstiba: a.numeroEstiba })));
    setGuardandoAsociacion(false);
    setSeleccionAsoc([]);
  };


  // ── Excedente al validar uso (Verificación de Estibas) ──────────────────
  // Al confirmar que una estiba se usó, si no todas sus canastillas quedaron
  // asignadas a un contenedor, se pregunta qué hacer con las que sobran:
  // asignarlas a otro contenedor ahí mismo, o dejarlas en reserva.
  const [modoSobranteEstiba, setModoSobranteEstiba] = useState(null); // null | "elegir"
  const [contenedorSobranteId, setContenedorSobranteId] = useState("");
  const [guardandoSobrante, setGuardandoSobrante]       = useState(false);

  const dejarSobranteComoReserva = async (recepcionId, numeroEstiba, cantidad) => {
    setGuardandoSobrante(true);
    await guardarAsignacion({
      recepcionId, numeroEstiba, contenedorId: null, cantidadCanastillas: cantidad,
      registradoPor: nombreUsuarioSesion(), obs: "Reserva (excedente al validar uso)",
    });
    setGuardandoSobrante(false);
  };

  const asignarSobranteAContenedor = async (recepcionId, numeroEstiba, cantidad) => {
    if (!contenedorSobranteId) return;
    setGuardandoSobrante(true);
    const { ok, error } = await guardarAsignacion({
      recepcionId, numeroEstiba, contenedorId: contenedorSobranteId, cantidadCanastillas: cantidad,
      registradoPor: nombreUsuarioSesion(),
    });
    setGuardandoSobrante(false);
    if (ok) { setModoSobranteEstiba(null); setContenedorSobranteId(""); }
    else alert("No se pudo asignar el sobrante: " + (error?.message || "error desconocido"));
  };

  if (loading) return <LimonLoader texto="Cargando recepciones" />;

  return (
    <div style={{ display:"flex", flexDirection:"column", gap:16 }}>

      {/* ── Tab strip ── */}
      <div style={{ display:"flex", gap:4, overflowX:"auto", paddingBottom:2 }}>
        {["📋 Recepciones", "📦 Asociar Contenedor", "🔎 Verificación de Estibas", "🧺 Control de Canastillas"].map((t, i) => (
          <button key={i} onClick={() => { setTabRec(i); if (i !== 2) detenerCamaraEstiba(); }} style={{
            background: tabRec === i ? "rgba(132,94,247,0.15)" : "rgba(255,255,255,0.04)",
            border: `1px solid ${tabRec === i ? "#845EF790" : "rgba(255,255,255,0.07)"}`,
            borderTop: `2px solid ${tabRec === i ? "#845EF7" : "transparent"}`,
            borderRadius:8, padding:"8px 13px", cursor:"pointer",
            color: tabRec === i ? "#a78bfa" : "rgba(255,255,255,0.42)",
            fontWeight:700, fontSize:12, whiteSpace:"nowrap", flexShrink:0, fontFamily:"inherit",
          }}>{t}</button>
        ))}
      </div>

      {tabRec === 0 && (<>

      {/* ── Botón discreto para revelar estadísticas — ocultas por defecto,
          el operario las abre solo si las necesita ── */}
      <div style={{ display:"flex", justifyContent:"flex-end" }}>
        <button
          onClick={()=>setSeccion(seccion === "stats" ? "form" : "stats")}
          style={{
            padding:"6px 12px", borderRadius:20, fontSize:11, fontWeight:600, cursor:"pointer",
            background: seccion === "stats" ? "#6366F122" : "rgba(255,255,255,0.03)",
            border: `1px solid ${seccion === "stats" ? "#6366F166" : "rgba(255,255,255,0.12)"}`,
            color: seccion === "stats" ? "#a5b4fc" : "rgba(255,255,255,0.45)",
          }}
        >
          {seccion === "stats" ? "✕ Ocultar estadísticas" : "👁 Ver estadísticas"}
        </button>
      </div>

      {seccion === "stats" && (<>

      {/* ── KPIs ── */}
      <div style={{ display:"grid", gridTemplateColumns: m ? "1fr 1fr" : "repeat(4,1fr)", gap:10 }}>
        {[
          { l:"Recepciones cargadas", v:recepciones.length, c:"#00C9A7", i:"🍋" },
          { l:"Entradas",    v:recepciones.filter(r=>r.tipo==="entrada").length, c:"#845EF7", i:"⬇️" },
          { l:"Salidas",     v:recepciones.filter(r=>r.tipo==="salida").length,  c:"#F9A826", i:"⬆️" },
          { l:"Kg netos (cargados)", v:recepciones.reduce((a,r)=>a+num(r.total),0).toLocaleString("es-CO",{maximumFractionDigits:1}), c:"#6366F1", i:"⚖️" },
        ].map((s,i)=>(
          <div key={i} style={{...cardS, display:"flex", alignItems:"center", gap:10}}>
            <div style={{ fontSize:20 }}>{s.i}</div>
            <div>
              <div style={{ fontSize: m?18:20, fontWeight:800, color:s.c }}>{s.v}</div>
              <div style={{ fontSize:10, color:"rgba(255,255,255,0.45)" }}>{s.l}</div>
            </div>
          </div>
        ))}
      </div>

      </>)}

      {/* ── Formulario ── */}
      <div style={cardS}>
        <div style={{ fontSize:13, fontWeight:700, color:"white", marginBottom:12 }}>
          {editId ? "✏️ Editar recepción" : "🍋 Nueva recepción"}
        </div>

        <div style={{ display:"grid", gridTemplateColumns: camposCols, gap:10, marginBottom:12 }}>
          <div style={campoBox}>
            <div style={lbl}>Remisión #</div>
            <input style={inp} value={form.remision} onChange={e=>setCampo("remision", e.target.value)} placeholder="Ej: 00123" />
          </div>
          <div style={campoBox}>
            <div style={lbl}>Fecha</div>
            <input type="date" style={inp} value={form.fecha} onChange={e=>setCampo("fecha", e.target.value)} />
          </div>
          <div style={campoBox}>
            <div style={lbl}>Tipo</div>
            <CustomSelect value={form.tipo} onChange={e=>setCampo("tipo", e.target.value)} style={inp}>
              {TIPOS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </CustomSelect>
          </div>
          <div style={campoBox}>
            <div style={lbl}>Placa</div>
            <input style={inp} value={form.placa} onChange={e=>setCampo("placa", e.target.value.toUpperCase())} placeholder="ABC123" />
          </div>
          <div style={campoBox}>
            <div style={lbl}>Conductor</div>
            <input style={inp} value={form.conductor} onChange={e=>setCampo("conductor", e.target.value)} placeholder="Nombre del conductor" />
          </div>
          <div style={campoBox}>
            <div style={lbl}>Cédula conductor</div>
            <input style={inp} value={form.cedulaConductor} onChange={e=>setCampo("cedulaConductor", e.target.value)} placeholder="N° de cédula" />
          </div>
          <div style={campoBox}>
            <div style={lbl}>Origen</div>
            <input style={inp} value={form.origen} onChange={e=>setCampo("origen", e.target.value)} placeholder="Lugar de origen" />
          </div>
          <div style={campoBox}>
            <div style={lbl}>Proveedor</div>
            <input style={inp} value={form.proveedor} onChange={e=>setCampo("proveedor", e.target.value)} placeholder="Predio / proveedor" />
          </div>
          <div style={campoBox}>
            <div style={lbl}>Lote (predio de origen)</div>
            <SearchableSelect value={form.lote} onChange={e=>setCampo("lote", e.target.value)} placeholder="Buscar predio..." style={inp}>
              <option value="">— Sin lote todavía —</option>
              {PREDIOS.map(p => <option key={p.registro} value={p.nombre}>{p.nombre}</option>)}
            </SearchableSelect>
          </div>
          <div style={campoBox}>
            <div style={lbl}>Supervisor</div>
            <input style={inp} value={form.supervisor} onChange={e=>setCampo("supervisor", e.target.value)} placeholder="Quién recibió / despachó" />
          </div>
          <div style={campoBox}>
            <div style={lbl}>Hora inicio</div>
            <input type="time" style={inp} value={form.horaInicio} onChange={e=>setCampo("horaInicio", e.target.value)} />
          </div>
          <div style={campoBox}>
            <div style={lbl}>Hora fin</div>
            <input type="time" style={inp} value={form.horaFin} onChange={e=>setCampo("horaFin", e.target.value)} />
          </div>
        </div>

        <div style={{ marginBottom:12 }}>
          <div style={lbl}>Observaciones</div>
          <textarea
            style={{ ...inp, minHeight: isLandscape ? 44 : (m ? 70 : 56), resize:"vertical", fontFamily:"inherit" }}
            value={form.observaciones}
            onChange={e=>setCampo("observaciones", e.target.value)}
            placeholder="Notas adicionales sobre la recepción..."
          />
        </div>

        {/* ── Inspección del vehículo entrante (formato TP-DOP-REG-013) ── */}
        {form.tipo === "entrada" && (
          <div style={{ marginBottom:14, background:"rgba(132,94,247,0.05)", border:"1px solid rgba(132,94,247,0.18)", borderRadius:10, padding:"10px 12px" }}>
            <div style={{ fontSize:11, fontWeight:700, color:"rgba(255,255,255,0.6)", marginBottom:4 }}>
              🚚 Inspección del vehículo
            </div>
            <div style={{ fontSize:10, color:"rgba(255,255,255,0.4)", marginBottom:10 }}>
              Formato TP-DOP-REG-013 · Registro de Inspección de Vehículos Entrantes.
            </div>
            <div style={{ display:"grid", gridTemplateColumns: m && !isLandscape ? "1fr" : "repeat(3, minmax(0,1fr))", gap:10, marginBottom:10 }}>
              {CHECKS_INSPECCION.map(([campo, etiqueta]) => (
                <div key={campo} style={campoBox}>
                  <div style={lbl}>{etiqueta}</div>
                  <div style={{ display:"flex", gap:6 }}>
                    {[["C", "✓ Cumple", "#00C9A7"], ["NC", "✕ No cumple", "#FF6B6B"]].map(([v, txt, color]) => {
                      const activo = form[campo] === v;
                      return (
                        <button key={v} type="button" onClick={() => setInsp(campo, activo ? "" : v)}
                          style={{ flex:1, minHeight: inp.minHeight, borderRadius:8, cursor:"pointer", fontFamily:"inherit",
                            fontSize: m ? 13 : 11, fontWeight:700,
                            background: activo ? `${color}26` : "rgba(255,255,255,0.04)",
                            border: `1px solid ${activo ? `${color}99` : "rgba(255,255,255,0.12)"}`,
                            color: activo ? color : "rgba(255,255,255,0.5)" }}>
                          {txt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display:"grid", gridTemplateColumns: camposCols, gap:10 }}>
              <div style={campoBox}>
                <div style={lbl}>Tipo de carga</div>
                <CustomSelect value={form.inspTipoCarga} onChange={e=>setInsp("inspTipoCarga", e.target.value)} style={inp}>
                  <option value="">—</option>
                  {TIPOS_CARGA.map(t => <option key={t} value={t}>{t}</option>)}
                </CustomSelect>
              </div>
              <div style={campoBox}>
                <div style={lbl}>Concepto de ingreso</div>
                <CustomSelect value={form.inspConcepto} onChange={e=>setInsp("inspConcepto", e.target.value)} style={inp}>
                  <option value="">—</option>
                  {CONCEPTOS_INGRESO.map(t => <option key={t} value={t}>{t}</option>)}
                </CustomSelect>
              </div>
              <div style={campoBox}>
                <div style={lbl}>Inspector</div>
                <input style={inp} value={form.inspInspector} onChange={e=>setInsp("inspInspector", e.target.value)}
                  placeholder={form.supervisor ? `${form.supervisor} (supervisor)` : "Quién inspeccionó"} />
              </div>
            </div>
          </div>
        )}

        {/* ── Comparar con proveedor: foto(s) del cuaderno físico del proveedor ── */}
        <div style={{ marginBottom:14, background:"rgba(99,102,241,0.05)", border:"1px solid rgba(99,102,241,0.15)", borderRadius:10, padding:"10px 12px" }}>
          <div style={{ fontSize:11, fontWeight:700, color:"rgba(255,255,255,0.6)", marginBottom:8 }}>
            📷 Comparar con proveedor {form.fotosComparacionProveedor?.length > 0 && `(${form.fotosComparacionProveedor.length})`}
          </div>
          <div style={{ fontSize:10, color:"rgba(255,255,255,0.4)", marginBottom:10 }}>
            Foto(s) del cuaderno del proveedor, para cruzar sus datos con lo registrado aquí.
          </div>
          <div style={{ display:"flex", gap:12, alignItems:"flex-start", flexWrap:"wrap" }}>
            {form.fotosComparacionProveedor?.length > 0 && (
              <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
                {form.fotosComparacionProveedor.map((url, idx) => (
                  <div key={idx} style={{ position:"relative" }}>
                    <img src={url} alt={`Cuaderno proveedor ${idx+1}`} onClick={()=>verImagenPeso(url)} style={{ width:70, height:70, objectFit:"cover", borderRadius:8, border:"1px solid rgba(255,255,255,0.12)", cursor:"pointer" }} />
                    <button onClick={()=>quitarFotoComparacion(idx)} title="Quitar esta foto" style={{ position:"absolute", top:-6, right:-6, width:20, height:20, borderRadius:"50%", background:"#FF6B6B", border:"2px solid rgba(20,20,20,0.9)", color:"white", fontSize:11, lineHeight:"16px", cursor:"pointer", padding:0 }}>✕</button>
                  </div>
                ))}
              </div>
            )}
            <label style={{ ...btnSecundario, display:"inline-block", cursor: subiendoFotoComparacion ? "wait" : "pointer", opacity: subiendoFotoComparacion ? 0.6 : 1 }}>
              {subiendoFotoComparacion ? "Procesando..." : "📷 Tomar foto"}
              <input type="file" accept="image/*" capture="environment" multiple onChange={onFotosComparacionSeleccionadas} disabled={subiendoFotoComparacion} style={{ display:"none" }} />
            </label>
          </div>
        </div>

        {/* ── Estibas ── */}
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8, flexWrap:"wrap", gap:8 }}>
          <div style={{ fontSize:11, fontWeight:700, color:"rgba(255,255,255,0.6)" }}>Estibas</div>
          {editId && form.estibas.some(e => e.usada) && (
            <button onClick={desmarcarTodasLasEstibas} disabled={desmarcandoUsada==="todas"} style={{ ...btnTablaEliminar, fontSize:10 }}>
              {desmarcandoUsada==="todas" ? "Desmarcando..." : "🔓 Desmarcar todas"}
            </button>
          )}
        </div>

        {m ? (
          <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
            {form.estibas.map((e, idx) => (
              <div key={idx} style={{ background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.08)", borderRadius:10, padding:10 }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8, flexWrap:"wrap", gap:6 }}>
                  <div style={{ fontSize:12, fontWeight:700, color:"#845EF7" }}>
                    Estiba #{e.numero}
                    {canastillasDeEstiba(e).length > 1 && (
                      <span style={{ marginLeft:8, fontSize:9, fontWeight:700, color:"#F9A826", background:"rgba(249,168,38,0.14)", borderRadius:20, padding:"2px 8px" }}>MIXTA</span>
                    )}
                    {editId && (
                      <span style={{ marginLeft:8, fontSize:9, fontWeight:700, color: e.usada ? "#00C9A7" : "rgba(255,255,255,0.35)", background: e.usada ? "rgba(0,201,167,0.14)" : "rgba(255,255,255,0.06)", borderRadius:20, padding:"2px 8px" }}>
                        {e.usada ? "✓ USADA" : "SIN USAR"}
                      </span>
                    )}
                  </div>
                  <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
                    {editId && <button onClick={()=>imprimirTirillaEstiba(e,"rollo")} style={btnTablaEditar}>🖨 Rollo</button>}
                    {editId && <button onClick={()=>imprimirTirillaEstiba(e,"word")} style={btnTablaEditar}>📝 Word</button>}
                    {editId && e.usada && (
                      <button onClick={()=>desmarcarEstibaUsada(idx)} disabled={desmarcandoUsada===idx} style={btnTablaEliminar} title="Desmarcar como usada">
                        {desmarcandoUsada===idx ? "..." : "Desmarcar"}
                      </button>
                    )}
                    <button onClick={()=>quitarEstiba(idx)} style={btnTablaEliminar}>Quitar</button>
                  </div>
                </div>
                <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(140px, 1fr))", gap:8 }}>
                  <div style={{ minWidth:0 }}><div style={lbl}>Peso bruto</div><input type="number" min="0" style={inp} value={e.pesoBruto} onChange={ev=>setEstiba(idx,"pesoBruto",ev.target.value)} /></div>
                  <div style={{ minWidth:0 }}><div style={lbl}>Estiba plástica</div>
                    <CustomSelect value={e.estibaPlastica} onChange={ev=>setEstiba(idx,"estibaPlastica",ev.target.value)} style={inp}>
                      <option value="si">Sí</option><option value="no">No</option>
                    </CustomSelect>
                  </div>
                </div>

                {/* Evidencia fotográfica del peso bruto (pesadora) */}
                <div style={{ display:"flex", alignItems:"center", gap:8, marginTop:8, flexWrap:"wrap" }}>
                  <label style={{ ...btnTablaEditar, display:"inline-flex", alignItems:"center", gap:4, cursor: subiendoFotoIdx===idx ? "wait" : "pointer", opacity: subiendoFotoIdx===idx ? 0.6 : 1 }}>
                    {subiendoFotoIdx===idx ? "Procesando..." : (e.fotoPesoBruto ? "📷 Repetir foto" : "📷 Tomar foto")}
                    <input type="file" accept="image/*" capture="environment" onChange={ev=>onFotoPesoSeleccionada(idx, ev)} disabled={subiendoFotoIdx===idx} style={{ display:"none" }} />
                  </label>
                  {e.fotoPesoBruto ? (
                    <>
                      <img src={e.fotoPesoBruto} alt="Evidencia peso bruto" onClick={()=>verImagenPeso(e.fotoPesoBruto)} style={{ width:34, height:34, objectFit:"cover", borderRadius:6, border:"1px solid rgba(0,201,167,0.5)", cursor:"pointer" }} />
                      <span style={{ fontSize:9, fontWeight:700, color:"#00C9A7" }}>✓ Evidencia</span>
                      <button onClick={()=>quitarFotoPeso(idx)} style={{ background:"none", border:"none", color:"rgba(255,255,255,0.4)", fontSize:10, textDecoration:"underline", cursor:"pointer", padding:0, fontFamily:"inherit" }}>Quitar</button>
                    </>
                  ) : (
                    <span style={{ fontSize:9, fontWeight:700, color:"#F9A826" }}>⚠ Falta foto de evidencia</span>
                  )}
                </div>

                <div style={{ marginTop:8 }}>
                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline", marginBottom:5 }}>
                    <div style={lbl}>Canastillas</div>
                    <div style={{ fontSize:10.5, color:"rgba(255,255,255,0.5)" }}>
                      Total: <b style={{ color:"rgba(255,255,255,0.8)" }}>{pesoCanastillasEstiba(e).toLocaleString("es-CO",{maximumFractionDigits:2})} kg</b>
                    </div>
                  </div>
                  <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                    {canastillasDeEstiba(e).map((c, ci) => {
                      const multi = canastillasDeEstiba(e).length > 1;
                      const pesoLinea = num(c.cantidad) * num(c.tipo);
                      return (
                        <div key={ci} style={{ display:"grid", gridTemplateColumns: multi ? "84px 1fr 60px auto" : "84px 1fr 60px", gap:5, alignItems:"center" }}>
                          <CustomSelect value={c.tipo} onChange={ev=>setCanastilla(idx,ci,"tipo",ev.target.value)} style={inpCan}>
                            {TIPOS_CANASTILLA.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                          </CustomSelect>
                          <input type="number" min="0" style={inpCan} placeholder="Cantidad" value={c.cantidad} onChange={ev=>setCanastilla(idx,ci,"cantidad",ev.target.value)} />
                          <div style={{ fontSize:11, color:"rgba(255,255,255,0.55)", textAlign:"right", whiteSpace:"nowrap" }}>{pesoLinea.toLocaleString("es-CO",{maximumFractionDigits:2})}</div>
                          {multi && (
                            <button onClick={()=>quitarTipoCanastilla(idx,ci)} style={{ ...btnTablaEliminar, padding:"3px 7px" }}>✕</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <button onClick={()=>agregarTipoCanastilla(idx)} style={{ marginTop:5, background:"rgba(249,168,38,0.10)", border:"1px solid rgba(249,168,38,0.3)", borderRadius:6, color:"#F9A826", padding:"4px 9px", fontSize:10.5, fontWeight:600, cursor:"pointer" }}>
                    + Mezclar otro tipo
                  </button>
                </div>

                <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(140px, 1fr))", gap:8, marginTop:8 }}>
                  <div style={{ minWidth:0 }}><div style={lbl}>Peso estiba</div><input type="number" min="0" style={inp} value={e.pesoEstiba} onChange={ev=>setEstiba(idx,"pesoEstiba",ev.target.value)} /></div>
                  <div style={{ minWidth:0 }}><div style={lbl}>Descuento estiba</div><div style={valBox}>{descuentoEstiba(e).toLocaleString("es-CO",{maximumFractionDigits:2})}</div></div>
                  <div style={{ minWidth:0 }}><div style={lbl}>Peso neto</div><div style={{...valBox, background: pesoNetoEstiba(e) < 0 ? "rgba(240,68,56,0.12)" : "rgba(0,201,167,0.1)", color: pesoNetoEstiba(e) < 0 ? "#F04438" : "#00C9A7", fontWeight:700}}>{pesoNetoEstiba(e).toLocaleString("es-CO",{maximumFractionDigits:2})}{pesoNetoEstiba(e) < 0 ? " ⚠️" : ""}</div></div>
                  <div style={{ minWidth:0 }}><div style={lbl}>Canastillas en kilos</div><div style={{...valBox, background:"rgba(132,94,247,0.08)", color:"#a78bfa", fontWeight:700}}>{kilosNetosEntre23(pesoNetoEstiba(e)).toLocaleString("es-CO",{maximumFractionDigits:2})}</div></div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ overflowX:"auto" }}>
            <table style={{ width:"100%", borderCollapse:"collapse", fontSize:11.5 }}>
              <thead>
                <tr style={{ color:"rgba(255,255,255,0.45)", textAlign:"left" }}>
                  <th style={{ padding:"4px 6px" }}>#</th>
                  <th style={{ padding:"4px 6px", minWidth:100 }}>Peso bruto</th>
                  <th style={{ padding:"4px 6px" }}>Foto peso</th>
                  <th style={{ padding:"4px 6px" }}>Estiba plástica</th>
                  <th style={{ padding:"4px 6px", minWidth:210 }}>Canastillas (tipo · cant. · peso)</th>
                  <th style={{ padding:"4px 6px" }}>Peso canastillas</th>
                  <th style={{ padding:"4px 6px", minWidth:100 }}>Peso estiba</th>
                  <th style={{ padding:"4px 6px", minWidth:110 }}>Descuento estiba</th>
                  <th style={{ padding:"4px 6px", minWidth:100 }}>Peso neto</th>
                  <th style={{ padding:"4px 6px", minWidth:110 }}>Canastillas en kilos</th>
                  {editId && <th style={{ padding:"4px 6px" }}>Usada</th>}
                  <th style={{ padding:"4px 6px" }}></th>
                </tr>
              </thead>
              <tbody>
                {form.estibas.map((e, idx) => (
                  <tr key={idx} style={{ borderTop:"1px solid rgba(255,255,255,0.06)" }}>
                    <td style={{ padding:"6px", color:"white", fontWeight:700 }}>{e.numero}</td>
                    <td style={{ padding:"6px" }}><input type="number" min="0" style={inp} value={e.pesoBruto} onChange={ev=>setEstiba(idx,"pesoBruto",ev.target.value)} /></td>
                    <td style={{ padding:"6px", minWidth:96 }}>
                      <div style={{ display:"flex", alignItems:"center", gap:5, flexWrap:"wrap" }}>
                        <label style={{ ...btnTablaEditar, cursor: subiendoFotoIdx===idx ? "wait" : "pointer", opacity: subiendoFotoIdx===idx ? 0.6 : 1, whiteSpace:"nowrap" }} title={e.fotoPesoBruto ? "Repetir foto" : "Tomar foto"}>
                          {subiendoFotoIdx===idx ? "..." : "📷"}
                          <input type="file" accept="image/*" capture="environment" onChange={ev=>onFotoPesoSeleccionada(idx, ev)} disabled={subiendoFotoIdx===idx} style={{ display:"none" }} />
                        </label>
                        {e.fotoPesoBruto ? (
                          <div style={{ position:"relative" }}>
                            <img src={e.fotoPesoBruto} alt="Evidencia peso bruto" onClick={()=>verImagenPeso(e.fotoPesoBruto)} style={{ width:26, height:26, objectFit:"cover", borderRadius:5, border:"1px solid rgba(0,201,167,0.5)", cursor:"pointer", display:"block" }} />
                            <button onClick={()=>quitarFotoPeso(idx)} title="Quitar esta foto" style={{ position:"absolute", top:-6, right:-6, width:16, height:16, borderRadius:"50%", background:"#FF6B6B", border:"2px solid rgba(20,20,20,0.9)", color:"white", fontSize:9, lineHeight:"12px", cursor:"pointer", padding:0 }}>✕</button>
                          </div>
                        ) : (
                          <span style={{ fontSize:12, color:"#F9A826" }} title="Falta foto de evidencia">⚠</span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding:"6px", minWidth:100 }}>
                      <CustomSelect value={e.estibaPlastica} onChange={ev=>setEstiba(idx,"estibaPlastica",ev.target.value)} style={inp}>
                        <option value="si">Sí</option><option value="no">No</option>
                      </CustomSelect>
                    </td>
                    <td style={{ padding:"6px", minWidth:210 }}>
                      <div style={{ display:"flex", flexDirection:"column", gap:3 }}>
                        {canastillasDeEstiba(e).map((c, ci) => {
                          const multi = canastillasDeEstiba(e).length > 1;
                          const pesoLinea = num(c.cantidad) * num(c.tipo);
                          return (
                            <div key={ci} style={{ display:"grid", gridTemplateColumns: multi ? "70px 56px 46px auto" : "70px 56px 46px", gap:3, alignItems:"center" }}>
                              <CustomSelect value={c.tipo} onChange={ev=>setCanastilla(idx,ci,"tipo",ev.target.value)} style={inpCan}>
                                {TIPOS_CANASTILLA.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                              </CustomSelect>
                              <input type="number" min="0" style={inpCan} placeholder="Cant." value={c.cantidad} onChange={ev=>setCanastilla(idx,ci,"cantidad",ev.target.value)} />
                              <div style={{ fontSize:10.5, color:"rgba(255,255,255,0.5)", textAlign:"right", whiteSpace:"nowrap" }}>{pesoLinea.toLocaleString("es-CO",{maximumFractionDigits:1})}</div>
                              {multi && (
                                <button onClick={()=>quitarTipoCanastilla(idx,ci)} style={{ ...btnTablaEliminar, padding:"2px 6px" }}>✕</button>
                              )}
                            </div>
                          );
                        })}
                        <button onClick={()=>agregarTipoCanastilla(idx)} style={{ background:"rgba(249,168,38,0.10)", border:"1px solid rgba(249,168,38,0.3)", borderRadius:6, color:"#F9A826", padding:"2px 7px", fontSize:10, fontWeight:600, cursor:"pointer", alignSelf:"flex-start" }}>
                          + Mezclar tipo
                        </button>
                      </div>
                    </td>
                    <td style={{ padding:"6px", color:"rgba(255,255,255,0.7)" }}>{pesoCanastillasEstiba(e).toLocaleString("es-CO",{maximumFractionDigits:2})}</td>
                    <td style={{ padding:"6px" }}><input type="number" min="0" style={inp} value={e.pesoEstiba} onChange={ev=>setEstiba(idx,"pesoEstiba",ev.target.value)} /></td>
                    <td style={{ padding:"6px", color:"rgba(255,255,255,0.7)" }}>{descuentoEstiba(e).toLocaleString("es-CO",{maximumFractionDigits:2})}</td>
                    <td style={{ padding:"6px", color: pesoNetoEstiba(e) < 0 ? "#F04438" : "#00C9A7", fontWeight:700 }}>{pesoNetoEstiba(e).toLocaleString("es-CO",{maximumFractionDigits:2})}{pesoNetoEstiba(e) < 0 ? " ⚠️" : ""}</td>
                    <td style={{ padding:"6px", color:"#a78bfa", fontWeight:700 }}>{kilosNetosEntre23(pesoNetoEstiba(e)).toLocaleString("es-CO",{maximumFractionDigits:2})}</td>
                    {editId && (
                      <td style={{ padding:"6px" }}>
                        <div style={{ display:"flex", alignItems:"center", gap:6, flexWrap:"wrap" }}>
                          <span style={{ fontSize:9, fontWeight:700, color: e.usada ? "#00C9A7" : "rgba(255,255,255,0.35)", background: e.usada ? "rgba(0,201,167,0.14)" : "rgba(255,255,255,0.06)", borderRadius:20, padding:"2px 8px", whiteSpace:"nowrap" }}>
                            {e.usada ? "✓ Usada" : "Sin usar"}
                          </span>
                          {e.usada && (
                            <button onClick={()=>desmarcarEstibaUsada(idx)} disabled={desmarcandoUsada===idx} style={{ ...btnTablaEliminar, fontSize:9, padding:"2px 7px" }} title="Desmarcar como usada">
                              {desmarcandoUsada===idx ? "..." : "Desmarcar"}
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                    <td style={{ padding:"6px", whiteSpace:"nowrap" }}>
                      {editId && <button onClick={()=>imprimirTirillaEstiba(e,"rollo")} style={btnTablaEditar} title="Tirilla — impresora Rollo">🖨</button>}
                      {editId && <button onClick={()=>imprimirTirillaEstiba(e,"word")} style={btnTablaEditar} title="Tirilla — hoja carta (Word)">📝</button>}
                      <button onClick={()=>quitarEstiba(idx)} style={btnTablaEliminar}>✕</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <button onClick={agregarEstiba} style={{ marginTop:10, background:"rgba(132,94,247,0.12)", border:"1px solid rgba(132,94,247,0.35)", borderRadius:8, color:"#a78bfa", padding:"7px 12px", fontSize:12, fontWeight:600, cursor:"pointer" }}>
          + Agregar estiba
        </button>

        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginTop:16, paddingTop:12, borderTop:"1px solid rgba(255,255,255,0.08)" }}>
          <div style={{ display:"flex", gap:20, flexWrap:"wrap" }}>
            <div>
              <div style={{ fontSize:10, color:"rgba(255,255,255,0.45)" }}>Total peso neto</div>
              <div style={{ fontSize: m?20:22, fontWeight:800, color:"#00C9A7" }}>{totalNeto.toLocaleString("es-CO",{maximumFractionDigits:2})} kg</div>
            </div>
            <div>
              <div style={{ fontSize:10, color:"rgba(255,255,255,0.45)" }}>Canastillas en kilos</div>
              <div style={{ fontSize: m?20:22, fontWeight:800, color:"#a78bfa" }}>{kilosNetosEntre23(totalNeto).toLocaleString("es-CO",{maximumFractionDigits:2})}</div>
            </div>
          </div>
          <div style={{ display:"flex", gap:8 }}>
            {editId && (
              <button onClick={salirDeRecepcion} style={btnSecundario} title="Cerrar esta recepción sin guardar los cambios">
                Salir de la recepción
              </button>
            )}
            <button onClick={()=>verInforme({ ...form, id: editId || "preview", total: totalNeto })} style={{ background:"rgba(0,201,167,0.12)", border:"1px solid rgba(0,201,167,0.35)", borderRadius:8, color:"#00C9A7", padding:"9px 16px", fontSize:12, fontWeight:700, cursor:"pointer" }}>
              📄 Vista previa
            </button>
            <button onClick={guardar} disabled={guardando} style={btnPrimario(guardadoOk, guardando)}>
              {guardadoOk ? "✓ Guardado" : guardando ? "Guardando..." : editId ? "Guardar cambios" : "Guardar recepción"}
            </button>
          </div>

          {loteRecienGuardado && (
            <div style={{ marginTop:12, background:"rgba(132,94,247,0.10)", border:"1px solid rgba(132,94,247,0.4)", borderRadius:10, padding:"10px 14px", display:"flex", alignItems:"center", gap:10, flexWrap:"wrap" }}>
              <span style={{ flex:1, minWidth:180, fontSize:12, color:"rgba(255,255,255,0.85)" }}>
                ✅ Recepción {loteRecienGuardado.remision ? `de la remisión ${loteRecienGuardado.remision} ` : ""}guardada.
                {loteRecienGuardado.codigoLote ? <> Lote: <b style={{ color:"#c4b5fd" }}>{loteRecienGuardado.codigoLote}</b></> : " ¿Terminaste de recibir el camión?"}
              </span>
              <button onClick={async () => { const r = loteRecienGuardado; setLoteRecienGuardado(null); await generarQrLote(r); }} disabled={generandoLoteId != null}
                style={{ background:"linear-gradient(135deg,#845EF7,#6366F1)", border:"none", borderRadius:8, color:"white", padding:"9px 16px", fontSize:12, fontWeight:700, cursor:"pointer", opacity: generandoLoteId != null ? 0.6 : 1 }}>
                {generandoLoteId != null ? "Generando..." : loteRecienGuardado.codigoLote ? "🏷️ Imprimir QR del lote" : "🏷️ Generar QR del lote"}
              </button>
              {!loteRecienGuardado.codigoLote && (
                <button onClick={() => { const r = loteRecienGuardado; setLoteRecienGuardado(null); abrirLoteManual(r); }} style={btnSecundario}>✏️ Escribir código manual</button>
              )}
              <button onClick={() => setLoteRecienGuardado(null)} style={btnSecundario}>Ahora no</button>
            </div>
          )}
        </div>
      </div>

      {/* ── Historial ── */}
      <div style={cardS}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12, flexWrap:"wrap", gap:8 }}>
          <div style={{ fontSize:13, fontWeight:700, color:"white" }}>📋 Recepciones registradas</div>
        </div>

        {/* Entradas y salidas se ven, filtran e informan por separado — cada
            una es un flujo de negocio distinto (fruta que entra vs. que sale). */}
        <div style={{ display:"flex", gap:6, marginBottom:14 }}>
          {[
            { id:"entrada", label:"⬇️ Entradas", color:"#845EF7" },
            { id:"salida",  label:"⬆️ Salidas",  color:"#F9A826" },
          ].map(tb => (
            <button
              key={tb.id}
              onClick={()=>setTipoTab(tb.id)}
              style={{
                flex: m ? 1 : "0 0 auto", padding:"8px 18px", borderRadius:8, fontSize:12.5, fontWeight:700, cursor:"pointer",
                background: tipoTab===tb.id ? `${tb.color}22` : "rgba(255,255,255,0.03)",
                border: `1px solid ${tipoTab===tb.id ? `${tb.color}66` : "rgba(255,255,255,0.1)"}`,
                color: tipoTab===tb.id ? tb.color : "rgba(255,255,255,0.45)",
              }}
            >
              {tb.label} ({recepciones.filter(r=>r.tipo===tb.id).length})
            </button>
          ))}
        </div>

        <div style={{ display:"flex", flexWrap:"wrap", gap:8, alignItems:"flex-end", marginBottom:14 }}>
          <div style={{ flex: m ? "1 1 100%" : "0 1 160px" }}>
            <div style={lbl}>Desde</div>
            <input type="date" style={inp} value={filtroDesde} onChange={e=>setFiltroDesde(e.target.value)} />
          </div>
          <div style={{ flex: m ? "1 1 100%" : "0 1 160px" }}>
            <div style={lbl}>Hasta</div>
            <input type="date" style={inp} value={filtroHasta} onChange={e=>setFiltroHasta(e.target.value)} />
          </div>
          {!(filtroDesde || filtroHasta) && (
            <div style={{ flex: m ? "1 1 100%" : "0 1 170px" }}>
              <div style={lbl}>Ver últimas (de cada tipo)</div>
              <CustomSelect value={limiteHistorial} onChange={e=>setLimiteHistorial(e.target.value)} style={inp}>
                <option value="5">5</option>
                <option value="10">10</option>
                <option value="20">20</option>
                <option value="50">50</option>
              </CustomSelect>
            </div>
          )}
          {(filtroDesde || filtroHasta) && (
            <button onClick={()=>{setFiltroDesde("");setFiltroHasta("");}} style={{ ...btnSecundario, padding:"0 14px", height: isLandscape?36:(m?44:32), display:"flex", alignItems:"center", justifyContent:"center" }}>
              ✕ Limpiar
            </button>
          )}
          <button onClick={verInformeGeneral} disabled={recepcionesFiltradas.length===0} style={{ marginLeft: m ? 0 : "auto", background:"rgba(0,201,167,0.12)", border:"1px solid rgba(0,201,167,0.35)", borderRadius:8, color: recepcionesFiltradas.length===0 ? "rgba(0,201,167,0.4)" : "#00C9A7", padding:"0 16px", fontSize:12, fontWeight:700, cursor: recepcionesFiltradas.length===0 ? "default" : "pointer", height: isLandscape?36:(m?44:32), display:"flex", alignItems:"center", justifyContent:"center" }}>
            📄 Informe general de {tipoTab === "salida" ? "Salidas" : "Entradas"} ({recepcionesFiltradas.length})
          </button>
          {tipoTab === "entrada" && (
            <button onClick={descargarFormatoInspeccion} disabled={recepcionesFiltradas.length===0 || generandoFormatoInsp}
              title="Formato TP-DOP-REG-013 en Excel con las entradas del rango elegido"
              style={{ background:"rgba(132,94,247,0.12)", border:"1px solid rgba(132,94,247,0.35)", borderRadius:8, color: recepcionesFiltradas.length===0 ? "rgba(132,94,247,0.4)" : "#A78BFA", padding:"0 16px", fontSize:12, fontWeight:700, cursor: recepcionesFiltradas.length===0 || generandoFormatoInsp ? "default" : "pointer", height: isLandscape?36:(m?44:32), display:"flex", alignItems:"center", justifyContent:"center" }}>
              {generandoFormatoInsp ? "Generando…" : `🚚 Inspección de vehículos (Excel)`}
            </button>
          )}
          {tipoTab === "entrada" && (
            <button onClick={verFormatoInspeccion} disabled={recepcionesFiltradas.length===0}
              title="Ver el formato TP-DOP-REG-013 (se puede imprimir o guardar como PDF)"
              style={{ background:"rgba(132,94,247,0.12)", border:"1px solid rgba(132,94,247,0.35)", borderRadius:8, color: recepcionesFiltradas.length===0 ? "rgba(132,94,247,0.4)" : "#A78BFA", padding:"0 16px", fontSize:12, fontWeight:700, cursor: recepcionesFiltradas.length===0 ? "default" : "pointer", height: isLandscape?36:(m?44:32), display:"flex", alignItems:"center", justifyContent:"center" }}>
              👁 Inspección de vehículos (PDF)
            </button>
          )}
        </div>

        {errorCarga && (
          <div style={{ fontSize:12, color:"#ff8a8a", background:"rgba(255,80,80,0.08)", border:"1px solid rgba(255,80,80,0.3)", borderRadius:8, padding:"8px 12px", marginBottom:10, display:"flex", alignItems:"center", gap:10, flexWrap:"wrap" }}>
            <span>No se pudo cargar completo el historial ({errorCarga}). Lo que ves puede estar incompleto.</span>
            <button onClick={recargar} style={btnSecundario}>↻ Reintentar</button>
          </div>
        )}
        <div style={{ fontSize:11, color:"rgba(255,255,255,0.4)", marginBottom:8 }}>
          {refrescando ? "Cargando… " : ""}{filtroDesde || filtroHasta ? "Mostrando el rango de fechas elegido." : `Mostrando las últimas ${limiteHistorial} de cada tipo — elige un rango de fechas para ver más.`}
        </div>

        {recepcionesFiltradas.length === 0 ? (
          <div style={{ fontSize:12, color:"rgba(255,255,255,0.4)", padding:"12px 0" }}>
            {filtroDesde || filtroHasta ? `Ninguna ${tipoTab === "salida" ? "salida" : "entrada"} cae en el rango de fechas seleccionado.` : `Sin ${tipoTab === "salida" ? "salidas" : "entradas"} registradas todavía.`}
          </div>
        ) : (
          <div style={{ overflowX:"auto" }}>
            <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
              <thead>
                <tr style={{ color:"rgba(255,255,255,0.45)", textAlign:"left" }}>
                  <th style={{ padding:"6px" }}>Remisión</th>
                  <th style={{ padding:"6px" }}>Fecha</th>
                  <th style={{ padding:"6px" }}>Placa</th>
                  <th style={{ padding:"6px" }}>Proveedor</th>
                  <th style={{ padding:"6px" }}>Lote</th>
                  <th style={{ padding:"6px" }}>Supervisor</th>
                  <th style={{ padding:"6px" }}>Estibas</th>
                  <th style={{ padding:"6px" }}>Total neto</th>
                  <th style={{ padding:"6px" }}></th>
                </tr>
              </thead>
              <tbody>
                {recepcionesMostradas.map(r => (
                  <tr key={r.id} style={{ borderTop:"1px solid rgba(255,255,255,0.06)" }}>
                    <td style={{ padding:"6px", color:"white", fontWeight:600 }}>{r.remision || "—"}</td>
                    <td style={{ padding:"6px" }}>{r.fecha}</td>
                    <td style={{ padding:"6px" }}>{r.placa || "—"}</td>
                    <td style={{ padding:"6px" }}>{r.proveedor || "—"}</td>
                    <td style={{ padding:"6px" }}>{r.lote || <span style={{ color:"rgba(255,255,255,0.3)" }}>sin lote</span>}{r.codigoLote && <div style={{ fontSize:10, color:"#c4b5fd", fontWeight:700, whiteSpace:"nowrap" }}>{r.codigoLote}</div>}</td>
                    <td style={{ padding:"6px" }}>{r.supervisor || "—"}</td>
                    <td style={{ padding:"6px", textAlign:"center" }}>
                      {r.estibas.filter(e => e.usada).length}/{r.estibas.length}
                    </td>
                    <td style={{ padding:"6px", color:"#00C9A7", fontWeight:700 }}>{num(r.total).toLocaleString("es-CO",{maximumFractionDigits:2})} kg</td>
                    <td style={{ padding:"6px", whiteSpace:"nowrap" }}>
                      <button onClick={()=>verInforme(r)} style={{ background:"rgba(0,201,167,0.12)", border:"1px solid rgba(0,201,167,0.3)", borderRadius:6, color:"#00C9A7", padding:"4px 8px", fontSize:11, cursor:"pointer", marginRight:6 }}>📄 Informe</button>
                      {r.tipo === "entrada" && (
                        <button onClick={()=>generarQrLote(r)} disabled={generandoLoteId === r.id} title={r.codigoLote ? `Reimprimir QR del lote ${r.codigoLote}` : "Generar código y QR del lote"}
                          style={{ background:"rgba(132,94,247,0.12)", border:"1px solid rgba(132,94,247,0.35)", borderRadius:6, color:"#c4b5fd", padding:"4px 8px", fontSize:11, cursor:"pointer", marginRight:6 }}>
                          {generandoLoteId === r.id ? "…" : r.codigoLote ? "🏷️ QR lote" : "🏷️ Generar QR lote"}
                        </button>
                      )}
                      {r.tipo === "entrada" && !r.codigoLote && (
                        <button onClick={()=>abrirLoteManual(r)} title="Escribir el código del lote a mano"
                          style={{ background:"rgba(132,94,247,0.08)", border:"1px solid rgba(132,94,247,0.3)", borderRadius:6, color:"#c4b5fd", padding:"4px 8px", fontSize:11, cursor:"pointer", marginRight:6 }}>
                          ✏️ Manual
                        </button>
                      )}
                      <button onClick={()=>editarRecepcion(r)} style={btnTablaEditar}>Editar</button>
                      <button onClick={()=>{ if (window.confirm(`¿Eliminar la recepción con remisión "${r.remision || r.id}"? Esta acción no se puede deshacer.`)) eliminarRecepcion(r.id); }} style={btnTablaEliminar}>Eliminar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      </>)}

      {/* ═══ TAB 2 — VERIFICACIÓN DE ESTIBAS ═══ */}
      {tabRec === 2 && (
        <div style={{ display:"flex", flexDirection:"column", gap:16 }}>
          <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
            {[["escanear","📷 Escanear"],["manual","☑️ Marcar manual"]].map(([id,label]) => (
              <button key={id} onClick={()=>{
                if (id !== "escanear" && camActiva) detenerCamaraEstiba();
                setResultadoEstiba(null); setModoCantidadUsada(null); setCantidadRealUsada("");
                setSubVistaVerif(id);
              }} style={{
                background: subVistaVerif===id ? "rgba(0,201,167,0.15)" : "rgba(255,255,255,0.04)",
                border: `1px solid ${subVistaVerif===id ? "#00C9A790" : "rgba(255,255,255,0.1)"}`,
                borderRadius:8, padding:"7px 14px", cursor:"pointer",
                color: subVistaVerif===id ? "#00C9A7" : "rgba(255,255,255,0.45)",
                fontWeight:700, fontSize:12, fontFamily:"inherit",
              }}>{label}</button>
            ))}
          </div>

          {(subVistaVerif === "escanear" || subVistaVerif === "manual") && (
        <div style={{ maxWidth:460, margin:"0 auto" }}>
          <div style={{ fontSize:12, color:"rgba(255,255,255,0.45)", marginBottom:16, lineHeight:1.5 }}>
            {subVistaVerif === "escanear"
              ? "🧱 Escanea el QR de la tirilla de una estiba (la que quitaste al usarla) para marcarla como usada."
              : "☑️ Elige el contenedor y marca de su lista la estiba que quieres dar por usada — para cuando no tienes o no sirve la tirilla física."}
          </div>

          {!resultadoEstiba && subVistaVerif === "escanear" && (
            <div style={cardS}>
              {!camActiva && (
                <button onClick={iniciarCamaraEstiba} style={{ ...btnPrimario(false,false), width:"100%", padding: m ? "14px" : "10px", fontSize: m ? 14 : 12 }}>
                  ▶️ Iniciar cámara
                </button>
              )}
              {camActiva && (
                <button onClick={detenerCamaraEstiba} style={{ ...btnSecundario, width:"100%", padding: m ? "14px" : "10px", fontSize: m ? 14 : 12 }}>
                  ⏹ Detener cámara
                </button>
              )}
              {camError && (
                <div style={{ marginTop:10, fontSize:11, color:"#fca5a5", background:"rgba(239,68,68,0.1)", border:"1px solid rgba(239,68,68,0.3)", borderRadius:8, padding:10 }}>
                  {camError}
                </div>
              )}
              <div id={READER_ID_ESTIBA} style={{ marginTop:10, borderRadius:10, overflow:"hidden", background: camActiva ? "black" : "transparent" }} />
            </div>
          )}

          {!resultadoEstiba && subVistaVerif === "manual" && (
            <div style={cardS}>
              <div style={{ marginBottom:12 }}>
                <div style={lbl}>Contenedor</div>
                <CustomSelect value={contenedorManualId} onChange={e=>setContenedorManualId(e.target.value)} style={inp}>
                  <option value="">Selecciona un contenedor...</option>
                  <option value="reserva">🗄 Reserva (sin contenedor)</option>
                  {contenedoresProduccion.map(b => <option key={b.id} value={b.id}>{labelContenedor(b)}</option>)}
                </CustomSelect>
              </div>

              {!contenedorManualId ? (
                <div style={{ fontSize:12, color:"rgba(255,255,255,0.4)" }}>Elige un contenedor para ver sus estibas asignadas que faltan por marcar como usadas.</div>
              ) : (
                <>
              {/* ── Elegir entre ver el resumen del contenedor o marcar estibas —
                  para no mostrar todo junto y saturar el apartado ── */}
              <div style={{ display:"flex", gap:6, marginBottom:12 }}>
                {[["marcar","☑️ Marcar estibas"],["resumen","📊 Ver resumen"]].map(([id,label]) => (
                  <button key={id} onClick={()=>setVistaManualContenedor(id)} style={{
                    flex:1, background: vistaManualContenedor===id ? "rgba(0,201,167,0.15)" : "rgba(255,255,255,0.04)",
                    border: `1px solid ${vistaManualContenedor===id ? "#00C9A790" : "rgba(255,255,255,0.1)"}`,
                    borderRadius:8, padding:"7px 10px", cursor:"pointer",
                    color: vistaManualContenedor===id ? "#00C9A7" : "rgba(255,255,255,0.45)",
                    fontWeight:700, fontSize:11.5, fontFamily:"inherit",
                  }}>{label}</button>
                ))}
              </div>

              {/* ── Info agregada del contenedor: fecha, totales de kg/canastillas
                  y el detalle de qué recepciones aportaron ── */}
              {vistaManualContenedor === "resumen" && infoContenedorManual && (
                <div style={{ background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.1)", borderRadius:10, padding:"10px 12px", marginBottom:12 }}>
                  <div style={{ fontSize:12, fontWeight:800, color:"white", marginBottom:8 }}>
                    🚢 {contenedorManualId === "reserva" ? "Reserva (sin contenedor)" : labelContenedor(infoContenedorManual.contenedorInfo)}
                  </div>
                  <div style={{ display:"grid", gridTemplateColumns: m ? "1fr 1fr" : "repeat(4,1fr)", gap:8, marginBottom: infoContenedorManual.filas.length ? 10 : 0 }}>
                    <div><div style={lbl}>Fecha del contenedor</div><div style={{ fontSize:13, fontWeight:700, color:"white" }}>{infoContenedorManual.fechaContenedor || "—"}</div></div>
                    <div><div style={lbl}>Canastillas totales</div><div style={{ fontSize:13, fontWeight:700, color:"#00C9A7" }}>{infoContenedorManual.totalCanastillas}</div></div>
                    <div><div style={lbl}>Kilos totales</div><div style={{ fontSize:13, fontWeight:700, color:"#00C9A7" }}>{kg(infoContenedorManual.totalKg)} kg</div></div>
                    <div><div style={lbl}>Canastillas en kilos</div><div style={{ fontSize:13, fontWeight:700, color:"#a78bfa" }}>{kg(kilosNetosEntre23(infoContenedorManual.totalKg))}</div></div>
                  </div>

                  {infoContenedorManual.filas.length > 0 && (
                    <div style={{ overflowX:"auto" }}>
                      <table style={{ width:"100%", borderCollapse:"collapse", fontSize:11 }}>
                        <thead>
                          <tr style={{ color:"rgba(255,255,255,0.45)", textAlign:"left" }}>
                            <th style={{ padding:"5px" }}>Remisión</th><th style={{ padding:"5px" }}>Fecha</th>
                            <th style={{ padding:"5px" }}>Proveedor</th><th style={{ padding:"5px" }}>Estiba</th>
                            <th style={{ padding:"5px" }}>Canastillas</th><th style={{ padding:"5px" }}>Kg</th>
                            <th style={{ padding:"5px" }}>Estado</th>
                            <th style={{ padding:"5px" }}></th>
                          </tr>
                        </thead>
                        <tbody>
                          {infoContenedorManual.filas.map(f => (
                            <tr key={f.id} style={{ borderTop:"1px solid rgba(255,255,255,0.06)" }}>
                              <td style={{ padding:"5px", color:"white", fontWeight:600 }}>{f.recepcion?.remision || "—"}</td>
                              <td style={{ padding:"5px" }}>{f.recepcion?.fecha || "—"}</td>
                              <td style={{ padding:"5px" }}>{f.recepcion?.proveedor || "—"}</td>
                              <td style={{ padding:"5px" }}>#{f.numeroEstiba}</td>
                              <td style={{ padding:"5px", color:"#00C9A7", fontWeight:700 }}>{f.cantidadCanastillas}</td>
                              <td style={{ padding:"5px", color:"#00C9A7", fontWeight:700 }}>{kg(f.kgAsignados)}</td>
                              <td style={{ padding:"5px" }}>
                                <span style={{ padding:"2px 8px", borderRadius:20, fontSize:9.5, fontWeight:700, background: f.estiba?.usada ? "rgba(0,201,167,0.15)" : "rgba(255,255,255,0.06)", color: f.estiba?.usada ? "#00C9A7" : "rgba(255,255,255,0.4)" }}>
                                  {f.estiba?.usada ? "✓ Usada" : "Pendiente"}
                                </span>
                              </td>
                              <td style={{ padding:"5px", whiteSpace:"nowrap" }}>
                                {f.estiba?.usada && (
                                  <button
                                    onClick={()=>desmarcarDesdeResumenManual(f)}
                                    disabled={desmarcandoResumenId === `${f.recepcionId}-${f.numeroEstiba}`}
                                    style={{ ...btnTablaEliminar, fontSize:9.5, padding:"2px 7px" }}
                                    title="Esta estiba quedó marcada usada sin una asignación/verificación real detrás — desmárcala para que vuelva a aparecer en Marcar estibas"
                                  >
                                    {desmarcandoResumenId === `${f.recepcionId}-${f.numeroEstiba}` ? "..." : "Desmarcar"}
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {vistaManualContenedor === "marcar" && (
                <>
              <input
                value={busquedaManualVerif} onChange={e=>setBusquedaManualVerif(e.target.value)}
                placeholder="🔍 Buscar por remisión, proveedor o placa..." style={{ ...inp, marginBottom:10 }}
              />
              {estibasPendientesManual.length === 0 ? (
                <div style={{ fontSize:12, color:"rgba(255,255,255,0.4)", textAlign:"center", padding:"12px 0" }}>
                  {busquedaManualVerif.trim() ? "Ninguna estiba pendiente coincide con la búsqueda." : "Este contenedor no tiene estibas pendientes por usar. 👌"}
                </div>
              ) : (
                <div style={{ display:"flex", flexDirection:"column", gap:6, maxHeight:420, overflowY:"auto" }}>
                  {estibasPendientesManual.map(({ recepcion, estiba }) => (
                    <button key={`${recepcion.id}-${estiba.numero}`} onClick={()=>seleccionarEstibaManual(recepcion, estiba)} style={{
                      display:"flex", alignItems:"center", gap:10, textAlign:"left", background:"rgba(255,255,255,0.04)",
                      border:"1px solid rgba(255,255,255,0.1)", borderRadius:9, padding:"9px 12px", cursor:"pointer", fontFamily:"inherit",
                    }}>
                      <span style={{ fontSize:18, flexShrink:0, color:"rgba(255,255,255,0.35)" }}>☐</span>
                      <span style={{ flex:1, minWidth:0 }}>
                        <span style={{ display:"block", fontSize:12, fontWeight:700, color:"white" }}>
                          Estiba #{estiba.numero} — {recepcion.remision || "Sin remisión"}
                        </span>
                        <span style={{ display:"block", fontSize:10.5, color:"rgba(255,255,255,0.45)" }}>
                          {recepcion.fecha} · {recepcion.proveedor || "—"} · {kg(pesoNetoEstiba(estiba))} kg neto
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
                </>
              )}
                </>
              )}
            </div>
          )}

          {resultadoEstiba?.estado === "no-encontrado" && (
            <div style={{ ...cardS, textAlign:"center" }}>
              <div style={{ fontSize:30, marginBottom:8 }}>❓</div>
              <div style={{ fontSize:13, fontWeight:700, color:"#F9A826", marginBottom:4 }}>Estiba no encontrada</div>
              <div style={{ fontSize:11, color:"rgba(255,255,255,0.45)", marginBottom:16 }}>
                El QR no corresponde a ninguna recepción/estiba guardada en el sistema.
              </div>
              <button onClick={escanearOtraEstiba} style={{ ...btnPrimario(false,false), width:"100%" }}>🔄 Escanear otra</button>
            </div>
          )}

          {resultadoEstiba?.estado === "ok" && (() => {
            const { recepcion, estiba } = resultadoEstiba;
            return (
              <div style={cardS}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:14 }}>
                  <div>
                    <div style={lbl}>REMISIÓN</div>
                    <div style={{ fontSize:16, color:"white", fontWeight:700 }}>{recepcion.remision || "—"}</div>
                  </div>
                  <div style={{ textAlign:"right" }}>
                    <div style={lbl}>ESTIBA</div>
                    <div style={{ fontSize:30, fontWeight:900, color:"#a5b4fc", lineHeight:1 }}>{estiba.numero}</div>
                  </div>
                </div>

                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:14 }}>
                  <div><div style={lbl}>Fecha de ingreso</div><div style={{ fontSize:13, color:"white", fontWeight:700 }}>{recepcion.fecha}</div></div>
                  <div><div style={lbl}>Hora</div><div style={{ fontSize:13, color:"white", fontWeight:700 }}>{recepcion.horaInicio || "—"}</div></div>
                  <div><div style={lbl}>Proveedor</div><div style={{ fontSize:13, color:"white", fontWeight:700 }}>{recepcion.proveedor || "—"}</div></div>
                  <div><div style={lbl}>Lote</div><div style={{ fontSize:13, color:"white", fontWeight:700 }}>{recepcion.lote || "— sin lote —"}</div></div>
                  <div><div style={lbl}>N° de Canastillas</div><div style={{ fontSize:13, color:"white", fontWeight:700 }}>{canastillasDeEstiba(estiba).reduce((s,c)=>s+num(c.cantidad),0)}</div></div>
                  <div><div style={lbl}>Peso Neto</div><div style={{ fontSize:14, color:"#00C9A7", fontWeight:800 }}>{kg(pesoNetoEstiba(estiba))} kg</div></div>
                </div>

                {(recepcion.lote || recepcion.codigoLote) && (
                  <div style={{ background:"rgba(99,102,241,0.06)", border:"1px solid rgba(99,102,241,0.2)", borderRadius:9, padding:"10px 12px", marginBottom:14 }}>
                    <div style={{ fontSize:10, fontWeight:700, color:"#a5b4fc", textTransform:"uppercase", letterSpacing:0.4, marginBottom:8 }}>🏷️ Cajas empacadas — Lote {recepcion.codigoLote || recepcion.lote}</div>
                    <div style={{ display:"flex", gap:8, alignItems:"center", flexWrap:"wrap" }}>
                      <input
                        type="number" min={0} value={cajasLoteInput}
                        onChange={e => setCajasLoteInput(e.target.value)}
                        placeholder="Cajas de este lote"
                        style={{ ...inp, flex:"1 1 120px" }}
                      />
                      <button onClick={() => calcularCajasLote(recepcion)} disabled={calculandoCajasLote} style={{ ...btnSecundario, whiteSpace:"nowrap", opacity: calculandoCajasLote ? 0.6 : 1 }}>
                        {calculandoCajasLote ? "Calculando..." : "🔄 Calcular"}
                      </button>
                      <button onClick={() => guardarCajasLote(recepcion.id)} disabled={guardandoCajasLote} style={{ ...btnPrimario(false, guardandoCajasLote), whiteSpace:"nowrap" }}>
                        {guardandoCajasLote ? "Guardando..." : "💾 Guardar"}
                      </button>
                    </div>
                    <div style={{ fontSize:9.5, color:"rgba(255,255,255,0.35)", marginTop:6 }}>
                      Lo puedes escribir a mano, o dar "Calcular" para que sume, desde Packing List, todo lo empacado con este lote en los contenedores a los que fue esta remisión.
                    </div>
                  </div>
                )}

                {estiba.usada ? (
                  <>
                    <div style={{ background:"rgba(0,201,167,0.1)", border:"1px solid rgba(0,201,167,0.35)", borderRadius:9, padding:"10px 12px", marginBottom:10 }}>
                      <div style={{ fontSize:12, fontWeight:800, color:"#00C9A7", marginBottom:2 }}>✓ Usada</div>
                      <div style={{ fontSize:10, color:"rgba(255,255,255,0.45)" }}>
                        {estiba.usadaPor ? `Por ${estiba.usadaPor} · ` : ""}{estiba.usadaEn ? new Date(estiba.usadaEn).toLocaleString("es-CO",{dateStyle:"short",timeStyle:"short"}) : ""}
                      </div>
                    </div>

                    {/* Resumen de esta marcación — solo aparece justo después de marcar
                        (en esta misma sesión), con lo usado y lo que faltó en kilos y canastillas */}
                    {cantidadUsadaConfirmada != null && (() => {
                      const { usadas, faltantes, kgUsados, kgFaltantes } = calcularUsoEstiba(estiba, cantidadUsadaConfirmada);
                      const colorFaltante = faltantes > 0 ? "#F9A826" : "rgba(255,255,255,0.5)";
                      return (
                        <div style={{ background:"rgba(99,102,241,0.06)", border:"1px solid rgba(99,102,241,0.2)", borderRadius:9, padding:"10px 12px", marginBottom:10 }}>
                          <div style={{ fontSize:10, fontWeight:700, color:"#a5b4fc", textTransform:"uppercase", letterSpacing:0.4, marginBottom:8 }}>📊 Resumen de esta marcación</div>
                          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8 }}>
                            <div><div style={lbl}>Canastillas usadas</div><div style={{ fontSize:14, fontWeight:800, color:"#00C9A7" }}>{usadas}</div></div>
                            <div><div style={lbl}>Canastillas faltantes</div><div style={{ fontSize:14, fontWeight:800, color:colorFaltante }}>{faltantes}</div></div>
                            <div><div style={lbl}>Kilos usados</div><div style={{ fontSize:14, fontWeight:800, color:"#00C9A7" }}>{kg(kgUsados)} kg</div></div>
                            <div><div style={lbl}>Kilos faltantes</div><div style={{ fontSize:14, fontWeight:800, color:colorFaltante }}>{kg(kgFaltantes)} kg</div></div>
                            <div style={{ gridColumn:"1 / -1" }}><div style={lbl}>Canastillas en kilos</div><div style={{ fontSize:14, fontWeight:800, color:"#a78bfa" }}>{kg(kilosNetosEntre23(kgUsados))}</div></div>
                          </div>
                        </div>
                      );
                    })()}

                    {(() => {
                      const totalCant    = canastillasDeEstiba(estiba).reduce((s,c)=>s+num(c.cantidad),0);
                      const asignadoCant = cantidadAsignadaEstiba(recepcion.id, estiba.numero);
                      const sobrante     = totalCant - asignadoCant;
                      if (sobrante <= 0) {
                        return (
                          <div style={{ background:"rgba(0,201,167,0.08)", border:"1px solid rgba(0,201,167,0.25)", borderRadius:9, padding:"9px 12px", marginBottom:10, fontSize:11.5, color:"#00C9A7" }}>
                            ✓ Las {totalCant} canastillas de esta estiba ya están asignadas a contenedor.
                          </div>
                        );
                      }
                      return (
                        <div style={{ background:"rgba(249,168,38,0.1)", border:"1px solid rgba(249,168,38,0.35)", borderRadius:9, padding:"10px 12px", marginBottom:10 }}>
                          <div style={{ fontSize:12, fontWeight:800, color:"#F9A826", marginBottom:6 }}>
                            ⚠️ Sobran {sobrante} canastillas de esta estiba (de {totalCant} totales) sin asignar a un contenedor.
                          </div>
                          {modoSobranteEstiba !== "elegir" ? (
                            <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
                              <button onClick={()=>setModoSobranteEstiba("elegir")} style={btnPrimario(false,false)}>Asignar a otro contenedor</button>
                              <button onClick={()=>dejarSobranteComoReserva(recepcion.id, estiba.numero, sobrante)} disabled={guardandoSobrante} style={btnSecundario}>
                                {guardandoSobrante ? "Guardando..." : "🗄 Dejar como reserva"}
                              </button>
                            </div>
                          ) : (
                            <div style={{ display:"flex", gap:8, flexWrap:"wrap", alignItems:"flex-end" }}>
                              <div style={{ flex:"1 1 160px", minWidth:0 }}>
                                <CustomSelect value={contenedorSobranteId} onChange={ev=>setContenedorSobranteId(ev.target.value)} style={inp}>
                                  <option value="">Selecciona un contenedor...</option>
                                  {contenedoresProduccion.map(b => <option key={b.id} value={b.id}>{labelContenedor(b)}</option>)}
                                </CustomSelect>
                              </div>
                              <button onClick={()=>asignarSobranteAContenedor(recepcion.id, estiba.numero, sobrante)} disabled={guardandoSobrante} style={btnPrimario(false,guardandoSobrante)}>
                                {guardandoSobrante ? "Guardando..." : "Confirmar"}
                              </button>
                              <button onClick={()=>{ setModoSobranteEstiba(null); setContenedorSobranteId(""); }} style={btnSecundario}>Cancelar</button>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </>
                ) : (
                  <div style={{ background:"rgba(255,255,255,0.03)", border:"1px solid rgba(255,255,255,0.08)", borderRadius:9, padding:"10px 12px", marginBottom:10 }}>
                    {(() => {
                      const totalCant   = canastillasDeEstiba(estiba).reduce((s,c)=>s+num(c.cantidad),0);
                      const asigsEstiba = asignacionesPorEstiba(recepcion.id, estiba.numero);
                      const contenedorAsig = asigsEstiba.length === 1 ? contenedoresProduccion.find(b=>b.id===asigsEstiba[0].contenedorId) : null;
                      return (
                        <div style={{ fontSize:11.5, color:"rgba(255,255,255,0.6)", marginBottom:8 }}>
                          {asigsEstiba.length === 0 && "⚠️ Esta estiba todavía no está asociada a ningún contenedor."}
                          {asigsEstiba.length === 1 && <>Asociada a <b style={{ color:"white" }}>{labelContenedor(contenedorAsig)}</b> — <b style={{ color:"white" }}>{totalCant}</b> canastillas.</>}
                          {asigsEstiba.length > 1 && "Esta estiba está repartida en varios contenedores."}
                        </div>
                      );
                    })()}

                    {modoCantidadUsada !== "parcial" ? (
                      <>
                        <div style={{ fontSize:12, fontWeight:700, color:"white", marginBottom:8 }}>¿Se usaron las canastillas completas de esta estiba?</div>
                        <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
                          <button onClick={()=>marcarEstibaUsada(null)} disabled={marcandoUsada} style={btnPrimario(false, marcandoUsada)}>
                            {marcandoUsada ? "Guardando..." : "✓ Sí, completas"}
                          </button>
                          <button onClick={()=>setModoCantidadUsada("parcial")} style={btnSecundario}>No, se usó menos</button>
                        </div>
                      </>
                    ) : (
                      <div style={{ display:"flex", gap:8, flexWrap:"wrap", alignItems:"flex-end" }}>
                        <div style={{ width:130 }}>
                          <div style={lbl}>Canastillas usadas</div>
                          <input type="number" min="0" autoFocus style={inp} value={cantidadRealUsada} onChange={e=>setCantidadRealUsada(e.target.value)} placeholder="Ej: 20" />
                        </div>
                        <button onClick={()=>marcarEstibaUsada(Number(cantidadRealUsada)||0)} disabled={marcandoUsada || !cantidadRealUsada} style={btnPrimario(false, marcandoUsada)}>
                          {marcandoUsada ? "Guardando..." : "Confirmar"}
                        </button>
                        <button onClick={()=>{ setModoCantidadUsada(null); setCantidadRealUsada(""); }} style={btnSecundario}>Cancelar</button>
                      </div>
                    )}
                  </div>
                )}

                <button onClick={volverDesdeResultadoEstiba} style={{ ...btnSecundario, width:"100%" }}>
                  {subVistaVerif === "manual" ? "← Volver a la lista" : "🔄 Escanear otra estiba"}
                </button>
              </div>
            );
          })()}
        </div>
          )}

        {/* ── Resumen acumulado de la sesión — va creciendo con cada estiba
            que se marca (por escáner o manual), hasta que se reinicia a mano.
            Los valores se pueden ajustar a mano antes de guardar. ── */}
        {resumenVerificacion.estibas > 0 && (
          <div style={{ ...cardS, border:"1px solid rgba(0,201,167,0.3)", background:"rgba(0,201,167,0.05)" }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10, flexWrap:"wrap", gap:8 }}>
              <div style={{ fontSize:12, fontWeight:800, color:"#00C9A7" }}>
                {editandoVerifId ? "✏️ Editando verificación guardada" : "📊 Resumen acumulado"} — {resumenVerificacion.estibas} estiba{resumenVerificacion.estibas > 1 ? "s" : ""} marcada{resumenVerificacion.estibas > 1 ? "s" : ""}
              </div>
              <div style={{ display:"flex", gap:12 }}>
                {!mostrarEdicionResumen && (
                  <button onClick={()=>setMostrarEdicionResumen(true)} style={{ background:"none", border:"none", color:"rgba(255,255,255,0.4)", fontSize:10.5, textDecoration:"underline", cursor:"pointer", padding:0, fontFamily:"inherit" }}>
                    ✏️ Editar
                  </button>
                )}
                <button onClick={reiniciarResumenVerificacion} style={{ background:"none", border:"none", color:"rgba(255,255,255,0.4)", fontSize:10.5, textDecoration:"underline", cursor:"pointer", padding:0, fontFamily:"inherit" }}>
                  {editandoVerifId ? "✕ Cancelar edición" : "🔄 Reiniciar resumen"}
                </button>
              </div>
            </div>
            {mostrarEdicionResumen ? (
              <div style={{ display:"grid", gridTemplateColumns: m ? "1fr 1fr" : "repeat(4,1fr)", gap:8, marginBottom:10 }}>
                <div><div style={lbl}>Canastillas usadas</div><input type="number" min="0" style={inp} value={resumenVerificacion.canastillasUsadas} onChange={e=>setResumenVerificacion(r=>({...r, canastillasUsadas:Number(e.target.value)||0}))} /></div>
                <div><div style={lbl}>Canastillas faltantes</div><input type="number" min="0" style={inp} value={resumenVerificacion.canastillasFaltantes} onChange={e=>setResumenVerificacion(r=>({...r, canastillasFaltantes:Number(e.target.value)||0}))} /></div>
                <div><div style={lbl}>Kilos usados</div><input type="number" min="0" style={inp} value={resumenVerificacion.kgUsados} onChange={e=>setResumenVerificacion(r=>({...r, kgUsados:Number(e.target.value)||0}))} /></div>
                <div><div style={lbl}>Kilos faltantes</div><input type="number" min="0" style={inp} value={resumenVerificacion.kgFaltantes} onChange={e=>setResumenVerificacion(r=>({...r, kgFaltantes:Number(e.target.value)||0}))} /></div>
              </div>
            ) : (
              <div style={{ display:"grid", gridTemplateColumns: m ? "1fr 1fr" : "repeat(4,1fr)", gap:8, marginBottom:10 }}>
                <div><div style={lbl}>Canastillas usadas</div><div style={{ fontSize:16, fontWeight:800, color:"#00C9A7" }}>{resumenVerificacion.canastillasUsadas}</div></div>
                <div><div style={lbl}>Canastillas faltantes</div><div style={{ fontSize:16, fontWeight:800, color: resumenVerificacion.canastillasFaltantes > 0 ? "#F9A826" : "rgba(255,255,255,0.5)" }}>{resumenVerificacion.canastillasFaltantes}</div></div>
                <div><div style={lbl}>Kilos usados</div><div style={{ fontSize:16, fontWeight:800, color:"#00C9A7" }}>{kg(resumenVerificacion.kgUsados)} kg</div></div>
                <div><div style={lbl}>Kilos faltantes</div><div style={{ fontSize:16, fontWeight:800, color: resumenVerificacion.kgFaltantes > 0 ? "#F9A826" : "rgba(255,255,255,0.5)" }}>{kg(resumenVerificacion.kgFaltantes)} kg</div></div>
              </div>
            )}
            <div style={{ marginBottom:10 }}>
              <div style={lbl}>Canastillas en kilos <span style={{ color:"rgba(255,255,255,0.32)", fontWeight:400 }}>(calculado — kilos usados ÷ 23)</span></div>
              <div style={{ ...inp, background:"rgba(132,94,247,0.08)", color:"#a78bfa", fontWeight:700, display:"flex", alignItems:"center" }}>{kg(kilosNetosEntre23(resumenVerificacion.kgUsados))}</div>
            </div>
            <div style={{ marginBottom:10 }}>
              <div style={lbl}>Nota <span style={{ color:"rgba(255,255,255,0.32)", fontWeight:400 }}>(opcional — ej. contenedor o comentario)</span></div>
              <input value={notaVerificacion} onChange={e=>setNotaVerificacion(e.target.value)} placeholder="Ej: MSKU1234567" style={inp} />
            </div>
            <button onClick={guardarResumenVerificacion} disabled={guardandoVerificacion} style={{ ...btnPrimario(false, guardandoVerificacion), width:"100%" }}>
              {guardandoVerificacion ? "Guardando..." : editandoVerifId ? "💾 Guardar cambios" : "💾 Guardar verificación"}
            </button>
          </div>
        )}

        {/* ── Historial de verificaciones guardadas ── */}
        {verificaciones.length > 0 && (
          <div style={cardS}>
            <div style={{ fontSize:12, fontWeight:700, color:"white", marginBottom:10 }}>📋 Historial de verificaciones</div>
            <div style={{ overflowX:"auto" }}>
              <table style={{ width:"100%", borderCollapse:"collapse", fontSize:11.5 }}>
                <thead>
                  <tr style={{ color:"rgba(255,255,255,0.45)", textAlign:"left" }}>
                    <th style={{ padding:"6px" }}>Fecha</th>
                    <th style={{ padding:"6px" }}>Nota</th>
                    <th style={{ padding:"6px" }}>Estibas</th>
                    <th style={{ padding:"6px" }}>Canast. usadas</th>
                    <th style={{ padding:"6px" }}>Canast. faltantes</th>
                    <th style={{ padding:"6px" }}>Kg usados</th>
                    <th style={{ padding:"6px" }}>Kg faltantes</th>
                    <th style={{ padding:"6px" }}>Canast. en kilos</th>
                    <th style={{ padding:"6px" }}>Registrado por</th>
                    <th style={{ padding:"6px" }}></th>
                  </tr>
                </thead>
                <tbody>
                  {verificaciones.map(v => (
                    <tr key={v.id} style={{ borderTop:"1px solid rgba(255,255,255,0.06)" }}>
                      <td style={{ padding:"6px", whiteSpace:"nowrap" }}>{v.fecha}</td>
                      <td style={{ padding:"6px", color:"white" }}>{v.nota || "—"}</td>
                      <td style={{ padding:"6px", textAlign:"center" }}>{v.estibasMarcadas}</td>
                      <td style={{ padding:"6px", color:"#00C9A7", fontWeight:700 }}>{v.canastillasUsadas}</td>
                      <td style={{ padding:"6px", color: v.canastillasFaltantes>0 ? "#F9A826" : "rgba(255,255,255,0.5)", fontWeight:700 }}>{v.canastillasFaltantes}</td>
                      <td style={{ padding:"6px", color:"#00C9A7", fontWeight:700 }}>{kg(v.kgUsados)}</td>
                      <td style={{ padding:"6px", color: v.kgFaltantes>0 ? "#F9A826" : "rgba(255,255,255,0.5)", fontWeight:700 }}>{kg(v.kgFaltantes)}</td>
                      <td style={{ padding:"6px", color:"#a78bfa", fontWeight:700 }}>{kg(kilosNetosEntre23(v.kgUsados))}</td>
                      <td style={{ padding:"6px" }}>{v.registradoPor || "—"}</td>
                      <td style={{ padding:"6px", whiteSpace:"nowrap" }}>
                        <button onClick={()=>editarVerificacionGuardada(v)} style={btnTablaEditar}>Editar</button>
                        <button onClick={()=>eliminarVerificacionGuardada(v)} style={btnTablaEliminar}>Eliminar</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      )}

      {/* ═══ TAB 1 — ASOCIAR CONTENEDOR ═══ */}
      {tabRec === 1 && (
        <div style={{ display:"flex", flexDirection:"column", gap:16 }}>

          <div style={cardS}>
              <div style={{ fontSize:13, fontWeight:700, color:"white", marginBottom:4 }}>🔗 Asociar remisiones a un contenedor</div>
              <div style={{ fontSize:11, color:"rgba(255,255,255,0.4)", marginBottom:10 }}>Selecciona una o varias remisiones — toda su fruta (todas sus estibas, completas) quedará asociada al contenedor que elijas. Si al final no se usó todo, se ajusta después en "Verificación de Estibas".</div>

              <div style={{ display:"flex", flexWrap:"wrap", gap:8, alignItems:"flex-end", marginBottom:10 }}>
                <input value={busquedaAsoc} onChange={e=>setBusquedaAsoc(e.target.value)} placeholder="🔍 Buscar por remisión, proveedor o placa..." style={{ ...inp, flex:"1 1 200px" }} />
                <div style={{ flex:"0 1 150px" }}>
                  <div style={lbl}>Desde</div>
                  <input type="date" style={inp} value={filtroDesdeAsoc} onChange={e=>setFiltroDesdeAsoc(e.target.value)} />
                </div>
                <div style={{ flex:"0 1 150px" }}>
                  <div style={lbl}>Hasta</div>
                  <input type="date" style={inp} value={filtroHastaAsoc} onChange={e=>setFiltroHastaAsoc(e.target.value)} />
                </div>
                {!(filtroDesdeAsoc || filtroHastaAsoc || busquedaAsoc.trim()) && (
                  <div style={{ flex:"0 1 170px" }}>
                    <div style={lbl}>Ver últimas (de cada tipo)</div>
                    <CustomSelect value={limiteHistorialAsoc} onChange={e=>setLimiteHistorialAsoc(e.target.value)} style={inp}>
                      <option value="5">5</option>
                      <option value="10">10</option>
                      <option value="20">20</option>
                      <option value="50">50</option>
                    </CustomSelect>
                  </div>
                )}
                {(filtroDesdeAsoc || filtroHastaAsoc) && (
                  <button onClick={()=>{setFiltroDesdeAsoc("");setFiltroHastaAsoc("");}} style={btnSecundario}>✕ Limpiar</button>
                )}
              </div>

              {errorCargaAsoc && (
                <div style={{ fontSize:12, color:"#ff8a8a", background:"rgba(255,80,80,0.08)", border:"1px solid rgba(255,80,80,0.3)", borderRadius:8, padding:"8px 12px", marginBottom:10, display:"flex", alignItems:"center", gap:10, flexWrap:"wrap" }}>
                  <span>No se pudo cargar completo el listado ({errorCargaAsoc}). Puede estar incompleto.</span>
                  <button onClick={recargarAsoc} style={btnSecundario}>↻ Reintentar</button>
                </div>
              )}
              <div style={{ fontSize:11, color:"rgba(255,255,255,0.4)", marginBottom:8 }}>
                {refrescandoAsoc ? "Cargando… " : ""}{busquedaAsoc.trim() ? "Resultados de la búsqueda (hasta 50)." : filtroDesdeAsoc || filtroHastaAsoc ? "Mostrando el rango de fechas elegido." : `Mostrando las últimas ${limiteHistorialAsoc} de cada tipo — busca o elige un rango de fechas para ver más.`}
              </div>

              {recepcionesAsocFiltradas.length === 0 ? (
                <div style={{ fontSize:12, color:"rgba(255,255,255,0.4)" }}>{refrescandoAsoc ? "Cargando…" : (busquedaAsoc.trim() || filtroDesdeAsoc || filtroHastaAsoc ? "Ninguna recepción coincide con lo buscado." : "Sin recepciones registradas.")}</div>
              ) : (
                <div style={{ overflowX:"auto", marginBottom:14 }}>
                  <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                    <thead>
                      <tr style={{ color:"rgba(255,255,255,0.45)", textAlign:"left" }}>
                        <th style={{ padding:"6px" }}></th>
                        <th style={{ padding:"6px" }}>Remisión</th><th style={{ padding:"6px" }}>Fecha</th>
                        <th style={{ padding:"6px" }}>Proveedor</th><th style={{ padding:"6px" }}>Lote</th><th style={{ padding:"6px" }}>Estibas</th>
                        <th style={{ padding:"6px" }}>Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recepcionesAsocMostradas.map(r => {
                        const estado = estadoAsociacionRecepcion(r);
                        const estadoMeta = {
                          "asociada":    { txt:"✓ Asociada",  col:"#00C9A7" },
                          "parcial":     { txt:"Parcial",     col:"#F9A826" },
                          "sin-asociar": { txt:"Sin asociar", col:"rgba(255,255,255,0.4)" },
                          "sin-estibas": { txt:"Sin estibas", col:"rgba(255,255,255,0.3)" },
                        }[estado];
                        return (
                          <tr key={r.id} style={{ borderTop:"1px solid rgba(255,255,255,0.06)", cursor:"pointer" }} onClick={()=>toggleSeleccionAsoc(r.id)}>
                            <td style={{ padding:"6px" }} onClick={e=>e.stopPropagation()}>
                              <input type="checkbox" checked={seleccionAsoc.includes(r.id)} onChange={()=>toggleSeleccionAsoc(r.id)} style={{ width:16, height:16 }} />
                            </td>
                            <td style={{ padding:"6px", color:"white", fontWeight:600 }}>{r.remision || "—"}</td>
                            <td style={{ padding:"6px" }}>{r.fecha}</td>
                            <td style={{ padding:"6px" }}>{r.proveedor || "—"}</td>
                            <td style={{ padding:"6px" }}>{r.lote || <span style={{ color:"rgba(255,255,255,0.3)" }}>sin lote</span>}</td>
                            <td style={{ padding:"6px" }}>{r.estibas.length}</td>
                            <td style={{ padding:"6px", color:estadoMeta.col, fontWeight:700 }}>{estadoMeta.txt}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div style={{ display:"flex", gap:8, flexWrap:"wrap", alignItems:"flex-end", paddingTop:12, borderTop:"1px solid rgba(255,255,255,0.08)" }}>
                <div style={{ flex:"1 1 200px", minWidth:0 }}>
                  <div style={lbl}>Contenedor</div>
                  <SearchableSelect value={contenedorAsocSel} onChange={e=>setContenedorAsocSel(e.target.value)} placeholder="Buscar contenedor..." style={inp}>
                    <option value="">Selecciona...</option>
                    {contenedoresProduccion.map(b => <option key={b.id} value={b.id}>{labelContenedor(b)}</option>)}
                  </SearchableSelect>
                </div>
                <button onClick={asociarRemisionesSeleccionadas} disabled={!contenedorAsocSel || seleccionAsoc.length===0 || guardandoAsociacion} style={btnPrimario(false, guardandoAsociacion)}>
                  {guardandoAsociacion ? "Guardando..." : `Asociar ${seleccionAsoc.length || ""} remisión(es)`}
                </button>
                <button onClick={desasociarRemisionesSeleccionadas} disabled={seleccionAsoc.length===0 || guardandoAsociacion} style={btnTablaEliminar}>
                  ✕ Desasociar {seleccionAsoc.length || ""} remisión(es)
                </button>
              </div>
            </div>

            {/* ── Estibas en reserva: sobrante de canastillas sin contenedor,
                disponible para asignar a otro contenedor ── */}
            {asignacionesEnReserva.length > 0 && (
              <div style={cardS}>
                <div style={{ fontSize:13, fontWeight:700, color:"white", marginBottom:4 }}>🗄 Estibas en reserva</div>
                <div style={{ fontSize:11, color:"rgba(255,255,255,0.4)", marginBottom:10 }}>Canastillas que quedaron sin contenedor (sobrante al validar el uso) — disponibles para asignar a otro contenedor.</div>
                <div style={{ overflowX:"auto" }}>
                  <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                    <thead>
                      <tr style={{ color:"rgba(255,255,255,0.45)", textAlign:"left" }}>
                        <th style={{ padding:"6px" }}>Remisión</th><th style={{ padding:"6px" }}>Fecha</th>
                        <th style={{ padding:"6px" }}>Proveedor</th><th style={{ padding:"6px" }}>Estiba</th>
                        <th style={{ padding:"6px" }}>Canastillas disponibles</th>
                        <th style={{ padding:"6px" }}>Registrado por</th>
                        <th style={{ padding:"6px" }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {asignacionesEnReserva.map(a => (
                        <tr key={a.id} style={{ borderTop:"1px solid rgba(255,255,255,0.06)" }}>
                          <td style={{ padding:"6px", color:"white", fontWeight:600 }}>{a.recepcion.remision || "—"}</td>
                          <td style={{ padding:"6px" }}>{a.recepcion.fecha}</td>
                          <td style={{ padding:"6px" }}>{a.recepcion.proveedor || "—"}</td>
                          <td style={{ padding:"6px" }}>#{a.numeroEstiba}</td>
                          <td style={{ padding:"6px", fontWeight:700, color:"#F9A826" }}>{a.cantidadCanastillas}</td>
                          <td style={{ padding:"6px" }}>{a.registradoPor || "—"}</td>
                          <td style={{ padding:"6px", whiteSpace:"nowrap" }} onClick={e=>e.stopPropagation()}>
                            {reasignandoId === a.id ? (
                              <div style={{ display:"flex", gap:6, alignItems:"center" }}>
                                <CustomSelect value={contenedorReasignarSel} onChange={e=>setContenedorReasignarSel(e.target.value)} style={{ ...inp, minWidth:160 }}>
                                  <option value="">Selecciona un contenedor...</option>
                                  {contenedoresProduccion.map(b => <option key={b.id} value={b.id}>{labelContenedor(b)}</option>)}
                                </CustomSelect>
                                <button onClick={()=>reasignarReservaAContenedor(a)} disabled={!contenedorReasignarSel || guardandoReasignacion} style={btnPrimario(false, guardandoReasignacion)}>
                                  {guardandoReasignacion ? "..." : "Confirmar"}
                                </button>
                                <button onClick={()=>{ setReasignandoId(null); setContenedorReasignarSel(""); }} style={btnSecundario}>Cancelar</button>
                              </div>
                            ) : (
                              <>
                                <button onClick={()=>setReasignandoId(a.id)} style={btnTablaEditar}>Asignar a contenedor</button>
                                <button onClick={()=>eliminarReservaYDesmarcar(a)} style={btnTablaEliminar} title="Elimina la reserva y desmarca la estiba como usada">✕</button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
        </div>
      )}

      {/* ── Código de lote escrito a mano ── */}
      {loteManual && (
        <div onClick={() => !loteManual.guardando && setLoteManual(null)} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.75)", zIndex:9999, display:"flex", alignItems:"center", justifyContent:"center", padding:20 }}>
          <div onClick={e => e.stopPropagation()} style={{ background:"#1a1f2e", border:"1px solid rgba(132,94,247,0.4)", borderRadius:12, padding:20, maxWidth:380, width:"100%" }}>
            <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", fontWeight:700, marginBottom:6 }}>✏️ CÓDIGO DE LOTE MANUAL{loteManual.r.remision ? ` — REMISIÓN ${loteManual.r.remision}` : ""}</div>
            {loteManual.aviso && <div style={{ fontSize:12, color:"#fca5a5", marginBottom:8 }}>{loteManual.aviso}</div>}
            <input autoFocus value={loteManual.codigo} onChange={e => setLoteManual(s => ({ ...s, codigo: e.target.value.toUpperCase(), error: "" }))}
              onKeyDown={e => { if (e.key === "Enter") guardarLoteManual(); }}
              placeholder="MP-MEN01-26-283-01" style={{ ...inp, fontSize:16, fontWeight:800, letterSpacing:0.5 }} />
            <div style={{ fontSize:10.5, color:"rgba(255,255,255,0.4)", marginTop:5 }}>Formato: MP-MEN01-año-día juliano-consecutivo (ej. {prefijoLoteHoy()}01)</div>
            {loteManual.error && <div style={{ fontSize:12, color:"#fca5a5", marginTop:8 }}>⚠️ {loteManual.error}</div>}
            <div style={{ display:"flex", gap:8, marginTop:12 }}>
              <button onClick={guardarLoteManual} disabled={loteManual.guardando} style={{ flex:1, background:"linear-gradient(135deg,#845EF7,#6366F1)", border:"none", borderRadius:8, color:"white", padding:"10px", fontSize:12, fontWeight:700, cursor:"pointer", opacity: loteManual.guardando ? 0.6 : 1 }}>
                {loteManual.guardando ? "Guardando..." : "Guardar y ver QR"}
              </button>
              <button onClick={() => setLoteManual(null)} disabled={loteManual.guardando} style={{ flex:1, ...btnSecundario }}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Elegir formato de la tirilla del lote ── */}
      {loteQr && (
        <div onClick={() => setLoteQr(null)} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.75)", zIndex:9999, display:"flex", alignItems:"center", justifyContent:"center", padding:20 }}>
          <div onClick={e => e.stopPropagation()} style={{ background:"#1a1f2e", border:"1px solid rgba(132,94,247,0.4)", borderRadius:12, padding:20, maxWidth:360, width:"100%", textAlign:"center" }}>
            <div style={{ fontSize:11, color:"rgba(255,255,255,0.5)", fontWeight:700, marginBottom:4 }}>🏷️ LOTE DE MATERIA PRIMA</div>
            <div style={{ fontSize:20, fontWeight:900, color:"#c4b5fd", marginBottom:14, letterSpacing:0.5 }}>{loteQr.codigoLote}</div>
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={() => imprimirTirillaLote("rollo")} style={{ flex:1, ...btnTablaEditar, padding:"10px" }}>🖨 Rollo</button>
              <button onClick={() => imprimirTirillaLote("word")} style={{ flex:1, ...btnTablaEditar, padding:"10px" }}>📝 Hoja carta</button>
            </div>
            <div style={{ display:"flex", gap:8, marginTop:10 }}>
              <button onClick={borrarQrLote} style={{ flex:1, ...btnTablaEliminar, padding:"10px" }}>🗑 Eliminar QR</button>
              <button onClick={() => setLoteQr(null)} style={{ flex:1, ...btnSecundario }}>Cerrar</button>
            </div>
          </div>
        </div>
      )}

      {tabRec === 3 && <ControlCanastillasTab m={m} inp={inp} lbl={lbl} />}

      {/* ── Modal vista previa del informe ── */}
      {preview && (
        <div style={{ position:"fixed", top:0, left:0, right:0, bottom:0, background:"rgba(0,0,0,0.75)", zIndex:9999, display:"flex", flexDirection:"column", padding: m ? 8 : 24 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
            <div style={{ color:"white", fontSize:13, fontWeight:700 }}>📄 {preview.titulo || "Vista previa — Informe de Recepción"}</div>
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={() => previewIframeRef.current?.contentWindow?.print()} style={{ background:"linear-gradient(135deg,#845EF7,#6366F1)", border:"none", borderRadius:8, color:"white", padding:"8px 16px", fontSize:12, fontWeight:700, cursor:"pointer" }}>
                🖨 Imprimir
              </button>
              <button onClick={descargarInforme} style={{ background:"rgba(132,94,247,0.15)", border:"1px solid rgba(132,94,247,0.4)", borderRadius:8, color:"#c4b5fd", padding:"8px 16px", fontSize:12, fontWeight:700, cursor:"pointer" }}>
                ⬇ Descargar
              </button>
              <button onClick={cerrarPreview} style={{ background:"rgba(255,255,255,0.10)", border:"1px solid rgba(255,255,255,0.20)", borderRadius:8, padding:"8px 14px", fontSize:12, color:"rgba(255,255,255,0.78)", cursor:"pointer" }}>
                ✕ Cerrar
              </button>
            </div>
          </div>
          <iframe ref={previewIframeRef} src={preview.url} style={{ flex:1, border:"none", borderRadius:10, background:"white" }} title="Vista previa del informe" />
        </div>
      )}

      {/* ── Visor de la foto de evidencia del peso bruto ── */}
      {imagenAmpliada && (
        <div onClick={() => setImagenAmpliada(null)} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.85)", zIndex:9999, display:"flex", alignItems:"center", justifyContent:"center", padding:20, cursor:"zoom-out" }}>
          <img src={imagenAmpliada} alt="Evidencia peso bruto ampliada" style={{ maxWidth:"100%", maxHeight:"100%", borderRadius:8, boxShadow:"0 12px 40px rgba(0,0,0,0.6)" }} />
          <button onClick={() => setImagenAmpliada(null)} style={{ position:"absolute", top:20, right:20, background:"rgba(255,255,255,0.12)", border:"1px solid rgba(255,255,255,0.25)", borderRadius:8, color:"white", fontSize:20, width:36, height:36, cursor:"pointer" }}>✕</button>
        </div>
      )}
    </div>
  );
}
