// Pruebas de las reglas de pago del personal de proceso.
// Correr con:  npm test
// Si alguna falla, el cálculo de pagos cambió: revisar antes de liquidar.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  liquidarSemana, liquidarDia, liquidarContenedor, pagosDelProceso, horasEnProceso, reglasVigentes, lunesDe, REGLAS_BASE,
} from "../src/utils/pagoContenedores.js";

const H = 3600000;
const LUNES = new Date(2026, 10, 30, 7, 0, 0).getTime(); // lunes 30-nov-2026 7:00 (hora local)
const iso = (ms) => new Date(ms).toISOString();

// Arma procesos de prueba: cada uno en un día, con las horas de cada persona
// (null = marcó entrada y nunca salida). Todos empiezan a las 7:00.
function semana(procesos, { valor = 120000, ajustes = [] } = {}) {
  const sesiones = [], eventos = [];
  procesos.forEach(({ dia, horas, asignados = [], activa = false, entradaTarde = {} }, i) => {
    const id = i + 1, ini = LUNES + dia * 24 * H;
    sesiones.push({ id, contenedorId: id, numContenedor: `C${id}`, valorBase: valor, abiertaEn: iso(ini - 10 * 60000),
      cerradaEn: activa ? null : iso(ini + 20 * H), activa, asignados });
    for (const [num, h] of Object.entries(horas)) {
      const entra = ini + (entradaTarde[num] || 0) * H;
      eventos.push({ sesionId: id, empNum: num, tipo: "entrada", hora: iso(entra) });
      if (h !== null) eventos.push({ sesionId: id, empNum: num, tipo: "salida", hora: iso(entra + h * H) });
    }
  });
  return { sesiones, eventos, ajustes };
}
const persona = (filas, num) => filas.find(f => f.num === num);

describe("Ejemplos de gerencia (horas extra semanales)", () => {
  test("1 contenedor con 15 h → 5 h extra = $50.000", () => {
    const f = persona(liquidarSemana(semana([{ dia: 0, horas: { ana: 15 } }])), "ana");
    assert.equal(f.contenedores, 1);
    assert.equal(f.horasExtra, 5);
    assert.equal(f.valorExtra, 50000);
    assert.equal(f.total, 170000);
  });

  test("3 contenedores con 38 h → máximo 30 h → 8 h extra = $80.000", () => {
    const f = persona(liquidarSemana(semana([
      { dia: 0, horas: { beto: 12 } }, { dia: 1, horas: { beto: 13 } }, { dia: 2, horas: { beto: 13 } },
    ])), "beto");
    assert.equal(f.contenedores, 3);
    assert.equal(f.horasMax, 30);
    assert.equal(f.horasExtra, 8);
    assert.equal(f.valorExtra, 80000);
    assert.equal(f.total, 3 * 120000 + 80000);
  });

  test("Dentro del margen (2 contenedores, 19 h) → sin horas extra", () => {
    const f = persona(liquidarSemana(semana([{ dia: 0, horas: { x: 9.5 } }, { dia: 1, horas: { x: 9.5 } }])), "x");
    assert.equal(f.horasExtra, 0);
    assert.equal(f.total, 240000);
  });

  test("Solo se pagan horas extra completas (15 h 40 min → 5 h)", () => {
    const f = persona(liquidarSemana(semana([{ dia: 0, horas: { x: 15 + 40 / 60 } }])), "x");
    assert.equal(f.horasExtra, 5);
  });

  test("Las horas de un contenedor corto compensan las de uno largo en la misma semana", () => {
    // 12 h + 8 h = 20 h para 2 contenedores (máx 20) → sin extra; el grupo de cada contenedor hizo lo mismo.
    const f = persona(liquidarSemana(semana([{ dia: 0, horas: { x: 12 } }, { dia: 1, horas: { x: 8 } }])), "x");
    assert.equal(f.horasExtra, 0);
  });
});

describe("Trabajo parcial (se fue antes o llegó tarde)", () => {
  test("Miguel trabajó 5 de 10 h → 5 × $12.000 = $60.000", () => {
    const filas = liquidarSemana(semana([{ dia: 4, horas: { miguel: 5, pedro: 10 } }]));
    const m = persona(filas, "miguel");
    assert.equal(m.parciales, 1);
    assert.equal(m.contenedores, 0);
    assert.equal(m.total, 60000);
    assert.equal(persona(filas, "pedro").total, 120000);
  });

  test("Llegó tarde: 3 h después que el grupo de 10 h → 7 h × $12.000", () => {
    const m = persona(liquidarSemana(semana([{ dia: 0, horas: { tarde: 7, otro: 10 }, entradaTarde: { tarde: 3 } }])), "tarde");
    assert.equal(m.total, 84000);
  });

  test("Con 10 h o más ya cumplió el contenedor aunque el grupo siguiera (12 de 15 h)", () => {
    const f = persona(liquidarSemana(semana([{ dia: 0, horas: { ana: 15, beto: 12 } }])), "beto");
    assert.equal(f.parciales, 0);
    assert.equal(f.contenedores, 1);
    assert.equal(f.horasExtra, 2);
    assert.equal(f.total, 140000);
  });

  test("Dentro de la tolerancia (20 min menos que el grupo) cuenta completo", () => {
    const f = persona(liquidarSemana(semana([{ dia: 0, horas: { a: 9, b: 9 + 20 / 60 } }])), "a");
    assert.equal(f.parciales, 0);
    assert.equal(f.total, 120000);
  });

  test("Por horas nunca paga más que el contenedor completo", () => {
    const p = pagosDelProceso(semana([{ dia: 0, horas: { a: 9, b: 30 } }]).eventos, { valor: 120000, cerrado: true });
    assert.ok(p.get("a").pago <= 120000);
  });

  test("Un contenedor por horas no cuenta para horas extra", () => {
    const f = persona(liquidarSemana(semana([
      { dia: 0, horas: { x: 15 } },                // completo, 5 h sobre el máximo
      { dia: 1, horas: { x: 4, y: 10 } },          // por horas
    ])), "x");
    assert.equal(f.contenedores, 1);
    assert.equal(f.parciales, 1);
    assert.equal(f.horasExtra, 5);
    assert.equal(f.total, 120000 + 48000 + 50000);
  });

  test("El valor por hora sigue al valor del contenedor ($150.000 → $15.000/h)", () => {
    const m = persona(liquidarSemana(semana([{ dia: 0, horas: { m: 4, o: 10 } }], { valor: 150000 })), "m");
    assert.equal(m.total, 60000);
  });
});

describe("Observaciones", () => {
  test("Entrada sin salida: se paga completo y queda la observación", () => {
    const f = persona(liquidarSemana(semana([{ dia: 0, horas: { luis: null, otro: 10 } }])), "luis");
    assert.equal(f.total, 120000);
    assert.ok(f.obs.some(o => o.includes("NO marcó salida")));
  });

  test("Asignado que no vino: no se le paga y queda la observación", () => {
    const f = persona(liquidarSemana(semana([{ dia: 0, horas: { a: 10 }, asignados: ["rosa"] }])), "rosa");
    assert.equal(f.total, 0);
    assert.ok(f.obs.some(o => o.includes("no marcó entrada")));
  });

  test("Doble marcación (entrada y salida con 3 min) queda como observación", () => {
    const h = horasEnProceso([
      { tipo: "entrada", hora: iso(LUNES) }, { tipo: "salida", hora: iso(LUNES + 3 * 60000) },
    ], { cerrado: true });
    assert.ok(h.obs.some(o => o.includes("doble marcación")));
  });

  test("Marcación corregida a mano queda señalada", () => {
    const h = horasEnProceso([
      { tipo: "entrada", hora: iso(LUNES) }, { tipo: "salida", hora: iso(LUNES + 8 * H), via: "correccion" },
    ], { cerrado: true });
    assert.equal(h.corregidas, 1);
    assert.equal(h.ms, 8 * H);
  });
});

describe("Cuadre entre informes", () => {
  test("Suma de contenedores + horas extra = suma de lo pagado a cada persona", () => {
    const datos = semana([
      { dia: 0, horas: { ana: 15, beto: 12, pedro: 10 } },
      { dia: 1, horas: { beto: 13, pedro: 10, luis: null } },
      { dia: 3, horas: { beto: 13, miguel: 5, pedro: 10 }, asignados: ["rosa"] },
    ], { ajustes: [{ contenedorId: 1, empNum: null, concepto: "Bono", monto: 30000, createdAt: iso(LUNES + 5 * H) }] });
    const filas = liquidarSemana(datos);
    const totalPersonas = filas.reduce((s, f) => s + f.total, 0);
    const totalConts = datos.sesiones.reduce((s, x) => s + liquidarContenedor({ sesion: x, eventos: datos.eventos, ajustes: datos.ajustes }).total, 0);
    const extras = filas.reduce((s, f) => s + f.valorExtra, 0);
    assert.equal(totalConts + extras, totalPersonas);
  });

  test("Un ajuste general se reparte entre quienes trabajaron ese contenedor", () => {
    const datos = semana([{ dia: 0, horas: { a: 10, b: 10, c: 10 } }],
      { ajustes: [{ contenedorId: 1, empNum: null, concepto: "Bono", monto: 30000, createdAt: iso(LUNES + H) }] });
    for (const f of liquidarSemana(datos)) assert.equal(f.totalAjustes, 10000);
  });
});

describe("Reglas editables", () => {
  test("Sin historial se usan las reglas base", () => {
    assert.deepEqual(reglasVigentes([], new Date(LUNES)), { ...REGLAS_BASE });
  });

  test("Cada semana usa la versión vigente en su lunes", () => {
    const historial = [
      { desde: "2026-11-30", valorHoraExtra: 12000 },
      { desde: "2026-12-14", valorHoraExtra: 15000 },
    ];
    assert.equal(reglasVigentes(historial, new Date(2026, 10, 23)).valorHoraExtra, 10000); // antes de todo
    assert.equal(reglasVigentes(historial, new Date(2026, 11, 3)).valorHoraExtra, 12000);  // jueves 3-dic
    assert.equal(reglasVigentes(historial, new Date(2026, 11, 20)).valorHoraExtra, 15000);
  });

  test("Las reglas cambian el cálculo: hora extra a $12.000 y máximo 9 h", () => {
    const reglas = { ...REGLAS_BASE, horasMax: 9, valorHoraExtra: 12000 };
    const f = persona(liquidarSemana({ ...semana([{ dia: 0, horas: { x: 12 } }]), reglas }), "x");
    assert.equal(f.horasExtra, 3);
    assert.equal(f.valorExtra, 36000);
  });

  test("lunesDe devuelve el lunes de la semana (domingo pertenece a la semana anterior)", () => {
    assert.equal(lunesDe(new Date(2026, 11, 6, 15)).getDate(), 30); // domingo 6-dic → lunes 30-nov
    assert.equal(lunesDe(new Date(2026, 11, 7, 1)).getDate(), 7);   // lunes 7-dic
  });
});

describe("Liquidación por día", () => {
  test("un día largo no paga horas extra en el día; la semana sí, si pasa del máximo", () => {
    // Ana: lunes 12 h, martes 12 h (2 contenedores, máximo 20 h → 4 h extra en la semana)
    const d = semana([{ dia: 0, horas: { A: 12 } }, { dia: 1, horas: { A: 12 } }]);
    const lunes = liquidarDia({ ...d, sesiones: d.sesiones.filter(s => s.id === 1) });
    assert.equal(persona(lunes, "A").total, 120000);
    assert.equal(persona(lunes, "A").horasExtra, 0);
    const sem = liquidarSemana(d);
    assert.equal(persona(sem, "A").horasExtra, 4);
    assert.equal(persona(sem, "A").total, 240000 + 40000);
  });
  test("día largo + día corto: la semana no paga extra (por eso no se calcula por día)", () => {
    const d = semana([{ dia: 0, horas: { A: 12 } }, { dia: 1, horas: { A: 8 } }]);
    assert.equal(persona(liquidarSemana(d), "A").horasExtra, 0);
  });
  test("pago por horas y ajustes se mantienen en el día", () => {
    const d = semana([{ dia: 0, horas: { A: 10, B: 5 } }], { ajustes: [{ contenedorId: 1, empNum: "B", concepto: "Bono", monto: 5000, createdAt: iso(LUNES + H) }] });
    const f = liquidarDia(d);
    assert.equal(persona(f, "A").total, 120000);
    assert.equal(persona(f, "B").total, 60000 + 5000);
  });
});

describe("Lo que va ganando (proceso abierto)", () => {
  test("cuenta horas × valor hora sin importar la hora de llegada, sin pasar del contenedor", () => {
    const ahora = Date.now();
    const sesion = { id: 1, contenedorId: 1, numContenedor: "C1", valorBase: 120000, abiertaEn: iso(ahora - 5 * H), cerradaEn: null, activa: true, asignados: [] };
    const eventos = [
      { sesionId: 1, empNum: "A", tipo: "entrada", hora: iso(ahora - 3 * H) },   // lleva 3 h
      { sesionId: 1, empNum: "B", tipo: "entrada", hora: iso(ahora - 2 * H) },   // llegó 1 h tarde: lleva 2 h
      { sesionId: 1, empNum: "C", tipo: "entrada", hora: iso(ahora - 12 * H) },  // lleva 12 h: tope del contenedor
    ];
    const f = liquidarSemana({ sesiones: [sesion], eventos, reglas: REGLAS_BASE });
    assert.ok(Math.abs(persona(f, "A").vaGanando - 36000) <= 20);
    assert.ok(Math.abs(persona(f, "B").vaGanando - 24000) <= 20);
    assert.equal(persona(f, "C").vaGanando, 120000);
  });
  test("con el proceso cerrado, lo que va ganando es el pago", () => {
    const d = semana([{ dia: 0, horas: { A: 10, B: 5 } }]);
    const f = liquidarSemana(d);
    assert.equal(persona(f, "A").vaGanando, persona(f, "A").total);
    assert.equal(persona(f, "B").vaGanando, persona(f, "B").total);
  });
});
