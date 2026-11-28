import { useState, useMemo, useRef, useEffect, useId } from "react";
import { btnSecundario, btnPrimario } from "./buttonStyles.js";
import { construirSerie, resumenMensual, episodiosNegativos, nombreMes } from "../utils/analisisCajaMenor.js";
import { CATEGORIAS_CM, categoriaPorId, sugerirCategoria } from "../utils/categoriasCajaMenor.js";

// ── Pestaña "Análisis" de Caja Menor ──────────────────────────────────────
// Saldo día a día (cuándo estuvo en negativo), resumen por mes, rachas en
// negativo, gasto por categoría y clasificación de gastos sin categoría.

const C_POS  = "#845EF7"; // saldo ≥ 0 (morado de marca)
const C_NEG  = "#FF6B6B"; // saldo < 0 (estado crítico)
const C_BAR  = "#845EF7";
const C_SIN  = "rgba(255,255,255,0.28)";

const fmtCOP = (v) => `${v < 0 ? "−" : ""}$${Math.abs(Math.round(Number(v) || 0)).toLocaleString("es-CO")}`;
const fmtCorto = (v) => {
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  if (a >= 1e6) return `${s}$${(a / 1e6).toLocaleString("es-CO", { maximumFractionDigits: 1 })}M`;
  if (a >= 1e3) return `${s}$${Math.round(a / 1e3)}k`;
  return `${s}$${Math.round(a)}`;
};
const fmtFecha = (iso) => iso ? new Date(iso + "T12:00:00").toLocaleDateString("es-CO", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const fmtDiaCorto = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("es-CO", { day: "numeric", month: "short" });

function useAncho(ref) {
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

// ── Gráfica de saldo de cierre diario (escalonada: el saldo se mantiene todo el día) ──
function GraficaSaldo({ dias, m, diaSel, onDia }) {
  const cont = useRef(null);
  const W = useAncho(cont);
  const H = m ? 200 : 240;
  const pad = { l: m ? 46 : 58, r: 12, t: 12, b: 26 };
  const [hover, setHover] = useState(null);

  const vals = dias.map(d => d.saldo);
  let yMin = Math.min(0, ...vals), yMax = Math.max(0, ...vals);
  if (yMin === yMax) yMax = yMin + 1;
  const rango = yMax - yMin;
  yMin -= rango * 0.06; yMax += rango * 0.06;
  const n = dias.length;
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  const x = (i) => pad.l + (i / n) * iw;          // cada día ocupa [i, i+1)
  const y = (v) => pad.t + (1 - (v - yMin) / (yMax - yMin)) * ih;
  const y0 = y(0);

  let lin = "";
  dias.forEach((d, i) => { lin += `${i === 0 ? "M" : "L"}${x(i)},${y(d.saldo)} L${x(i + 1)},${y(d.saldo)} `; });
  const area = `${lin} L${x(n)},${y0} L${x(0)},${y0} Z`;

  const ticks = [];
  const paso = (() => { const crudo = (yMax - yMin) / 4; const p = Math.pow(10, Math.floor(Math.log10(crudo))); return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= crudo) || crudo; })();
  for (let v = Math.ceil(yMin / paso) * paso; v <= yMax; v += paso) ticks.push(v);

  const cadaX = Math.max(1, Math.ceil(n / (m ? 4 : 8)));
  const idClip = `cm${useId().replace(/:/g, "")}`;

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - r.left) * (W / r.width);
    const i = Math.floor(((px - pad.l) / iw) * n);
    setHover(i >= 0 && i < n ? i : null);
  };
  const h = hover != null ? dias[hover] : null;

  return (
    <div ref={cont} style={{ position: "relative", width: "100%" }}>
      <svg width={W} height={H} style={{ display: "block", touchAction: "pan-y" }}
        onPointerMove={onMove} onPointerLeave={() => setHover(null)}
        onClick={() => hover != null && onDia(dias[hover].fecha)}>
        <defs>
          <clipPath id={`${idClip}-pos`}><rect x={0} y={0} width={W} height={Math.max(0, y0)} /></clipPath>
          <clipPath id={`${idClip}-neg`}><rect x={0} y={y0} width={W} height={Math.max(0, H - y0)} /></clipPath>
        </defs>
        {ticks.map(v => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,0.06)" />
            <text x={pad.l - 6} y={y(v) + 3} textAnchor="end" fontSize={m ? 9 : 10} fill="rgba(255,255,255,0.4)">{fmtCorto(v)}</text>
          </g>
        ))}
        <path d={area} fill={C_POS} opacity={0.14} clipPath={`url(#${idClip}-pos)`} />
        <path d={area} fill={C_NEG} opacity={0.2} clipPath={`url(#${idClip}-neg)`} />
        <path d={lin} fill="none" stroke={C_POS} strokeWidth={2} strokeLinejoin="round" clipPath={`url(#${idClip}-pos)`} />
        <path d={lin} fill="none" stroke={C_NEG} strokeWidth={2} strokeLinejoin="round" clipPath={`url(#${idClip}-neg)`} />
        <line x1={pad.l} x2={W - pad.r} y1={y0} y2={y0} stroke="rgba(255,255,255,0.45)" strokeDasharray="4 3" />
        <text x={W - pad.r} y={y0 - 4} textAnchor="end" fontSize={9.5} fill="rgba(255,255,255,0.55)">$0</text>
        {dias.map((d, i) => i % cadaX === 0 && (
          <text key={d.fecha} x={x(i)} y={H - 8} fontSize={m ? 9 : 10} fill="rgba(255,255,255,0.4)">{fmtDiaCorto(d.fecha)}</text>
        ))}
        {dias.map((d, i) => d.abonos > 0 && (
          <circle key={`a${d.fecha}`} cx={x(i) + 1} cy={y(d.saldo)} r={4} fill="#00C9A7" stroke="#14141c" strokeWidth={2} />
        ))}
        {diaSel && dias.findIndex(d => d.fecha === diaSel) >= 0 && (() => {
          const i = dias.findIndex(d => d.fecha === diaSel);
          return <rect x={x(i)} y={pad.t} width={Math.max(2, iw / n)} height={ih} fill="rgba(255,255,255,0.10)" />;
        })()}
        {h && (
          <>
            <line x1={x(hover) + iw / n / 2} x2={x(hover) + iw / n / 2} y1={pad.t} y2={pad.t + ih} stroke="rgba(255,255,255,0.35)" />
            <circle cx={x(hover) + iw / n / 2} cy={y(h.saldo)} r={4.5} fill={h.saldo < 0 ? C_NEG : C_POS} stroke="#14141c" strokeWidth={2} />
          </>
        )}
      </svg>
      {h && (
        <div style={{
          position: "absolute", pointerEvents: "none", top: 4,
          left: Math.min(Math.max(0, x(hover) + 12), W - 190), width: 180,
          background: "rgba(20,20,28,0.96)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 8, padding: "8px 10px", fontSize: 11, color: "rgba(255,255,255,0.75)", boxShadow: "0 6px 18px rgba(0,0,0,0.4)",
        }}>
          <div style={{ color: "white", fontWeight: 700, marginBottom: 4 }}>{fmtFecha(h.fecha)}</div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Saldo al cierre</span><b style={{ color: h.saldo < 0 ? C_NEG : "white" }}>{fmtCOP(h.saldo)}</b></div>
          {h.abonos > 0 && <div style={{ display: "flex", justifyContent: "space-between" }}><span>Abonos</span><b style={{ color: "white" }}>+{fmtCOP(h.abonos)}</b></div>}
          {h.gastos > 0 && <div style={{ display: "flex", justifyContent: "space-between" }}><span>Gastos ({h.listaGastos.length})</span><b style={{ color: "white" }}>−{fmtCOP(h.gastos)}</b></div>}
          {!h.abonos && !h.gastos && <div style={{ color: "rgba(255,255,255,0.4)" }}>Sin movimientos</div>}
          <div style={{ color: "rgba(255,255,255,0.35)", marginTop: 3, fontSize: 10 }}>Toca para ver el detalle</div>
        </div>
      )}
    </div>
  );
}

export default function CajaMenorAnalisis({ m, abonos, resumenFacturas, asignarCategorias, cardS, inp }) {
  const { serie, sinFecha } = useMemo(() => construirSerie(abonos, resumenFacturas), [abonos, resumenFacturas]);
  const meses = useMemo(() => resumenMensual(serie), [serie]);
  const episodios = useMemo(() => episodiosNegativos(serie), [serie]);

  const [periodo, setPeriodo] = useState("todo"); // "todo" | "YYYY-MM"
  const [diaSel, setDiaSel]   = useState(null);
  const diasPeriodo = useMemo(() => periodo === "todo" ? serie : serie.filter(d => d.fecha.startsWith(periodo)), [serie, periodo]);

  const kpi = useMemo(() => {
    if (!diasPeriodo.length) return null;
    let min = diasPeriodo[0];
    diasPeriodo.forEach(d => { if (d.saldo < min.saldo) min = d; });
    return {
      inicial: diasPeriodo[0].saldoInicio,
      abonos: diasPeriodo.reduce((s, d) => s + d.abonos, 0),
      gastos: diasPeriodo.reduce((s, d) => s + d.gastos, 0),
      final: diasPeriodo[diasPeriodo.length - 1].saldo,
      diasNeg: diasPeriodo.filter(d => d.saldo < 0).length,
      dias: diasPeriodo.length,
      min,
    };
  }, [diasPeriodo]);

  const episodiosPeriodo = periodo === "todo" ? episodios
    : episodios.filter(e => e.desde.slice(0, 7) <= periodo && e.hasta.slice(0, 7) >= periodo);

  // ── Gasto por categoría del periodo ──
  const facturasPeriodo = useMemo(() => periodo === "todo" ? resumenFacturas : resumenFacturas.filter(f => (f.fecha || "").startsWith(periodo)), [resumenFacturas, periodo]);
  const porCategoria = useMemo(() => {
    const mapa = new Map();
    facturasPeriodo.forEach(f => {
      const k = f.categoria || "";
      if (!mapa.has(k)) mapa.set(k, { id: k, total: 0, n: 0 });
      const c = mapa.get(k); c.total += Number(f.monto) || 0; c.n++;
    });
    return [...mapa.values()].sort((a, b) => (a.id === "") - (b.id === "") || b.total - a.total);
  }, [facturasPeriodo]);
  const totalPeriodo = porCategoria.reduce((s, c) => s + c.total, 0);
  const maxCat = Math.max(1, ...porCategoria.map(c => c.total));

  // ── Clasificar gastos sin categoría ──
  const sinCategoria = useMemo(() => resumenFacturas.filter(f => !f.categoria).sort((a, b) => (b.fecha || "").localeCompare(a.fecha || "")), [resumenFacturas]);
  const [abrirClasificar, setAbrirClasificar] = useState(false);
  const [eleccion, setEleccion] = useState({}); // id -> categoría elegida (si cambió la sugerida)
  const [guardandoCat, setGuardandoCat] = useState(false);
  const [msgCat, setMsgCat] = useState("");
  const catDe = (f) => eleccion[f.id] ?? sugerirCategoria(f.concepto);
  const guardarClasificacion = async (lista) => {
    const cambios = lista.map(f => ({ id: f.id, categoria: catDe(f) })).filter(x => x.categoria);
    if (!cambios.length) return;
    setGuardandoCat(true); setMsgCat("");
    const r = await asignarCategorias(cambios);
    setGuardandoCat(false);
    if (r.ok) { setMsgCat(`✓ ${cambios.length} gasto(s) clasificados`); setEleccion({}); setTimeout(() => setMsgCat(""), 2500); }
    else setMsgCat(`No se pudo guardar: ${r.error}. ¿Ya corriste supabase-caja-menor-categoria-migration.sql?`);
  };

  const detalleDia = diaSel ? serie.find(d => d.fecha === diaSel) : null;

  if (!serie.length) return <div style={{ ...cardS, fontSize: 12, color: "rgba(255,255,255,0.45)" }}>Todavía no hay abonos ni facturas para analizar.</div>;

  const tile = (v, k, color, sub) => (
    <div style={{ ...cardS, padding: 12, textAlign: "center" }}>
      <div style={{ fontSize: m ? 15 : 17, fontWeight: 800, color: color || "white" }}>{v}</div>
      <div style={{ fontSize: 9.5, color: "rgba(255,255,255,0.45)", marginTop: 2 }}>{k}</div>
      {sub && <div style={{ fontSize: 9.5, color: "rgba(255,255,255,0.35)", marginTop: 1 }}>{sub}</div>}
    </div>
  );
  const th = { padding: "6px", textAlign: "left", color: "rgba(255,255,255,0.45)", fontWeight: 700, fontSize: 10, whiteSpace: "nowrap" };
  const td = { padding: "6px", borderTop: "1px solid rgba(255,255,255,0.06)", whiteSpace: "nowrap" };
  const tdR = { ...td, textAlign: "right" };
  const chip = (activo) => ({
    background: activo ? "rgba(132,94,247,0.18)" : "rgba(255,255,255,0.04)", border: `1px solid ${activo ? "#845EF7" : "rgba(255,255,255,0.1)"}`,
    color: activo ? "white" : "rgba(255,255,255,0.55)", borderRadius: 16, padding: "5px 12px", fontSize: 11.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap",
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* ── Periodo ── */}
      <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
        <button onClick={() => { setPeriodo("todo"); setDiaSel(null); }} style={chip(periodo === "todo")}>Todo</button>
        {[...meses].reverse().map(mm => (
          <button key={mm.mes} onClick={() => { setPeriodo(mm.mes); setDiaSel(null); }} style={chip(periodo === mm.mes)}>
            {nombreMes(mm.mes)}{mm.diasNegativo > 0 ? <span style={{ color: C_NEG }}> ●</span> : null}
          </button>
        ))}
      </div>

      {/* ── KPIs ── */}
      {kpi && (
        <div style={{ display: "grid", gridTemplateColumns: m ? "repeat(2,minmax(0,1fr))" : "repeat(6,minmax(0,1fr))", gap: 8 }}>
          {tile(fmtCOP(kpi.inicial), "Saldo al iniciar", kpi.inicial < 0 ? C_NEG : null)}
          {tile(`+${fmtCOP(kpi.abonos)}`, "Abonos", "#00C9A7")}
          {tile(`−${fmtCOP(kpi.gastos)}`, "Gastos")}
          {tile(fmtCOP(kpi.final), periodo === "todo" ? "Saldo hoy" : "Saldo al cerrar", kpi.final < 0 ? C_NEG : C_POS)}
          {tile(`${kpi.diasNeg} de ${kpi.dias}`, "Días en negativo", kpi.diasNeg ? C_NEG : null)}
          {tile(fmtCOP(kpi.min.saldo), "Saldo más bajo", kpi.min.saldo < 0 ? C_NEG : null, fmtFecha(kpi.min.fecha))}
        </div>
      )}

      {/* ── Gráfica ── */}
      <div style={cardS}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "white" }}>📉 Saldo de la caja al cierre de cada día</div>
          <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.45)", display: "flex", gap: 12, flexWrap: "wrap" }}>
            <span><span style={{ display: "inline-block", width: 14, height: 2, background: C_POS, verticalAlign: "middle", marginRight: 4 }} />Saldo positivo</span>
            <span><span style={{ display: "inline-block", width: 14, height: 2, background: C_NEG, verticalAlign: "middle", marginRight: 4 }} />En negativo</span>
            <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 4, background: "#00C9A7", verticalAlign: "middle", marginRight: 4 }} />Día con abono</span>
          </div>
        </div>
        <GraficaSaldo dias={diasPeriodo} m={m} diaSel={diaSel} onDia={(f) => setDiaSel(f === diaSel ? null : f)} />
        <div style={{ fontSize: 10, color: "rgba(255,255,255,0.35)", marginTop: 6 }}>
          Las facturas y abonos solo guardan la fecha (sin hora): el saldo se mide al cierre del día, asumiendo que el abono de un día entró antes que sus gastos.
          {sinFecha > 0 && ` ${sinFecha} registro(s) sin fecha no se incluyen.`}
        </div>

        {detalleDia && (
          <div style={{ marginTop: 12, borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, flexWrap: "wrap", gap: 6 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "white" }}>
                {fmtFecha(detalleDia.fecha)} · {fmtCOP(detalleDia.saldoInicio)} → <span style={{ color: detalleDia.saldo < 0 ? C_NEG : "white" }}>{fmtCOP(detalleDia.saldo)}</span>
              </div>
              <button onClick={() => setDiaSel(null)} style={{ ...btnSecundario, padding: "4px 10px" }}>✕</button>
            </div>
            {!detalleDia.listaAbonos.length && !detalleDia.listaGastos.length && <div style={{ fontSize: 11.5, color: "rgba(255,255,255,0.45)" }}>Sin movimientos ese día — conserva el saldo del día anterior.</div>}
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5, color: "rgba(255,255,255,0.8)" }}>
                <tbody>
                  {detalleDia.listaAbonos.map(a => (
                    <tr key={`a${a.id}`}><td style={td}>💵 Abono</td><td style={{ ...td, whiteSpace: "normal" }}>{a.concepto || "—"}</td><td style={td}></td><td style={{ ...tdR, color: "#00C9A7", fontWeight: 700 }}>+{fmtCOP(a.monto)}</td></tr>
                  ))}
                  {detalleDia.listaGastos.map(f => (
                    <tr key={`f${f.id}`}><td style={td}>{categoriaPorId(f.categoria).icon} Gasto</td><td style={{ ...td, whiteSpace: "normal" }}>{f.concepto || "—"}</td><td style={td}>{f.nombre || "—"}</td><td style={{ ...tdR, fontWeight: 700 }}>−{fmtCOP(f.monto)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* ── Rachas en negativo ── */}
      <div style={cardS}>
        <div style={{ fontSize: 13, fontWeight: 700, color: "white", marginBottom: 4 }}>🔴 Momentos en que la caja estuvo en negativo</div>
        <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.4)", marginBottom: 8 }}>Cada fila es una racha de días seguidos con saldo de cierre negativo, y el abono que la sacó de ahí.</div>
        {episodiosPeriodo.length === 0 ? (
          <div style={{ fontSize: 12, color: "#00C9A7" }}>✓ La caja no estuvo en negativo {periodo === "todo" ? "en ningún momento" : "en este mes"}.</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, color: "rgba(255,255,255,0.8)" }}>
              <thead><tr><th style={th}>Desde</th><th style={th}>Hasta</th><th style={{ ...th, textAlign: "right" }}>Días</th><th style={{ ...th, textAlign: "right" }}>Peor saldo</th><th style={th}>Fecha del peor</th><th style={th}>Se recuperó</th></tr></thead>
              <tbody>
                {[...episodiosPeriodo].reverse().map(e => (
                  <tr key={e.desde} style={{ cursor: "pointer" }} onClick={() => { setPeriodo(e.fechaPeor.slice(0, 7)); setDiaSel(e.fechaPeor); }}>
                    <td style={td}>{fmtFecha(e.desde)}</td>
                    <td style={td}>{e.recuperado ? fmtFecha(e.hasta) : <b style={{ color: C_NEG }}>Sigue en negativo</b>}</td>
                    <td style={{ ...tdR, fontWeight: 700 }}>{e.dias}</td>
                    <td style={{ ...tdR, fontWeight: 800, color: C_NEG }}>{fmtCOP(e.peor)}</td>
                    <td style={td}>{fmtFecha(e.fechaPeor)}</td>
                    <td style={td}>{e.recuperado ? <>{fmtFecha(e.recuperado.fecha)}{e.recuperado.abonos > 0 && <span style={{ color: "#00C9A7" }}> · abono {fmtCOP(e.recuperado.abonos)}</span>}</> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Resumen por mes ── */}
      <div style={cardS}>
        <div style={{ fontSize: 13, fontWeight: 700, color: "white", marginBottom: 8 }}>📅 Resumen por mes</div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, color: "rgba(255,255,255,0.8)" }}>
            <thead><tr>
              <th style={th}>Mes</th><th style={{ ...th, textAlign: "right" }}>Saldo inicial</th><th style={{ ...th, textAlign: "right" }}>Abonos</th>
              <th style={{ ...th, textAlign: "right" }}>Gastos</th><th style={{ ...th, textAlign: "right" }}>Saldo final</th><th style={{ ...th, textAlign: "right" }}>Días en negativo</th>
              <th style={{ ...th, textAlign: "right" }}>Saldo más bajo</th><th style={th}>Primer día negativo</th>
            </tr></thead>
            <tbody>
              {[...meses].reverse().map(mm => (
                <tr key={mm.mes} style={{ cursor: "pointer", background: periodo === mm.mes ? "rgba(132,94,247,0.08)" : undefined }} onClick={() => { setPeriodo(mm.mes); setDiaSel(null); }}>
                  <td style={{ ...td, fontWeight: 700, color: "white" }}>{nombreMes(mm.mes)}</td>
                  <td style={{ ...tdR, color: mm.saldoInicial < 0 ? C_NEG : undefined }}>{fmtCOP(mm.saldoInicial)}</td>
                  <td style={{ ...tdR, color: "#00C9A7" }}>{fmtCOP(mm.abonos)}</td>
                  <td style={tdR}>{fmtCOP(mm.gastos)}</td>
                  <td style={{ ...tdR, fontWeight: 700, color: mm.saldoFinal < 0 ? C_NEG : "white" }}>{fmtCOP(mm.saldoFinal)}</td>
                  <td style={{ ...tdR, fontWeight: 700, color: mm.diasNegativo ? C_NEG : undefined }}>{mm.diasNegativo}</td>
                  <td style={{ ...tdR, color: mm.minimo < 0 ? C_NEG : undefined }}>{fmtCOP(mm.minimo)} <span style={{ color: "rgba(255,255,255,0.35)", fontSize: 10.5 }}>{fmtDiaCorto(mm.fechaMinimo)}</span></td>
                  <td style={td}>{mm.primerNegativo ? fmtFecha(mm.primerNegativo) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Gasto por categoría ── */}
      <div style={cardS}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "white" }}>🏷 Gasto por categoría {periodo === "todo" ? "" : `— ${nombreMes(periodo)}`}</div>
          <div style={{ fontSize: 11, color: "rgba(255,255,255,0.45)" }}>Total {fmtCOP(totalPeriodo)}</div>
        </div>
        {porCategoria.length === 0 ? <div style={{ fontSize: 12, color: "rgba(255,255,255,0.45)" }}>Sin gastos en este periodo.</div> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {porCategoria.map(c => {
              const cat = categoriaPorId(c.id);
              const pct = totalPeriodo ? (c.total / totalPeriodo) * 100 : 0;
              return (
                <div key={c.id || "sin"} title={`${cat.label}: ${fmtCOP(c.total)} · ${c.n} gasto(s) · ${pct.toFixed(1)}%`}
                  style={{ display: "grid", gridTemplateColumns: m ? "minmax(0,1fr)" : "200px minmax(0,1fr) 150px", gap: m ? 3 : 10, alignItems: "center" }}>
                  <div style={{ fontSize: 11.5, color: c.id ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.5)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {cat.icon} {cat.label} <span style={{ color: "rgba(255,255,255,0.35)" }}>({c.n})</span>
                    {m && <span style={{ float: "right", fontWeight: 700, color: "white" }}>{fmtCOP(c.total)} · {pct.toFixed(0)}%</span>}
                  </div>
                  <div style={{ height: 12, background: "rgba(255,255,255,0.04)", borderRadius: 4 }}>
                    <div style={{ width: `${(c.total / maxCat) * 100}%`, minWidth: 3, height: "100%", background: c.id ? C_BAR : C_SIN, borderRadius: 4 }} />
                  </div>
                  {!m && <div style={{ fontSize: 11.5, textAlign: "right", color: "rgba(255,255,255,0.85)" }}><b>{fmtCOP(c.total)}</b> <span style={{ color: "rgba(255,255,255,0.4)" }}>{pct.toFixed(1)}%</span></div>}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Clasificar gastos ── */}
      <div style={{ ...cardS, borderColor: sinCategoria.length ? "rgba(132,94,247,0.35)" : undefined }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: "white" }}>🗂 Clasificar gastos</div>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.45)", marginTop: 2 }}>
              {sinCategoria.length ? `${sinCategoria.length} gasto(s) sin categoría. Se sugiere una según el concepto — revísala y guarda.` : "✓ Todos los gastos tienen categoría."}
            </div>
          </div>
          {sinCategoria.length > 0 && (
            <button onClick={() => setAbrirClasificar(v => !v)} style={btnSecundario}>{abrirClasificar ? "Ocultar" : "Revisar y clasificar"}</button>
          )}
        </div>
        {msgCat && <div style={{ fontSize: 11.5, marginTop: 8, color: msgCat.startsWith("✓") ? "#00C9A7" : C_NEG }}>{msgCat}</div>}
        {abrirClasificar && sinCategoria.length > 0 && (
          <>
            <div style={{ overflowX: "auto", marginTop: 10, maxHeight: 420, overflowY: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5, color: "rgba(255,255,255,0.8)" }}>
                <thead><tr><th style={th}>Fecha</th><th style={th}>Concepto</th><th style={{ ...th, textAlign: "right" }}>Valor</th><th style={th}>Categoría</th></tr></thead>
                <tbody>
                  {sinCategoria.map(f => (
                    <tr key={f.id}>
                      <td style={td}>{fmtDiaCorto(f.fecha || "")}</td>
                      <td style={{ ...td, whiteSpace: "normal", minWidth: 180 }}>{f.concepto || "—"}</td>
                      <td style={tdR}>{fmtCOP(f.monto)}</td>
                      <td style={td}>
                        <select value={catDe(f)} onChange={e => setEleccion(s => ({ ...s, [f.id]: e.target.value }))} style={{ ...inp, minHeight: 30, padding: "4px 8px", fontSize: 12, width: m ? 170 : 220, background: eleccion[f.id] != null ? "rgba(132,94,247,0.15)" : inp.background }}>
                          {CATEGORIAS_CM.map(c => <option key={c.id} value={c.id} style={{ background: "#1e1e2a" }}>{c.icon} {c.label}</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
              <button onClick={() => guardarClasificacion(sinCategoria)} disabled={guardandoCat} style={btnPrimario(false, guardandoCat)}>
                {guardandoCat ? "Guardando…" : `Guardar categorías (${sinCategoria.length})`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
