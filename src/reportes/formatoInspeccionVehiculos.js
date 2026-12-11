// Registro de Inspección de Vehículos Entrantes — formato TP-DOP-REG-013
// (Moldes/5.13.02). Se llena el Excel oficial (public/formatos/...) con las
// recepciones de entrada del rango elegido, todas en una sola hoja: si son
// más de las 16 filas que trae el formato, se agregan filas y el bloque de
// firmas baja al final.
//
// Solo se escribe lo que está registrado en la recepción. Lo que falte
// (recepciones viejas sin inspección, sin hora, sin placa…) queda en blanco.

import { cargarLogoBase64 } from "./informesProceso.js";

export const PLANTILLA_INSP_VEHICULOS = "/formatos/TP-DOP-REG-013_Inspeccion_Vehiculos_Entrantes.xlsx";

export const TIPOS_CARGA = ["Fruta", "Empaque", "Insumos", "Otro"];
export const CONCEPTOS_INGRESO = ["Aprobado", "Rechazado"];

const FILA_INICIO = 9;     // primera fila de datos del formato
const FILAS_FORMATO = 16;  // filas 9..24
const ALTO_FILA = 18;
// Bloque de firmas (filas 25-26 del formato), en columnas.
const MERGES_FIRMAS = [["A", "C"], ["D", "F"], ["G", "I"]];

const kg = (n) => Number(n || 0).toLocaleString("es-CO", { maximumFractionDigits: 0 });
const textoCumple = (v) => (v === "C" ? "Cumple" : v === "NC" ? "No cumple" : "");

function fechaHora(r) {
  const [y, m, d] = String(r.fecha || "").split("-");
  const fecha = y && m && d ? `${d}/${m}/${y}` : "";
  return [fecha, (r.horaInicio || "").trim()].filter(Boolean).join(" ");
}

function tipoCarga(r) {
  if (!r.inspTipoCarga) return "";
  const partes = [r.inspTipoCarga];
  const n = (r.estibas || []).length;
  if (r.inspTipoCarga === "Fruta") {
    if (n) partes.push(`${n} estiba${n === 1 ? "" : "s"}`);
    if (Number(r.total) > 0) partes.push(`${kg(r.total)} kg`);
  }
  return partes.join(" – ");
}

// Devuelve las filas del formato (una por recepción de entrada), en orden de
// fecha y hora de llegada.
export function filasInspeccionVehiculos(recepciones) {
  return recepciones
    .filter(r => r.tipo === "entrada")
    .slice()
    .sort((a, b) =>
      (a.fecha || "").localeCompare(b.fecha || "") ||
      (a.horaInicio || "99:99").localeCompare(b.horaInicio || "99:99") ||
      (a.id || 0) - (b.id || 0))
    .map(r => [
      fechaHora(r),
      (r.placa || "").trim().toUpperCase(),
      (r.conductor || "").split(/\s+/).filter(Boolean).join(" "),
      tipoCarga(r),
      textoCumple(r.inspHigiene),
      textoCumple(r.inspPiso),
      textoCumple(r.inspPlagas),
      r.inspConcepto || "",
      (r.inspInspector || "").trim(),
    ]);
}

// Genera el .xlsx y devuelve un Blob.
export async function generarExcelInspeccionVehiculos(recepciones) {
  const { default: ExcelJS } = await import("exceljs");
  const resp = await fetch(PLANTILLA_INSP_VEHICULOS);
  if (!resp.ok) throw new Error(`No se pudo cargar la plantilla del formato (${resp.status}).`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await resp.arrayBuffer());
  const ws = wb.worksheets[0];

  const filas = filasInspeccionVehiculos(recepciones);
  const extra = Math.max(0, filas.length - FILAS_FORMATO);
  const ultimaFormato = FILA_INICIO + FILAS_FORMATO - 1; // 24

  if (extra > 0) {
    // ExcelJS no mueve las celdas combinadas al insertar filas: se separan
    // las de las firmas, se insertan las filas y se vuelven a combinar abajo.
    for (const fila of [25, 26]) for (const [a, b] of MERGES_FIRMAS) ws.unMergeCells(`${a}${fila}:${b}${fila}`);
    ws.duplicateRow(ultimaFormato, extra, true);
    for (const fila of [25, 26]) for (const [a, b] of MERGES_FIRMAS) ws.mergeCells(`${a}${fila + extra}:${b}${fila + extra}`);
  }

  const totalFilas = Math.max(filas.length, FILAS_FORMATO);
  for (let i = 0; i < totalFilas; i++) {
    const row = ws.getRow(FILA_INICIO + i);
    row.height = ALTO_FILA;
    const valores = filas[i] || [];
    for (let c = 1; c <= 9; c++) {
      const cell = row.getCell(c);
      cell.value = valores[c - 1] || null;
      cell.alignment = { ...(cell.alignment || {}), vertical: "middle", wrapText: true, horizontal: c >= 5 ? "center" : "left" };
    }
  }

  const ultimaFila = 27 + extra;
  ws.pageSetup.printArea = `A1:J${ultimaFila}`;
  ws.pageSetup.printTitlesRow = "1:2";
  ws.pageSetup.fitToPage = true;
  ws.pageSetup.fitToWidth = 1;
  ws.pageSetup.fitToHeight = 0;

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

// ── Versión para ver / imprimir (PDF) ─────────────────────────────
// Misma información y estructura que el Excel, en HTML imprimible
// (A4 horizontal). Desde la vista previa se imprime o se guarda como PDF.
export const FORMATO_INSP_VEHICULOS = {
  titulo:      "REGISTRO DE INSPECCIÓN DE VEHÍCULOS ENTRANTES",
  empresa:     "TIERRA PROMETIDA TRADING S.A.S.",
  sistema:     "SISTEMA DE GESTIÓN DE INOCUIDAD (PRIMUSGFS / BPM / HACCP)",
  codigo:      "TP-DOP-REG-013",
  version:     "01",
  vigencia:    "30-jun.-2026",
  responsable: "Calidad / Inocuidad",
  aprobo:      "Gerencia / DAF",
};
const COLUMNAS = ["Fecha/Hora", "Placa", "Conductor", "Tipo Carga", "Higiene / Olores", "Piso/Paredes", "Ausencia Plagas", "Concepto Ingreso", "Firma Inspector"];

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export async function generarInformeInspeccionVehiculosHtml(recepciones, { desde = "", hasta = "" } = {}) {
  const logoSrc = await cargarLogoBase64();
  const F = FORMATO_INSP_VEHICULOS;
  const filas = filasInspeccionVehiculos(recepciones);
  const fmt = (iso) => { const [y, m, d] = String(iso || "").split("-"); return y && m && d ? `${d}/${m}/${y}` : ""; };
  const periodo = desde || hasta
    ? `Del ${fmt(desde) || "inicio"} al ${fmt(hasta) || "hoy"}`
    : filas.length ? `Del ${filas[0][0].slice(0, 10)} al ${filas[filas.length - 1][0].slice(0, 10)}` : "";

  const claseCelda = (i, v) =>
    i >= 4 && (v === "No cumple" || v === "Rechazado") ? ' class="c nc"' :
    i >= 4 && (v === "Cumple" || v === "Aprobado") ? ' class="c ok"' :
    i >= 4 ? ' class="c"' : "";
  const cuerpo = filas.length
    ? filas.map(f => `<tr>${f.map((v, i) => `<td${claseCelda(i, v)}>${esc(v)}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="9" class="vacio">Sin recepciones de entrada en el rango elegido.</td></tr>`;
  const rechazados = filas.filter(f => f[7] === "Rechazado").length;
  const sinInspeccion = filas.filter(f => !f[4] && !f[5] && !f[6] && !f[7]).length;

  const firma = (titulo, nombre, cargo) => `
    <div class="firma">
      <div class="firma-tit">${esc(titulo)}</div>
      <div class="firma-campo"><b>Nombre:</b> ${esc(nombre) || "&nbsp;"}</div>
      <div class="firma-campo"><b>Cargo:</b> ${esc(cargo) || "&nbsp;"}</div>
      <div class="firma-img"></div>
      <div class="firma-campo linea"><b>Firma</b></div>
      <div class="firma-campo"><b>Fecha:</b></div>
    </div>`;

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${esc(F.codigo)} — Inspección de Vehículos Entrantes${periodo ? ` — ${esc(periodo)}` : ""}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Segoe UI",Arial,sans-serif;color:#1f2937;background:#eef0f3;font-size:10.5px}
.sheet{max-width:1120px;margin:18px auto;background:#fff;padding:24px 28px;box-shadow:0 4px 18px rgba(0,0,0,0.08)}
table{width:100%;border-collapse:collapse}
td,th{border:1px solid #9ca3af;padding:4px 6px;vertical-align:middle}
.hdr .logo{width:140px;text-align:center}
.hdr .logo img{max-width:120px;max-height:62px;object-fit:contain}
.hdr .titulo{text-align:center;font-weight:800;font-size:13px;color:#173d1a;line-height:1.35}
.hdr .titulo small{display:block;font-weight:600;font-size:9.5px;color:#4b5563;margin-top:3px}
.hdr .k{width:170px;font-weight:700;color:#374151;background:#f3f4f6}
.meta{margin-top:8px;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid #9ca3af}
.meta div{padding:4px 8px;border-right:1px solid #9ca3af}
.meta div:last-child{border-right:none}
.meta b{color:#374151}
.periodo{margin:12px 0 8px;font-weight:700;font-size:11.5px;color:#111827}
.periodo span{font-weight:600;color:#4b5563}
.insp th{background:#173d1a;color:#fff;font-size:10px;font-weight:800;text-align:center}
.insp td{line-height:1.3}
.insp .c{text-align:center;font-weight:700}
.insp .ok{color:#166534}
.insp .nc{color:#b91c1c;background:#fee2e2}
.insp .vacio{text-align:center;color:#9ca3af;font-style:italic;padding:14px}
.firmas{margin-top:14px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:1px solid #9ca3af}
.firma{padding:9px 11px;border-right:1px solid #9ca3af;display:flex;flex-direction:column;gap:5px}
.firma:last-child{border-right:none}
.firma-tit{font-weight:800;color:#173d1a;font-size:10px;min-height:26px;text-transform:uppercase;letter-spacing:0.2px}
.firma-campo{font-size:10px}
.firma-img{height:46px}
.linea{border-top:1.5px solid #374151;padding-top:3px;text-align:center}
.pie{margin-top:12px;font-size:9.5px;color:#6b7280;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
@media print{
  body{background:#fff}
  .sheet{margin:0;max-width:100%;box-shadow:none;padding:0}
  .insp tr,.firmas{break-inside:avoid}
  .insp thead{display:table-header-group}
  .insp th,.insp .nc,.hdr .k{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  @page{size:A4 landscape;margin:10mm}
}
</style></head><body>
<div class="sheet">

  <table class="hdr">
    <tr>
      <td class="logo" rowspan="3">${logoSrc ? `<img src="${logoSrc}" alt="Tierra Prometida" />` : esc(F.empresa)}</td>
      <td class="titulo" rowspan="3">${esc(F.titulo)}<small>${esc(F.empresa)} — ${esc(F.sistema)}</small></td>
      <td class="k">CÓDIGO: ${esc(F.codigo)}</td>
    </tr>
    <tr><td class="k">VERSIÓN: ${esc(F.version)}</td></tr>
    <tr><td class="k">VIGENCIA: ${esc(F.vigencia)}</td></tr>
  </table>
  <div class="meta">
    <div><b>Código documento:</b> ${esc(F.codigo)}</div>
    <div><b>Versión / Vigencia:</b> ${esc(F.version)} | ${esc(F.vigencia)}</div>
    <div><b>Responsable:</b> ${esc(F.responsable)}</div>
    <div><b>Aprobó:</b> ${esc(F.aprobo)}</div>
  </div>

  <div class="periodo">${esc(periodo)} · ${filas.length} vehículo${filas.length === 1 ? "" : "s"}${rechazados ? ` · <span style="color:#b91c1c">${rechazados} rechazado${rechazados === 1 ? "" : "s"}</span>` : ""}${sinInspeccion ? ` · <span>${sinInspeccion} sin inspección registrada</span>` : ""}</div>

  <table class="insp">
    <thead><tr>${COLUMNAS.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${cuerpo}</tbody>
  </table>

  <div class="firmas">
    ${firma("Realizó la actividad (Operario / Inspector)", "", "")}
    ${firma("Visto bueno de Inocuidad y Calidad", "Cristian Jauregui / Luz Elena Bueno", "Coordinador Inocuidad / Sup. BPM")}
    ${firma("Aprobación Jefe de Planta / Operaciones", "Jose Luis Garcia Munive", "Jefe de Planta / Operaciones")}
  </div>

  <div class="pie">
    <span>Documento controlado | ${esc(F.empresa)} | ${esc(F.codigo)} | V${esc(F.version)}</span>
    <span>Generado el ${new Date().toLocaleString("es-CO")}</span>
  </div>
</div>
</body></html>`;
}
