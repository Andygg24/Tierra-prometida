/**
 * huellero-sync-biotime.js — Copia las marcaciones del huellero desde BioTime
 * a Supabase (Jarvis), mientras el aparato siga enviándole a BioTime.
 *
 * Solo LEE de BioTime: no cambia nada ni en BioTime ni en el aparato.
 * En Supabase escribe en huellero_dispositivos, huellero_usuarios (sin tocar
 * el enlace con Personal) y huellero_marcaciones; cada marcación nueva se
 * convierte sola en entrada/salida de Asistencia (ver
 * supabase-huellero-migration.sql), si la conversión está activada.
 *
 * Tiene que correr en un equipo de la red de la oficina (BioTime solo se ve
 * desde ahí). Lo ideal: el mismo PC de BioTime (192.168.1.14).
 *
 *   node huellero-sync-biotime.js            → sincroniza cada minuto
 *   node huellero-sync-biotime.js --una-vez  → una sola vez y termina
 *
 * Variables (en backend/.env):
 *   BIOTIME_URL       http://192.168.1.14
 *   BIOTIME_USUARIO   usuario de BioTime
 *   BIOTIME_CLAVE     clave de BioTime
 *   SUPABASE_URL, SUPABASE_KEY   (si faltan, usa las VITE_ de ../.env.local)
 *   HUELLERO_SYNC_DESDE  primera fecha a copiar la primera vez (2026-01-01)
 *   HUELLERO_SYNC_SEGUNDOS  cada cuánto sincronizar (60)
 */

const path = require("path");
for (const f of [path.join(__dirname, ".env"), path.join(__dirname, "..", ".env.local")]) {
  try { process.loadEnvFile(f); } catch { /* opcional */ }
}

const BIOTIME = (process.env.BIOTIME_URL || "http://192.168.1.14").replace(/\/$/, "");
const SB_URL  = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SB_KEY  = process.env.SUPABASE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const DESDE_INICIAL = process.env.HUELLERO_SYNC_DESDE || "2026-01-01";
const CADA = Number(process.env.HUELLERO_SYNC_SEGUNDOS || 60) * 1000;

for (const [k, v] of Object.entries({ BIOTIME_USUARIO: process.env.BIOTIME_USUARIO, BIOTIME_CLAVE: process.env.BIOTIME_CLAVE, SUPABASE_URL: SB_URL, SUPABASE_KEY: SB_KEY })) {
  if (!v) { console.error(`Falta ${k} en backend/.env`); process.exit(1); }
}

const log = (...a) => console.log(new Date().toLocaleString("es-CO"), ...a);
// "2026-12-19 07:05:18" (hora de Colombia, como la da BioTime) → ISO con zona
const aISO = (s) => s ? `${s.replace(" ", "T")}-05:00` : null;
// ISO → "2026-12-19 07:05:18" en hora de Colombia, para filtrar en BioTime
const aLocal = (iso) => new Date(new Date(iso).getTime() - 5 * 3600e3).toISOString().slice(0, 19).replace("T", " ");

// ── BioTime ────────────────────────────────────────────────────────────
let token = null;
async function biotime(ruta, intento = 0) {
  if (!token) {
    const r = await fetch(`${BIOTIME}/jwt-api-token-auth/`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: process.env.BIOTIME_USUARIO, password: process.env.BIOTIME_CLAVE }),
    });
    if (!r.ok) throw new Error(`BioTime no aceptó el usuario/clave (${r.status})`);
    token = (await r.json()).token;
  }
  const r = await fetch(ruta.startsWith("http") ? ruta : `${BIOTIME}${ruta}`, { headers: { Authorization: `JWT ${token}` } });
  if (r.status === 401 && intento === 0) { token = null; return biotime(ruta, 1); }
  if (!r.ok) throw new Error(`BioTime ${ruta}: ${r.status}`);
  return r.json();
}

// Recorre todas las páginas de una consulta de BioTime.
async function todo(ruta) {
  const filas = [];
  let sig = ruta;
  while (sig) {
    const d = await biotime(sig);
    filas.push(...(d.data || []));
    // BioTime arma el enlace a la página siguiente con su dirección interna
    // (http://127.0.0.1:34672/...): se usa solo la ruta, contra BIOTIME_URL.
    sig = d.next ? (() => { const u = new URL(d.next); return u.pathname + u.search; })() : null;
  }
  return filas;
}

// ── Supabase (REST) ────────────────────────────────────────────────────
async function sb(metodo, ruta, cuerpo, prefer) {
  const r = await fetch(`${SB_URL}/rest/v1/${ruta}`, {
    method: metodo,
    headers: {
      apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const texto = await r.text();
  if (!r.ok) throw new Error(`Supabase ${ruta}: ${r.status} ${texto}`);
  return texto ? JSON.parse(texto) : null;
}

// ── Una sincronización ─────────────────────────────────────────────────
async function sincronizar() {
  // 1. Aparatos
  const aparatos = await todo("/iclock/api/terminals/?page_size=100");
  if (aparatos.length) {
    await sb("POST", "huellero_dispositivos?on_conflict=sn", aparatos.map(a => ({
      sn: a.sn, nombre: a.alias || null, modelo: a.terminal_name || null, ip: a.ip_address || null,
      firmware: a.fw_ver || null, ultima_conexion: aISO(a.last_activity), ultima_sync: new Date().toISOString(),
      info: { push: a.push_ver, usuarios: a.user_count, huellas: a.fp_count, rostros: a.face_count, marcaciones: a.transaction_count },
    })), "resolution=merge-duplicates,return=minimal");
  }

  // 2. Personas del huellero (solo código y nombre: el enlace con Personal no se toca)
  const personas = await todo("/personnel/api/employees/?page_size=500");
  if (personas.length) {
    await sb("POST", "huellero_usuarios?on_conflict=pin", personas.map(p => ({
      pin: String(p.emp_code),
      nombre: `${p.first_name || ""} ${p.last_name || ""}`.replace(/\s+/g, " ").trim() || null,
      actualizado_en: new Date().toISOString(),
    })), "resolution=merge-duplicates,return=minimal");
  }

  // 3. Marcaciones nuevas: desde la última copiada (con 1 h de margen) o la fecha inicial
  const ult = await sb("GET", "huellero_marcaciones?select=hora&origen=eq.biotime&order=hora.desc&limit=1");
  const desde = ult?.[0]?.hora ? aLocal(new Date(new Date(ult[0].hora).getTime() - 3600e3).toISOString()) : `${DESDE_INICIAL} 00:00:00`;
  const q = new URLSearchParams({ start_time: desde, end_time: "2099-12-31 23:59:59", page_size: "1000" });
  const marcas = await todo(`/iclock/api/transactions/?${q}`);
  let nuevas = 0;
  for (let i = 0; i < marcas.length; i += 500) {
    const lote = marcas.slice(i, i + 500).map(t => ({
      sn: t.terminal_sn, pin: String(t.emp_code), hora: aISO(t.punch_time),
      verificacion: t.verify_type ?? null, estado_aparato: t.punch_state !== undefined ? Number(t.punch_state) : null,
      origen: "biotime", origen_id: String(t.id),
    }));
    const ins = await sb("POST", "huellero_marcaciones?on_conflict=sn,pin,hora&select=id", lote,
      "resolution=ignore-duplicates,return=representation");
    nuevas += ins?.length || 0;
  }

  // 4. Convertir lo pendiente en entradas/salidas (si la conversión está activada)
  const conv = await sb("POST", "rpc/huellero_procesar", {});
  // Para que el registro no crezca sin fin: se anota cuando llega algo nuevo
  // y, si no, una señal de vida cada hora.
  vueltas++;
  if (nuevas || conv || vueltas === 1 || vueltas % 60 === 0) {
    log(`OK · ${personas.length} personas · ${marcas.length} marcaciones revisadas desde ${desde} · ${nuevas} nuevas · ${conv || 0} pasadas a Asistencia`);
  }
}
let vueltas = 0;

// ── Ciclo ──────────────────────────────────────────────────────────────
let corriendo = false;
async function ciclo() {
  if (corriendo) return;          // la anterior aún no termina (p. ej. la primera copia grande)
  corriendo = true;
  try { await sincronizar(); }
  catch (e) { log("ERROR:", e.message); }
  finally { corriendo = false; }
}

if (process.argv.includes("--una-vez")) {
  ciclo();
} else {
  log(`Sincronizando BioTime (${BIOTIME}) → Jarvis cada ${CADA / 1000} s. Ctrl+C para detener.`);
  ciclo();
  setInterval(ciclo, CADA);
}
