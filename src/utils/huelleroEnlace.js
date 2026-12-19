// Sugerencias para enlazar a cada persona del huellero con su ficha de
// Personal, comparando nombres (sin tildes ni mayúsculas). Solo sugiere:
// el enlace lo confirma una persona en Asistencia → Huellero.

export const normalizarNombre = (s) => String(s ?? "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9ñ ]/g, " ").replace(/\s+/g, " ").trim();

// Devuelve { [pin]: { empNum, tipo: "exacto" | "parecido" } } — solo cuando la
// pareja es única en ambos sentidos (si dos personas del huellero apuntan a la
// misma de Personal, no se sugiere ninguna de las dos).
export function sugerirEnlaces(usuarios, empleados) {
  const yaEnlazados = new Set(usuarios.map(u => u.empNum).filter(Boolean));
  const libres = empleados.filter(e => !yaEnlazados.has(e.num));
  const porNombre = libres.map(e => ({ e, n: normalizarNombre(e.nombre), t: new Set(normalizarNombre(e.nombre).split(" ")) }));

  const candidatos = {};
  for (const u of usuarios) {
    if (u.empNum || u.ignorar) continue;
    const n = normalizarNombre(u.nombre);
    if (!n) continue;
    const exactos = porNombre.filter(x => x.n === n);
    if (exactos.length === 1) { candidatos[u.pin] = { empNum: exactos[0].e.num, tipo: "exacto" }; continue; }
    if (exactos.length > 1) continue;
    // Parecido: comparten al menos 2 palabras de más de 2 letras (nombre + apellido).
    const t = n.split(" ").filter(p => p.length > 2);
    const parecidos = porNombre.filter(x => t.filter(p => x.t.has(p)).length >= 2);
    if (parecidos.length === 1) candidatos[u.pin] = { empNum: parecidos[0].e.num, tipo: "parecido" };
  }

  // Si dos del huellero apuntan a la misma persona de Personal: gana el único
  // exacto; si no hay uno solo exacto, no se sugiere ninguno.
  const grupos = {};
  Object.entries(candidatos).forEach(([pin, c]) => { (grupos[c.empNum] ||= []).push([pin, c]); });
  const res = {};
  for (const lista of Object.values(grupos)) {
    if (lista.length === 1) { res[lista[0][0]] = lista[0][1]; continue; }
    const ex = lista.filter(([, c]) => c.tipo === "exacto");
    if (ex.length === 1) res[ex[0][0]] = ex[0][1];
  }
  return res;
}

export const VERIFICACION = { 1: "Huella", 15: "Rostro", 4: "Tarjeta", 0: "Clave", 3: "Clave" };

export const PROCESO = {
  pendiente:      { txt: "Pendiente",            color: "#c4b5fd" },
  registrada:     { txt: "En Asistencia",        color: "#00C9A7" },
  historico:      { txt: "Histórico",            color: "rgba(255,255,255,0.45)" },
  sin_enlace:     { txt: "Sin enlazar",          color: "#fbbf24" },
  repetida:       { txt: "Doble marcación",      color: "rgba(255,255,255,0.55)" },
  semana_cerrada: { txt: "Semana cerrada",       color: "#fca5a5" },
  inactivo:       { txt: "Inactivo en Personal", color: "#fca5a5" },
  ignorada:       { txt: "No es trabajador",     color: "rgba(255,255,255,0.45)" },
  corregida:      { txt: "Corregida a mano",     color: "#93c5fd" },
};
