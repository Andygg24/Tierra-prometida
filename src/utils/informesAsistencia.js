// Informes para gerencia:
//  · buildInformeContenedor → informe individual de un contenedor (proceso) con su liquidación.
//  · buildInformeSemana     → informe grupal de la semana: todos los contenedores y todas las personas.
// Los dos usan el mismo cálculo (pagoContenedores.js), así que siempre cuadran entre sí.
import { cargarLogoBase64 } from "./qrAsistencia.js";
import {
  liquidarContenedor, horasEnProceso, horasFmt, fmtCOP, esSinNumero, REGLAS_BASE,
} from "./pagoContenedores.js";
import { textoCorreccion } from "./asistenciaControl.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
const hora = (iso) => new Date(iso).toLocaleTimeString("es-CO", { hour:"2-digit", minute:"2-digit" });
const fechaLarga = (iso) => new Date(iso).toLocaleDateString("es-CO", { weekday:"long", day:"2-digit", month:"long", year:"numeric" });
const diaHora = (iso) => new Date(iso).toLocaleString("es-CO", { weekday:"short", day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit" });
const diaCorto = (d) => d.toLocaleDateString("es-CO", { weekday:"short", day:"2-digit", month:"short" });

const ESTILOS = `
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Arial,Helvetica,sans-serif;background:#fff;color:#1a1a1a;padding:24px;font-size:12px}
  .header{text-align:center;border-bottom:3px solid #845EF7;padding-bottom:14px;margin-bottom:18px}
  .header img{width:38px;height:38px;object-fit:contain;margin:0 auto 4px}
  .htitle{color:#845EF7;font-size:20px;font-weight:800}
  .sub{color:#666;font-size:12px;margin-top:3px}
  .badge{display:inline-block;background:#fef3c7;color:#92400e;padding:2px 10px;border-radius:20px;font-size:9px;font-weight:800;margin-top:6px}
  .stats{display:flex;gap:10px;margin-bottom:14px;flex-wrap:wrap}
  .stat{flex:1;min-width:100px;background:#f5f3ff;border-radius:10px;padding:10px;text-align:center}
  .stl{font-size:9px;color:#666;text-transform:uppercase;letter-spacing:0.4px}
  .stv{font-size:14px;font-weight:800;color:#1a1a1a;margin-top:2px}
  .sec{font-size:13px;font-weight:800;color:#6d28d9;background:#ede9fe;border-left:4px solid #6d28d9;padding:7px 12px;margin:18px 0 10px;border-radius:0 6px 6px 0}
  .regla{font-size:10px;color:#555;background:#fafafa;border:1px solid #eee;border-radius:8px;padding:8px 10px;margin-bottom:10px;line-height:1.5}
  table{width:100%;border-collapse:collapse;font-size:11px}
  th{background:#6d28d9;color:#fff;padding:7px 8px;text-align:left}
  td{padding:6px 8px;border-bottom:1px solid #eee;vertical-align:top}
  tfoot td{font-weight:800;background:#f5f3ff;border-top:2px solid #ddd6fe}
  .r{text-align:right;white-space:nowrap}.c{text-align:center}
  .nota{font-weight:400;color:#b45309;font-size:9px}
  .fotos{display:flex;flex-wrap:wrap;margin-top:8px}
  .obs{background:#fff7ed;border-left:3px solid #f59e0b;border-radius:0 6px 6px 0;padding:8px 10px 8px 26px;font-size:11px;color:#7c2d12;line-height:1.6}
  .total{display:flex;justify-content:space-between;font-size:15px;font-weight:800;color:#6d28d9;border-top:2px solid #ede9fe;padding-top:10px;margin-top:10px}
  @media print{body{padding:10px}}`;

const pie = () => `<div style="text-align:center;font-size:9px;color:#bbb;margin-top:24px;border-top:1px solid #f0f0f0;padding-top:10px">
  Generado el ${new Date().toLocaleString("es-CO")} · JARVIS · Tierra Prometida Trading</div>`;

const encabezado = (logo, sub, badge) => `<div class="header">
  ${logo ? `<img src="${logo}"/>` : ""}
  <div class="htitle">TIERRA PROMETIDA TRADING</div>
  <div class="sub">${sub}</div>
  ${badge ? `<div class="badge">${badge}</div>` : ""}
</div>`;

// ── Informe individual de un contenedor ──────────────────────────────
// sesion: { id, contenedorId, turno, valorBase, abiertaEn, cerradaEn, activa, asignados, fotos }
// Para el informe de cierre se pasa la sesión ya con activa:false y cerradaEn = ahora.
// ── Personal administrativo: solo asistencia, aparte (no se liquida) ──
// Tiempo adentro = suma de cada tramo entrada→salida (si sigue adentro, hasta ahora).
export function seccionAdministrativos({ eventos, administrativos = [], nombreDe, docDe = (n) => n, titulo = "👔 Personal administrativo — asistencia (no se liquida)" }) {
  const esAdm = new Set(administrativos);
  const porNum = new Map();
  eventos.filter(e => esAdm.has(e.empNum)).forEach(e => { if (!porNum.has(e.empNum)) porNum.set(e.empNum, []); porNum.get(e.empNum).push(e); });
  if (!porNum.size) return "";
  const filas = [...porNum].sort((a, b) => String(nombreDe(a[0])).localeCompare(String(nombreDe(b[0])))).map(([num, evs]) => {
    evs.sort((a, b) => new Date(a.hora) - new Date(b.hora));
    let ms = 0, desde = null;
    evs.forEach(e => { if (e.tipo === "entrada") desde = new Date(e.hora); else if (desde) { ms += new Date(e.hora) - desde; desde = null; } });
    const adentro = evs[evs.length - 1].tipo === "entrada";
    if (adentro && desde) ms += Date.now() - desde;
    const mov = evs.map(e => `<span style="color:${e.tipo === "entrada" ? "#1D6F42" : "#e53935"}">${e.tipo === "entrada" ? "↳" : "↰"} ${new Date(e.hora).toLocaleString("es-CO", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>`).join(" · ");
    return `<tr><td><strong>${esc(nombreDe(num))}</strong><div style="color:#888;font-size:10px">${esc(docDe(num))}</div></td>
      <td class="c" style="font-weight:700;white-space:nowrap;color:${adentro ? "#1D6F42" : "#e53935"}">${adentro ? "🟢 Adentro" : "🔴 Salió"}</td>
      <td style="font-size:10px">${mov}</td>
      <td class="c" style="font-weight:700;white-space:nowrap">${horasFmt(ms)}${adentro ? '<div class="nota" style="color:#999">en curso</div>' : ""}</td></tr>`;
  }).join("");
  return `<div class="sec">${titulo}</div>
  <table><thead><tr><th>Persona</th><th class="c">Estado</th><th>Movimientos (↳ entrada · ↰ salida)</th><th class="c">Tiempo adentro</th></tr></thead><tbody>${filas}</tbody></table>`;
}

// `administrativos`: nums del personal administrativo — no se liquidan; van aparte, solo con su asistencia.
export async function buildInformeContenedor({ sesion: sesionIn, numContenedor, eventos: eventosIn, ajustes = [], correcciones = [], reglas = REGLAS_BASE, nombreDe, docDe = (n) => n, administrativos = [] }) {
  const logo = await cargarLogoBase64();
  const esAdm = new Set(administrativos);
  const sesion = { ...sesionIn, asignados: (sesionIn.asignados || []).filter(n => !esAdm.has(n)) };
  const eventos = eventosIn.filter(e => !esAdm.has(e.empNum));
  const admHtml = seccionAdministrativos({ eventos: eventosIn.filter(e => e.sesionId === sesion.id), administrativos, nombreDe, docDe });
  const cerrado = !sesion.activa;
  const liq = liquidarContenedor({ sesion, eventos, ajustes, reglas });
  const evsSesion = eventos.filter(e => e.sesionId === sesion.id);
  const porNum = new Map(liq.personas.map(p => [p.num, p]));
  const todas = [...liq.personas.map(p => p.num), ...liq.noVinieron]
    .sort((a, b) => String(nombreDe(a)).localeCompare(String(nombreDe(b))));
  const observaciones = [];

  const filas = todas.map(num => {
    const p = porNum.get(num);
    const h = p || horasEnProceso(evsSesion.filter(e => e.empNum === num), { cerrado, reglas });
    const movimientos = h.eventos.length
      ? h.eventos.map(e => `<span style="color:${e.tipo === "entrada" ? "#1D6F42" : "#e53935"}">${e.tipo === "entrada" ? "↳" : "↰"} ${hora(e.hora)}${e.via === "correccion" ? " ✏️" : ""}</span>`).join(" · ")
      : "—";
    const ultimo = h.eventos[h.eventos.length - 1];
    const estado = !p ? "✖ No llegó" : ultimo?.tipo === "entrada" ? (cerrado ? "⚠️ Sin salida" : "🟢 Adentro") : "🔴 Salió";
    if (!p) observaciones.push({ num, texto: "Estaba asignado pero no marcó entrada — no se le paga este contenedor" });
    h.obs.forEach(o => observaciones.push({ num, texto: o }));
    const ok = p && !(cerrado && h.sinSalida);
    return `<tr>
      <td><strong>${esc(nombreDe(num))}</strong><div style="color:#888;font-size:10px">${esc(docDe(num))}</div></td>
      <td class="c" style="color:${ok ? "#1D6F42" : "#e53935"};font-weight:700;white-space:nowrap">${estado}</td>
      <td style="font-size:10px">${movimientos}</td>
      <td class="c" style="font-weight:700;white-space:nowrap">${p ? horasFmt(h.ms + h.enCursoMs) : "—"}${h.enCursoMs ? '<div class="nota" style="color:#999">en curso</div>' : ""}${h.ms > reglas.horasMax * 3600000 ? `<div class="nota">más de ${reglas.horasMax} h</div>` : ""}</td>
      <td class="r">${p ? fmtCOP(p.pago) : "—"}${p?.parcial ? `<div class="nota">por horas (${fmtCOP(p.valorHora)}/h)</div>` : ""}</td>
      <td class="r">${p?.totalAjustes ? fmtCOP(p.totalAjustes) : "—"}</td>
      <td class="r" style="font-weight:800">${p ? fmtCOP(p.total) : "—"}</td>
      <td class="c">${h.obs.length || !p ? "⚠️" : "✓"}</td>
    </tr>`;
  }).join("");

  const sumaPagos = liq.personas.reduce((s, p) => s + p.pago, 0);
  const sumaAjustes = liq.personas.reduce((s, p) => s + p.totalAjustes, 0);
  const obsHtml = observaciones.map(o => `<li><strong>${esc(nombreDe(o.num))}:</strong> ${esc(o.texto)}</li>`).join("");
  const ajHtml = liq.ajustes.map(a => `<tr><td>${esc(a.concepto)}</td><td>${a.empNum ? esc(nombreDe(a.empNum)) : "General (repartido entre todos)"}</td><td class="r">${fmtCOP(a.monto)}</td></tr>`).join("");
  const corrHtml = correcciones.filter(x => x.sesionId === sesion.id).map(x => `<li>${esc(textoCorreccion(x, nombreDe))}</li>`).join("");
  const fotos = (sesion.fotos || []).map(f => `<img src="${f}" style="width:140px;height:140px;object-fit:cover;border-radius:10px;margin:4px" />`).join("");
  const sinNum = esSinNumero(numContenedor);

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<title>Informe contenedor ${esc(numContenedor)}</title><style>${ESTILOS}</style></head><body>
  ${encabezado(logo, `Informe y liquidación del contenedor <strong>${esc(numContenedor)}</strong>`,
    !cerrado ? "⏱ PROCESO EN CURSO — VISTA PREVIA" : sinNum ? "⚠️ PROCESO SIN NÚMERO DE CONTENEDOR" : "")}

  <div class="stats">
    <div class="stat"><div class="stl">Fecha</div><div class="stv">${fechaLarga(sesion.abiertaEn)}</div></div>
    <div class="stat"><div class="stl">Turno</div><div class="stv">${esc(sesion.turno || "—")}</div></div>
    <div class="stat"><div class="stl">Inicio</div><div class="stv">${hora(sesion.abiertaEn)}</div></div>
    <div class="stat"><div class="stl">Fin</div><div class="stv">${sesion.cerradaEn ? hora(sesion.cerradaEn) : "En curso"}${sesion.cerradaPor?.startsWith("Cierre automático") ? '<div style="font-size:9px;color:#6366F1">cierre automático</div>' : ""}</div></div>
    <div class="stat"><div class="stl">Duración</div><div class="stv">${horasFmt(liq.duracionMs)}</div></div>
  </div>
  <div class="stats">
    <div class="stat"><div class="stl">Personas</div><div class="stv">${liq.personas.length}${liq.noVinieron.length ? ` <span style="font-size:10px;color:#e53935">(+${liq.noVinieron.length} no vino)</span>` : ""}</div></div>
    <div class="stat"><div class="stl">Contenedor completo</div><div class="stv">${liq.completos}</div></div>
    <div class="stat"><div class="stl">Por horas</div><div class="stv">${liq.parciales}</div></div>
    <div class="stat"><div class="stl">Valor por persona</div><div class="stv">${fmtCOP(sesion.valorBase)}</div></div>
    <div class="stat"><div class="stl">Total contenedor</div><div class="stv">${fmtCOP(liq.total)}</div></div>
  </div>

  <div class="regla">Cada persona cobra el valor del contenedor (${fmtCOP(sesion.valorBase)}). Quien trabajó menos que el grupo (se fue antes o llegó tarde, con más de ${reglas.toleranciaMin} min de diferencia) cobra por horas: ${fmtCOP(sesion.valorBase)} ÷ ${reglas.horasMax} = ${fmtCOP(sesion.valorBase / reglas.horasMax)} por hora. El margen de un contenedor es de ${reglas.horasMin} a ${reglas.horasMax} h; <strong>las horas extra no se pagan aquí</strong>, se suman con los demás contenedores de la semana en la liquidación semanal (${fmtCOP(reglas.valorHoraExtra)} por hora sobre el máximo). ✏️ = marcación corregida a mano.</div>

  <div class="sec">Asistencia, horas y liquidación por persona</div>
  <table>
    <thead><tr><th>Persona</th><th class="c">Estado</th><th>Movimientos (↳ entrada · ↰ salida)</th><th class="c">Horas</th><th class="r">Pago</th><th class="r">Ajustes</th><th class="r">Total</th><th class="c">Obs.</th></tr></thead>
    <tbody>${filas || `<tr><td colspan="8" class="c" style="color:#999;padding:16px">Nadie marcó en este proceso.</td></tr>`}</tbody>
    ${filas ? `<tfoot><tr><td colspan="4">Total del contenedor</td><td class="r">${fmtCOP(sumaPagos)}</td><td class="r">${fmtCOP(sumaAjustes)}</td><td class="r">${fmtCOP(liq.total)}</td><td></td></tr></tfoot>` : ""}
  </table>
  ${admHtml}

  ${obsHtml ? `<div class="sec">⚠️ Observaciones para revisar</div><ul class="obs">${obsHtml}</ul>` : ""}
  ${corrHtml ? `<div class="sec">✏️ Correcciones hechas a mano</div><ul class="obs" style="background:#eff6ff;border-color:#3b82f6;color:#1e3a8a">${corrHtml}</ul>` : ""}
  ${ajHtml ? `<div class="sec">Ajustes de pago</div><table><thead><tr><th>Concepto</th><th>Para</th><th class="r">Monto</th></tr></thead><tbody>${ajHtml}</tbody></table>` : ""}
  ${fotos ? `<div class="sec">Foto de evidencia del grupo</div><div class="fotos">${fotos}</div>` : ""}
  ${pie()}
</body></html>`;
}

// ── Informe grupal de la semana ──────────────────────────────────────
// filas: resultado de liquidarSemana. sesiones con numContenedor.
// `dia` (opcional): informe de UN día — mismas reglas, sin horas extra (esas se liquidan con la semana).
// `eventosAdm`: marcaciones del personal administrativo (van aparte, solo asistencia).
export async function buildInformeSemana({ lunes, dia = null, filas, sesiones, eventos, ajustes, correcciones = [], reglas = REGLAS_BASE, semana = null, nombreDe, eventosAdm = [] }) {
  const logo = await cargarLogoBase64();
  const domingo = new Date(lunes); domingo.setDate(domingo.getDate() + 6);
  const P = dia ? "del día" : "de la semana";
  const pagables = filas.filter(f => f.procesos.length > 0);
  const total = pagables.reduce((s, f) => s + f.total, 0);
  const totalExtra = pagables.reduce((s, f) => s + f.valorExtra, 0);
  const conObs = filas.filter(f => f.obs.length);

  // Resumen por contenedor (lo que cuesta cada uno, sin horas extra).
  const porCont = sesiones.map(s => ({ s, liq: liquidarContenedor({ sesion: s, eventos, ajustes, reglas }) }));
  const totalConts = porCont.reduce((t, x) => t + x.liq.total, 0);
  const contHtml = porCont.map(({ s, liq }) => `<tr>
    <td><strong>${esc(s.numContenedor)}</strong>${esSinNumero(s.numContenedor) ? '<div class="nota">sin número</div>' : ""}</td>
    <td style="white-space:nowrap">${diaHora(s.abiertaEn)}</td>
    <td>${esc(s.turno || "")}</td>
    <td class="c">${horasFmt(liq.duracionMs)}${s.activa ? '<div class="nota">sigue abierto</div>' : ""}</td>
    <td class="c">${liq.personas.length}</td>
    <td class="c">${liq.completos}</td>
    <td class="c">${liq.parciales || "—"}</td>
    <td class="r">${fmtCOP(s.valorBase)}</td>
    <td class="r" style="font-weight:800">${fmtCOP(liq.total)}</td>
    <td class="c">${correcciones.filter(x => x.sesionId === s.id).length || "—"}</td>
  </tr>`).join("");

  const filasHtml = filas.map(f => `<tr>
    <td><strong>${esc(nombreDe(f.num))}</strong><div style="color:#888;font-size:10px">${esc(f.num)}</div></td>
    <td style="font-size:10px">${f.procesos.map(p => `${esc(p.numContenedor)} · ${horasFmt(p.ms + (p.enCursoMs || 0))}${p.enCursoMs ? " (en curso)" : ""} · ${fmtCOP(p.pago)}${p.parcial ? ' <b style="color:#b45309">POR HORAS</b>' : ""}`).join("<br>") || "—"}</td>
    <td class="c">${f.contenedores}${f.parciales ? `<div class="nota">+${f.parciales} por horas</div>` : ""}</td>
    <td class="c" style="white-space:nowrap"><strong>${horasFmt(f.ms + (f.enCursoMs || 0))}</strong>${f.enCursoMs ? '<div class="nota" style="color:#999">en curso</div>' : ""}${f.contenedores ? `<div style="color:#888;font-size:10px">margen ${f.horasMin}–${f.horasMax} h</div>` : ""}</td>
    <td class="r">${fmtCOP(f.base)}</td>
    <td class="r">${f.horasExtra ? `${f.horasExtra} h · ${fmtCOP(f.valorExtra)}` : "—"}</td>
    <td class="r">${f.totalAjustes ? fmtCOP(f.totalAjustes) : "—"}</td>
    <td class="r" style="font-weight:800">${fmtCOP(f.total)}</td>
    <td class="c">${f.obs.length ? `⚠️ ${f.obs.length}` : "✓"}</td>
  </tr>`).join("");

  const obsHtml = conObs.map(f => `<div class="obs" style="padding-left:10px;margin-bottom:6px"><strong>${esc(nombreDe(f.num))}</strong><ul style="margin:4px 0 0 16px">${f.obs.map(o => `<li>${esc(o)}</li>`).join("")}</ul></div>`).join("");
  const abiertos = sesiones.filter(s => s.activa);

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<title>Liquidación ${dia ? "del día" : "semanal"} ${diaCorto(dia || lunes)}</title><style>${ESTILOS}</style></head><body>
  ${encabezado(logo, dia ? `Informe grupal y liquidación del día — ${diaCorto(dia)} ${new Date(dia).getFullYear()}` : `Informe grupal y liquidación semanal — ${diaCorto(lunes)} a ${diaCorto(domingo)} ${domingo.getFullYear()}`,
    abiertos.length ? `⏱ ${abiertos.length} PROCESO(S) SIGUEN ABIERTOS — CIFRAS PRELIMINARES`
      : semana?.bloqueada ? `🔒 SEMANA CERRADA por ${esc(semana.bloqueadaPor || "—")} el ${new Date(semana.bloqueadaEn).toLocaleString("es-CO")}` : "SEMANA SIN CERRAR — CIFRAS PRELIMINARES")}

  <div class="stats">
    <div class="stat"><div class="stl">Contenedores</div><div class="stv">${sesiones.length}</div></div>
    <div class="stat"><div class="stl">Personas</div><div class="stv">${pagables.length}</div></div>
    <div class="stat"><div class="stl">Pago contenedores</div><div class="stv">${fmtCOP(totalConts)}</div></div>
    <div class="stat"><div class="stl">Horas extra</div><div class="stv">${fmtCOP(totalExtra)}</div></div>
    <div class="stat"><div class="stl">Total ${dia ? "día" : "semana"}</div><div class="stv">${fmtCOP(total)}</div></div>
  </div>
  <div class="regla">Cada contenedor se paga al valor del proceso y tiene un margen de ${reglas.horasMin} a ${reglas.horasMax} horas (2 contenedores ${reglas.horasMin * 2}–${reglas.horasMax * 2} h, 3 contenedores ${reglas.horasMin * 3}–${reglas.horasMax * 3} h…). Se suman las horas de la semana de cada persona; cada hora completa por encima del máximo se paga a ${fmtCOP(reglas.valorHoraExtra)}. Quien trabajó menos que el grupo en un contenedor (más de ${reglas.toleranciaMin} min de diferencia) cobra ese contenedor por horas (valor ÷ ${reglas.horasMax}) y ese contenedor no cuenta para horas extra. Una entrada sin salida se paga completa y queda en observaciones.</div>

  <div class="sec">1. Resumen por contenedor</div>
  <table>
    <thead><tr><th>Contenedor</th><th>Inicio</th><th>Turno</th><th class="c">Duración</th><th class="c">Personas</th><th class="c">Completo</th><th class="c">Por horas</th><th class="r">Valor/persona</th><th class="r">Total</th><th class="c">✏️ Correc.</th></tr></thead>
    <tbody>${contHtml || `<tr><td colspan="10" class="c" style="color:#999;padding:16px">No hubo procesos ${dia ? "este día" : "esta semana"}.</td></tr>`}</tbody>
    ${contHtml ? `<tfoot>
      <tr><td colspan="8">Total contenedores</td><td class="r">${fmtCOP(totalConts)}</td><td></td></tr>
      ${dia ? "" : `<tr><td colspan="8">+ Horas extra de la semana</td><td class="r">${fmtCOP(totalExtra)}</td><td></td></tr>`}
      <tr><td colspan="8">Total a pagar ${P}</td><td class="r">${fmtCOP(total)}</td><td></td></tr>
    </tfoot>` : ""}
  </table>

  <div class="sec">2. Liquidación por persona</div>
  <table>
    <thead><tr><th>Persona</th><th>Contenedores, horas y pago</th><th class="c">Cont.</th><th class="c">Horas ${dia ? "día" : "semana"}</th><th class="r">Contenedores</th><th class="r">Horas extra</th><th class="r">Ajustes</th><th class="r">Total</th><th class="c">Obs.</th></tr></thead>
    <tbody>${filasHtml || `<tr><td colspan="9" class="c" style="color:#999;padding:16px">Sin personas.</td></tr>`}</tbody>
  </table>
  <div class="total"><span>Total a pagar</span><span>${fmtCOP(total)}</span></div>
  ${seccionAdministrativos({ eventos: eventosAdm, administrativos: [...new Set(eventosAdm.map(e => e.empNum))], nombreDe })}

  ${obsHtml ? `<div class="sec">3. ⚠️ Observaciones para revisar</div>${obsHtml}` : ""}
  ${correcciones.length ? `<div class="sec">4. ✏️ Correcciones hechas a mano</div><ul class="obs" style="background:#eff6ff;border-color:#3b82f6;color:#1e3a8a">${correcciones.map(x => `<li><strong>${esc(sesiones.find(s => s.id === x.sesionId)?.numContenedor || "")}</strong> — ${esc(textoCorreccion(x, nombreDe))}</li>`).join("")}</ul>` : ""}
  ${semana?.historial?.length ? `<div class="sec">Historial de cierre de la semana</div><ul class="obs" style="background:#f8fafc;border-color:#94a3b8;color:#334155">${semana.historial.map(h => `<li>${h.accion === "cerrar" ? "🔒 Cerrada" : "🔓 Desbloqueada"} por ${esc(h.por || "—")} el ${new Date(h.en).toLocaleString("es-CO")}${h.total !== undefined && h.total !== null ? ` · total ${fmtCOP(h.total)}` : ""}${h.motivo ? ` · motivo: "${esc(h.motivo)}"` : ""}</li>`).join("")}</ul>` : ""}
  ${pie()}
</body></html>`;
}

// ── Comprobante de pago de UNA persona (semana) ──────────────────────
// fila: una fila de liquidarSemana. persona: { nombre, banco, cuenta }.
const detalleProcesos = (fila) => fila.procesos.map(p => ({
  cont: p.numContenedor,
  dia: new Date(p.abiertaEn).toLocaleDateString("es-CO", { weekday: "short", day: "2-digit", month: "short" }),
  horas: horasFmt(p.ms + (p.enCursoMs || 0)) + (p.enCursoMs ? " (en curso)" : ""), pago: p.pago, parcial: p.parcial, valorHora: p.valorHora,
}));

export function textoWhatsAppPago({ lunes, dia = null, fila, persona, reglas = REGLAS_BASE }) {
  const domingo = new Date(lunes); domingo.setDate(domingo.getDate() + 6);
  const lineas = [
    `Hola ${persona.nombre.split(" ")[0]} 👋`,
    dia ? `*Tierra Prometida — tu pago del día*` : `*Tierra Prometida — tu pago de la semana*`,
    dia ? diaCorto(dia) : `${diaCorto(lunes)} al ${diaCorto(domingo)}`,
    ``,
    `📦 *Contenedores*`,
    ...detalleProcesos(fila).map(d => `• ${d.cont} (${d.dia}): ${d.horas} — ${fmtCOP(d.pago)}${d.parcial ? ` (por horas a ${fmtCOP(d.valorHora)}/h)` : ""}`),
    ``,
    `⏱ Horas ${dia ? "del día" : "de la semana"}: ${horasFmt(fila.ms)}${fila.contenedores ? ` (margen ${fila.horasMin}–${fila.horasMax} h)` : ""}`,
  ];
  if (dia) lineas.push(`(Las horas extra, si las hay, se pagan al cerrar la semana.)`);
  if (fila.horasExtra) lineas.push(`➕ Horas extra: ${fila.horasExtra} h × ${fmtCOP(reglas.valorHoraExtra)} = ${fmtCOP(fila.valorExtra)}`);
  fila.ajustes.forEach(a => lineas.push(`💵 ${a.concepto}: ${fmtCOP(a.monto)}`));
  lineas.push(``, `✅ *Total: ${fmtCOP(fila.total)}*`);
  if (persona.banco) lineas.push(`Se paga por ${persona.banco}${persona.cuenta ? ` ${persona.cuenta}` : ""}.`);
  lineas.push(``, `Si ves algo que no cuadra, avísanos antes del pago.`);
  return lineas.join("\n");
}

export async function buildComprobantePersona({ lunes, dia = null, fila, persona, reglas = REGLAS_BASE }) {
  const logo = await cargarLogoBase64();
  const domingo = new Date(lunes); domingo.setDate(domingo.getDate() + 6);
  const filas = detalleProcesos(fila).map(d => `<tr>
    <td><strong>${esc(d.cont)}</strong></td><td>${esc(d.dia)}</td><td class="c">${d.horas}</td>
    <td>${d.parcial ? `Por horas (${fmtCOP(d.valorHora)}/h)` : "Contenedor completo"}</td>
    <td class="r">${fmtCOP(d.pago)}</td></tr>`).join("");
  const ajustes = fila.ajustes.map(a => `<tr><td colspan="4">${esc(a.concepto)}</td><td class="r">${fmtCOP(a.monto)}</td></tr>`).join("");
  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<title>Comprobante ${esc(persona.nombre)}</title><style>${ESTILOS}
  body{max-width:720px;margin:0 auto}</style></head><body>
  ${encabezado(logo, dia ? `Comprobante de pago — día ${diaCorto(dia)} ${new Date(dia).getFullYear()}` : `Comprobante de pago — semana del ${diaCorto(lunes)} al ${diaCorto(domingo)} ${domingo.getFullYear()}`)}
  <div class="stats">
    <div class="stat"><div class="stl">Trabajador</div><div class="stv">${esc(persona.nombre)}</div><div style="font-size:10px;color:#666">${esc(fila.num)}</div></div>
    <div class="stat"><div class="stl">Pago por</div><div class="stv">${esc(persona.banco || "—")}</div><div style="font-size:10px;color:#666">${esc(persona.cuenta || "")}</div></div>
    <div class="stat"><div class="stl">Total</div><div class="stv">${fmtCOP(fila.total)}</div></div>
  </div>
  <div class="sec">Contenedores trabajados</div>
  <table>
    <thead><tr><th>Contenedor</th><th>Día</th><th class="c">Horas</th><th>Forma de pago</th><th class="r">Valor</th></tr></thead>
    <tbody>${filas}</tbody>
    <tfoot>
      <tr><td colspan="4">Horas ${dia ? "del día" : "de la semana"}: ${horasFmt(fila.ms)}${fila.contenedores ? ` · margen ${fila.horasMin}–${fila.horasMax} h para ${fila.contenedores} contenedor(es) completo(s)` : ""}</td><td class="r">${fmtCOP(fila.base)}</td></tr>
      ${fila.horasExtra ? `<tr><td colspan="4">Horas extra: ${fila.horasExtra} h × ${fmtCOP(reglas.valorHoraExtra)}</td><td class="r">${fmtCOP(fila.valorExtra)}</td></tr>` : ""}
      ${ajustes}
      <tr><td colspan="4">TOTAL A PAGAR</td><td class="r">${fmtCOP(fila.total)}</td></tr>
    </tfoot>
  </table>
  ${fila.obs.length ? `<div class="sec">Observaciones</div><ul class="obs">${fila.obs.map(o => `<li>${esc(o)}</li>`).join("")}</ul>` : ""}
  <div style="display:flex;gap:40px;margin-top:50px">
    <div style="flex:1;border-top:1px solid #999;padding-top:4px;text-align:center;font-size:10px;color:#666">Firma del trabajador</div>
    <div style="flex:1;border-top:1px solid #999;padding-top:4px;text-align:center;font-size:10px;color:#666">Tierra Prometida Trading</div>
  </div>
  ${pie()}
</body></html>`;
}