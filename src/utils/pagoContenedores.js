// Reglas de pago del personal de proceso (definidas por gerencia).
//
// Cada contenedor tiene un margen de horas para realizarse: entre 8 y 10 h
// (2 contenedores: 16–20 h, 3: 24–30 h … N: 8N–10N h). Por cada contenedor se
// paga el valor del proceso (por defecto 120.000).
//
// Trabajo parcial: si la persona trabajó menos que el grupo (se fue antes o
// llegó tarde), ese contenedor se le paga por horas: valor ÷ 10 por hora
// (120.000 ÷ 10 = 12.000/h). Ej.: 5 h de un contenedor → 60.000.
//
// La liquidación es SEMANAL: se suman los contenedores COMPLETOS y sus horas,
// y cada hora completa por encima del máximo (10 h × contenedores) se paga a
// 10.000. Los contenedores parciales ya se pagaron por hora y no entran aquí.
//   Ej.: 1 contenedor y 15 h → 5 h extra → 50.000
//        3 contenedores y 38 h → máximo 30 h → 8 h extra → 80.000
//
// Los números son editables desde la app (Liquidación semanal → Reglas de pago)
// y se guardan con la fecha desde la que aplican: cada semana se calcula con
// las reglas vigentes en su lunes, así un cambio no altera semanas anteriores.

// Procesos abiertos sin saber aún el número: se crea un contenedor con este
// prefijo y luego se le pone el número real o se pasa a uno ya creado.
export const PREFIJO_SIN_NUMERO  = "SIN NÚMERO";
export const esSinNumero = (num) => String(num || "").startsWith(PREFIJO_SIN_NUMERO);

export const REGLAS_BASE = Object.freeze({
  valorContenedor:    120000, // valor por persona de un contenedor completo (valor por defecto al abrir)
  horasMin:           8,      // margen mínimo por contenedor
  horasMax:           10,     // margen máximo por contenedor; también divide el valor para el pago por horas
  valorHoraExtra:     10000,  // por cada hora completa sobre horasMax × contenedores
  toleranciaMin:      30,     // hasta estos minutos menos que el grupo todavía cuenta como completo
  minutosEntreMarcas: 10,     // dos marcas de la misma persona más seguidas que esto se ignoran (doble marcación)
});
export const CAMPOS_REGLAS = [
  ["valorContenedor",    "Valor del contenedor por persona", "$"],
  ["horasMin",           "Horas mínimas por contenedor",      "h"],
  ["horasMax",           "Horas máximas por contenedor",      "h"],
  ["valorHoraExtra",     "Valor de la hora extra",            "$"],
  ["toleranciaMin",      "Tolerancia para contar completo",   "min"],
  ["minutosEntreMarcas", "Ignorar marcas repetidas dentro de", "min"],
];

// Compatibilidad: valores por defecto con los nombres de antes.
export const VALOR_CONTENEDOR   = REGLAS_BASE.valorContenedor;
export const HORAS_MIN_POR_CONT = REGLAS_BASE.horasMin;
export const HORAS_MAX_POR_CONT = REGLAS_BASE.horasMax;
export const VALOR_HORA_EXTRA   = REGLAS_BASE.valorHoraExtra;

// Alerta en pantalla cuando un proceso lleva abierto más que esto (alguien olvidó cerrarlo).
export const HORAS_ALERTA_PROCESO_ABIERTO = 14;
export const horasDesde = (iso) => (Date.now() - new Date(iso).getTime()) / 3600000;

const HORA_MS = 3600000;
const horaFmt = (iso) => new Date(iso).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" });
const diaHoraFmt = (iso) => new Date(iso).toLocaleString("es-CO", { weekday: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });

export const horasFmt = (ms) => {
  const min = Math.round((ms || 0) / 60000);
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
};
export const fmtCOP = (v) => `${v < 0 ? "-" : ""}$ ${Math.abs(Math.round(v || 0)).toLocaleString("es-CO")}`;
export const fechaLocalISO = (d = new Date()) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

// Lunes 00:00 (hora local) de la semana de `fecha`.
export function lunesDe(fecha = new Date()) {
  const d = new Date(fecha); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

// Reglas que aplican en `fecha`: la última versión cuyo "desde" (AAAA-MM-DD)
// no es posterior al lunes de esa semana. Sin historial → REGLAS_BASE.
export function reglasVigentes(historial, fecha = new Date()) {
  const lunes = fechaLocalISO(lunesDe(fecha));
  const v = [...(historial || [])].filter(r => r.desde <= lunes).sort((a, b) => a.desde.localeCompare(b.desde)).pop();
  const r = { ...REGLAS_BASE };
  if (v) for (const k of Object.keys(REGLAS_BASE)) if (Number.isFinite(Number(v[k])) && v[k] !== "" && v[k] !== null) r[k] = Number(v[k]);
  return r;
}

// Horas de UNA persona en UN proceso: suma cada tramo entrada→salida.
// `cerrado`: el proceso ya terminó → una entrada sin salida es una
// observación y ese tramo NO se cuenta (no se sabe cuándo salió).
// Con el proceso abierto, el tramo en curso se cuenta hasta ahora (solo para ver en vivo).
export function horasEnProceso(eventos, { cerrado, reglas = REGLAS_BASE }) {
  const evs = [...eventos].sort((a, b) => new Date(a.hora) - new Date(b.hora));
  const obs = [];
  let ms = 0, enCursoMs = 0, abierta = null;
  for (const e of evs) {
    if (e.tipo === "entrada") {
      if (abierta) obs.push(`Marcó entrada a las ${horaFmt(abierta.hora)} y otra a las ${horaFmt(e.hora)} sin salida en medio — el primer tramo no se cuenta`);
      abierta = e;
    } else if (!abierta) {
      obs.push(`Marcó salida a las ${horaFmt(e.hora)} sin una entrada antes`);
    } else {
      const tramo = new Date(e.hora) - new Date(abierta.hora);
      if (tramo < reglas.minutosEntreMarcas * 60000) {
        obs.push(`Entrada ${horaFmt(abierta.hora)} y salida ${horaFmt(e.hora)} con solo ${Math.round(tramo / 60000)} min de diferencia — posible doble marcación`);
      }
      ms += tramo;
      abierta = null;
    }
  }
  const sinSalida = !!abierta;
  if (abierta) {
    if (cerrado) obs.push(`Marcó entrada a las ${horaFmt(abierta.hora)} pero NO marcó salida — ese tramo no se cuenta; se le paga el contenedor completo, revisar`);
    else enCursoMs = Date.now() - new Date(abierta.hora);
  }
  const entradas = evs.filter(e => e.tipo === "entrada").length;
  if (entradas > 1) obs.push(`Salió y volvió a entrar ${entradas - 1} vez/veces`);
  const corregidas = evs.filter(e => e.via === "correccion").length;
  if (corregidas) obs.push(`${corregidas} marcación(es) corregida(s) a mano — ver historial de correcciones`);
  return { ms, enCursoMs, sinSalida, sigueAdentro: sinSalida && !cerrado, obs, eventos: evs, corregidas };
}

// Pago de cada persona en UN proceso (sin ajustes ni horas extra semanales).
// Devuelve Map num → { ms, enCursoMs, sinSalida, sigueAdentro, obs, eventos, parcial, pago, valorHora }.
// Completo: se paga el valor del contenedor. Parcial (trabajó menos que el
// grupo): horas × (valor ÷ horasMax), sin pasar del valor del contenedor.
// Con el proceso abierto es un estimado: quien sigue adentro cuenta hasta ahora.
export function pagosDelProceso(eventosSesion, { valor, cerrado, reglas = REGLAS_BASE }) {
  const nums = [...new Set(eventosSesion.filter(e => e.tipo === "entrada").map(e => e.empNum))];
  const horas = new Map(nums.map(num => [num, horasEnProceso(eventosSesion.filter(e => e.empNum === num), { cerrado, reglas })]));
  const efectivo = (h) => h.ms + h.enCursoMs;
  // Entradas sin salida (proceso cerrado) no sirven de referencia: no se sabe cuánto trabajaron.
  const referenciaMs = Math.max(0, ...[...horas.values()].filter(h => !(cerrado && h.sinSalida)).map(efectivo));
  const valorHora = valor / reglas.horasMax;
  // Con horasMax o más ya cumplió el contenedor, aunque el grupo haya seguido (lo de más va a horas extra).
  const completoMs = Math.min(referenciaMs, reglas.horasMax * HORA_MS);
  const res = new Map();
  for (const [num, h] of horas) {
    const parcial = !(cerrado && h.sinSalida) && efectivo(h) < completoMs - reglas.toleranciaMin * 60000;
    const pago = parcial ? Math.min(valor, Math.round(efectivo(h) / HORA_MS * valorHora)) : valor;
    const obs = [...h.obs];
    if (parcial) obs.push(`Trabajó ${horasFmt(efectivo(h))} de ${horasFmt(referenciaMs)} del grupo — se paga por horas: ${horasFmt(efectivo(h))} × ${fmtCOP(valorHora)} = ${fmtCOP(pago)}`);
    // Lo que lleva ganado hasta ahora, sin importar a qué hora llegó: horas × valor hora
    // (sin pasar del contenedor). Con el proceso cerrado es igual al pago.
    const vaGanando = cerrado ? pago : Math.min(valor, Math.round(efectivo(h) / HORA_MS * valorHora));
    res.set(num, { ...h, obs, parcial, pago, vaGanando, valorHora, referenciaMs });
  }
  return res;
}

// Ajustes de pago que pertenecen a un proceso: mismo contenedor y hechos
// mientras el proceso estuvo abierto (sin fecha = recién creado → cuenta si sigue abierto).
export function ajustesDeSesion(sesion, ajustes) {
  return ajustes.filter(a => {
    if (a.contenedorId !== sesion.contenedorId) return false;
    const t = a.createdAt ? new Date(a.createdAt) : new Date();
    return t >= new Date(sesion.abiertaEn) && (!sesion.cerradaEn || t <= new Date(sesion.cerradaEn));
  });
}

// Liquidación de UN contenedor (proceso): pago completo o por horas de cada
// persona + ajustes (los generales se reparten entre quienes trabajaron).
// Las horas extra no van aquí: se calculan en la semana.
// sesion: { id, contenedorId, valorBase, abiertaEn, cerradaEn, activa, asignados }
export function liquidarContenedor({ sesion, eventos, ajustes = [], reglas = REGLAS_BASE }) {
  const cerrado = !sesion.activa;
  const evs = eventos.filter(e => e.sesionId === sesion.id);
  const pagos = pagosDelProceso(evs, { valor: sesion.valorBase, cerrado, reglas });
  const nums = [...pagos.keys()];
  const aj = ajustesDeSesion(sesion, ajustes);
  const generales = aj.filter(a => !a.empNum);
  const personas = nums.map(num => {
    const h = pagos.get(num);
    const ajustesPersona = [
      ...generales.map(a => ({ concepto: `${a.concepto} (repartido)`, monto: a.monto / nums.length })),
      ...aj.filter(a => a.empNum === num).map(a => ({ concepto: a.concepto, monto: a.monto })),
    ];
    const totalAjustes = ajustesPersona.reduce((s, a) => s + a.monto, 0);
    return { num, ...h, ajustes: ajustesPersona, totalAjustes, total: h.pago + totalAjustes };
  });
  const noVinieron = (sesion.asignados || []).filter(n => !nums.includes(n));
  const fin = sesion.cerradaEn ? new Date(sesion.cerradaEn) : new Date();
  return {
    personas, noVinieron, ajustes: aj,
    completos: personas.filter(p => !p.parcial).length,
    parciales: personas.filter(p => p.parcial).length,
    duracionMs: fin - new Date(sesion.abiertaEn),
    total: personas.reduce((s, p) => s + p.total, 0),
  };
}

// Liquidación semanal.
// sesiones: [{ id, contenedorId, numContenedor, valorBase, abiertaEn, cerradaEn, activa, asignados }]
// eventos:  [{ sesionId, empNum, tipo, hora, via? }]
// ajustes:  [{ contenedorId, empNum|null, concepto, monto, createdAt }] (se ligan al proceso por contenedor y hora)
// reglas:   las vigentes para la semana (reglasVigentes(historial, lunes)).
export function liquidarSemana({ sesiones, eventos, ajustes = [], reglas = REGLAS_BASE }) {
  const personas = new Map();
  const persona = (num) => {
    if (!personas.has(num)) personas.set(num, { num, procesos: [], obs: [], ajustes: [] });
    return personas.get(num);
  };

  for (const s of sesiones) {
    const liq = liquidarContenedor({ sesion: s, eventos, ajustes, reglas });
    const etiqueta = `${s.numContenedor} (${diaHoraFmt(s.abiertaEn)})`;
    for (const h of liq.personas) {
      const p = persona(h.num);
      p.procesos.push({ sesionId: s.id, numContenedor: s.numContenedor, abiertaEn: s.abiertaEn, valor: s.valorBase, ms: h.ms, enCursoMs: h.enCursoMs || 0, parcial: h.parcial, pago: h.pago, vaGanando: h.vaGanando ?? h.pago, valorHora: h.valorHora, activa: s.activa });
      h.obs.forEach(o => p.obs.push(`${etiqueta}: ${o}`));
      if (s.activa) p.obs.push(`${etiqueta}: el proceso sigue abierto — sus horas y pago pueden cambiar`);
      h.ajustes.forEach(a => p.ajustes.push({ concepto: `${a.concepto} — ${s.numContenedor}`, monto: a.monto }));
    }
    for (const num of liq.noVinieron) {
      persona(num).obs.push(`${etiqueta}: estaba asignado pero no marcó entrada — no se le paga ese contenedor`);
    }
  }

  return [...personas.values()].map(p => {
    const completos = p.procesos.filter(x => !x.parcial);
    const parciales = p.procesos.filter(x => x.parcial);
    const contenedores = completos.length;
    const ms = p.procesos.reduce((s, x) => s + x.ms, 0);
    // Con un proceso abierto: lo que lleva desde su última entrada (solo para mostrar; no se paga ni cuenta para extra).
    const enCursoMs = p.procesos.reduce((s, x) => s + (x.enCursoMs || 0), 0);
    const vaGanandoBase = p.procesos.reduce((s, x) => s + (x.vaGanando ?? x.pago), 0);
    const msCompletos = completos.reduce((s, x) => s + x.ms, 0);
    const horasMin = contenedores * reglas.horasMin;
    const horasMax = contenedores * reglas.horasMax;
    // Horas extra: solo con los contenedores completos y solo horas completas.
    const horasExtra = contenedores ? Math.max(0, Math.floor(msCompletos / HORA_MS - horasMax + 1e-9)) : 0;
    const base = p.procesos.reduce((s, x) => s + x.pago, 0);
    const valorExtra = horasExtra * reglas.valorHoraExtra;
    const totalAjustes = p.ajustes.reduce((s, a) => s + a.monto, 0);
    return {
      num: p.num, procesos: p.procesos, contenedores, parciales: parciales.length,
      ms, enCursoMs, msCompletos, horasMin, horasMax, horasExtra,
      base, valorExtra, ajustes: p.ajustes, totalAjustes,
      total: base + valorExtra + totalAjustes, obs: p.obs,
      vaGanando: vaGanandoBase + totalAjustes,
    };
  });
}

// Liquidación de UN día: mismas reglas por contenedor (completo o por horas)
// y ajustes, pero SIN horas extra — esas se calculan sobre las horas de toda
// la semana y se pagan al cerrarla (si se calcularan por día, un día largo y
// otro corto pagarían extra aunque la semana no pase del máximo).
// sesiones: solo las abiertas ese día.
export function liquidarDia({ sesiones, eventos, ajustes = [], reglas = REGLAS_BASE }) {
  return liquidarSemana({ sesiones, eventos, ajustes, reglas }).map(f => ({
    ...f, horasExtra: 0, valorExtra: 0, total: f.base + f.totalAjustes,
  }));
}
