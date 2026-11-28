// Análisis de Caja Menor: saldo día a día, resumen mensual y episodios en
// negativo, a partir de TODOS los abonos y facturas (resumen sin fotos).
//
// Facturas y abonos solo guardan FECHA (no hora), así que el saldo se mide al
// cierre de cada día: dentro de un mismo día se asume que el abono entró
// primero. Un día sin movimientos conserva el saldo del día anterior, por eso
// la serie llena todos los días calendario (los días en negativo se cuentan
// en días calendario, no solo en días con movimientos).

import { fechaLocalISO } from "./dates.js";

const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
export const nombreMes = (ym) => { const [y, m] = ym.split("-").map(Number); return `${MESES[m - 1]} ${y}`; };

const sumarDia = (iso, n = 1) => {
  const [y, m, d] = iso.split("-").map(Number);
  return fechaLocalISO(new Date(y, m - 1, d + n));
};

export function construirSerie(abonos, facturas, hastaISO = fechaLocalISO()) {
  const porDia = new Map();
  const dia = (f) => {
    if (!porDia.has(f)) porDia.set(f, { abonos: 0, gastos: 0, listaAbonos: [], listaGastos: [] });
    return porDia.get(f);
  };
  let sinFecha = 0;
  abonos.forEach(a => { if (!a.fecha) { sinFecha++; return; } const d = dia(a.fecha); d.abonos += Number(a.monto) || 0; d.listaAbonos.push(a); });
  facturas.forEach(f => { if (!f.fecha) { sinFecha++; return; } const d = dia(f.fecha); d.gastos += Number(f.monto) || 0; d.listaGastos.push(f); });

  const fechas = [...porDia.keys()].sort();
  if (!fechas.length) return { serie: [], sinFecha };
  const fin = fechas[fechas.length - 1] > hastaISO ? fechas[fechas.length - 1] : hastaISO;

  const serie = [];
  let saldo = 0;
  for (let f = fechas[0]; f <= fin; f = sumarDia(f)) {
    const d = porDia.get(f);
    const saldoInicio = saldo;
    if (d) saldo += d.abonos - d.gastos;
    serie.push({
      fecha: f, saldoInicio, saldo,
      abonos: d?.abonos || 0, gastos: d?.gastos || 0,
      listaAbonos: d?.listaAbonos || [], listaGastos: d?.listaGastos || [],
    });
  }
  return { serie, sinFecha };
}

// Saldo al cierre de un día cualquiera (antes del primer movimiento = 0).
export function saldoAl(serie, iso) {
  let s = 0;
  for (const d of serie) { if (d.fecha > iso) break; s = d.saldo; }
  return s;
}

export function resumenMensual(serie) {
  const meses = new Map();
  serie.forEach(d => {
    const k = d.fecha.slice(0, 7);
    if (!meses.has(k)) meses.set(k, { mes: k, saldoInicial: d.saldoInicio, abonos: 0, gastos: 0, saldoFinal: 0, diasNegativo: 0, minimo: Infinity, fechaMinimo: "", primerNegativo: "" });
    const m = meses.get(k);
    m.abonos += d.abonos;
    m.gastos += d.gastos;
    m.saldoFinal = d.saldo;
    if (d.saldo < 0) { m.diasNegativo++; if (!m.primerNegativo) m.primerNegativo = d.fecha; }
    if (d.saldo < m.minimo) { m.minimo = d.saldo; m.fechaMinimo = d.fecha; }
  });
  return [...meses.values()];
}

// Rachas de días seguidos con saldo de cierre negativo.
export function episodiosNegativos(serie) {
  const eps = [];
  let actual = null;
  serie.forEach((d, i) => {
    if (d.saldo < 0) {
      if (!actual) actual = { desde: d.fecha, hasta: d.fecha, dias: 0, peor: 0, fechaPeor: d.fecha, gastosQueLoCausaron: d.listaGastos, recuperado: null };
      actual.hasta = d.fecha;
      actual.dias++;
      if (d.saldo < actual.peor) { actual.peor = d.saldo; actual.fechaPeor = d.fecha; }
    } else if (actual) {
      actual.recuperado = { fecha: d.fecha, abonos: d.abonos, saldo: d.saldo };
      eps.push(actual);
      actual = null;
    }
    if (i === serie.length - 1 && actual) eps.push(actual); // sigue en negativo
  });
  return eps;
}
