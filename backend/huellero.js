/**
 * huellero.js — Receptor del protocolo push (ADMS / "iclock") de ZKTeco.
 *
 * El huellero se conecta a nosotros (no al revés): cada pocos segundos
 * pregunta si hay órdenes (GET /iclock/getrequest) y envía sus marcaciones
 * y novedades (POST /iclock/cdata). Así no hace falta BioTime ni un PC en
 * la planta.
 *
 * Modos (variable HUELLERO_MODO):
 *   prueba   → todo lo que llega se escribe en backend/huellero-prueba/*.log
 *              (sin tocar Supabase). Para la primera conexión.
 *   supabase → marcaciones y usuarios a Supabase, a las mismas tablas que llena
 *              hoy el sincronizador de BioTime (supabase-huellero-migration.sql).
 *              Requiere SUPABASE_URL y SUPABASE_SERVICE_KEY en el servidor.
 *   (vacío)  → receptor apagado: responde 404.
 *
 * HUELLERO_SN: números de serie permitidos, separados por coma. En modo
 * supabase es obligatorio; en modo prueba, si está vacío, acepta cualquiera
 * y lo anota para que sepamos el SN real.
 *
 * Datos biométricos (plantillas de huella, fotos de rostro): por ahora se
 * DESCARTAN. Solo se guardarán cuando estén listos el cifrado y el registro
 * de autorizaciones (Ley 1581 de 2012). En modo prueba solo se anota que
 * llegaron, sin su contenido.
 */

const express = require("express");
const fs      = require("fs");
const path    = require("path");

const router = express.Router();

const MODO = (process.env.HUELLERO_MODO || "").trim().toLowerCase();
const SN_PERMITIDOS = (process.env.HUELLERO_SN || "")
  .split(",").map(s => s.trim()).filter(Boolean);
const DIR_PRUEBA = path.join(__dirname, "huellero-prueba");

// Órdenes de solo lectura que se envían al aparato en la primera conexión de
// la prueba: información del aparato y la lista de usuarios. Ninguna crea,
// cambia ni borra nada en el huellero.
const ORDENES_PRUEBA = [
  "INFO",
  "DATA QUERY USERINFO",
  "DATA QUERY tablename=user,fielddesc=*,filter=*",
];

// ── Utilidades ─────────────────────────────────────────────────────────
function ahora() { return new Date().toISOString(); }

function anotar(archivo, texto) {
  fs.mkdirSync(DIR_PRUEBA, { recursive: true });
  fs.appendFileSync(path.join(DIR_PRUEBA, archivo), texto + "\n");
}

// Las líneas de huella/rostro llevan la plantilla en base64: se recorta para
// no guardar el dato biométrico (ni en el log de prueba).
const PREFIJOS_BIOMETRICOS = ["FP ", "BIODATA ", "BIOPHOTO ", "USERPIC ", "FACE "];
function sinBiometria(linea) {
  if (PREFIJOS_BIOMETRICOS.some(p => linea.startsWith(p))) {
    const pin = (linea.match(/PIN=([^\t]*)/) || [])[1] || "?";
    return `${linea.split(" ")[0]} PIN=${pin} [plantilla biométrica descartada, ${linea.length} bytes]`;
  }
  return linea;
}

function cuerpoTexto(req) {
  if (!Buffer.isBuffer(req.body)) return "";
  return req.body.toString("utf8");
}

// "1\t2026-12-19 07:58:12\t0\t1\t0\t0..." → objeto
function parsearAttlog(texto) {
  return texto.split(/\r?\n/).filter(l => l.trim()).map(l => {
    const c = l.split("\t");
    return {
      pin: (c[0] || "").trim(),
      fecha_hora_local: (c[1] || "").trim(),
      estado: c[2] !== undefined && c[2] !== "" ? Number(c[2]) : null,
      verificacion: c[3] !== undefined && c[3] !== "" ? Number(c[3]) : null,
      workcode: (c[4] || "").trim() || null,
      raw: l,
    };
  }).filter(m => m.pin && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(m.fecha_hora_local));
}

// "USER PIN=12\tName=Juan\tPri=0\tPasswd=\tCard=\tGrp=1..." → objeto
function parsearUsuario(linea) {
  const campos = {};
  linea.replace(/^USER\s+/, "").split("\t").forEach(par => {
    const i = par.indexOf("=");
    if (i > 0) campos[par.slice(0, i).trim()] = par.slice(i + 1).trim();
  });
  return campos;
}

// ── Supabase (REST, con la llave de servicio — solo en el servidor) ────
async function supabase(tabla, filas, conflicto, actualizar = false) {
  const url = `${process.env.SUPABASE_URL}/rest/v1/${tabla}` +
    (conflicto ? `?on_conflict=${conflicto}` : "");
  const r = await fetch(url, {
    method: "POST",
    headers: {
      apikey: process.env.SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}`,
      "Content-Type": "application/json",
      Prefer: conflicto ? `resolution=${actualizar ? "merge" : "ignore"}-duplicates,return=minimal` : "return=minimal",
    },
    body: JSON.stringify(filas),
  });
  if (!r.ok) throw new Error(`Supabase ${tabla}: ${r.status} ${await r.text()}`);
}

// ── Control de acceso por número de serie ──────────────────────────────
router.use((req, res, next) => {
  if (MODO !== "prueba" && MODO !== "supabase") return res.status(404).end();
  const sn = String(req.query.SN || "").trim();
  if (MODO === "supabase" && SN_PERMITIDOS.length === 0) {
    console.error("[huellero] HUELLERO_SN vacío en modo supabase: se rechaza todo");
    return res.status(403).end();
  }
  if (SN_PERMITIDOS.length && !SN_PERMITIDOS.includes(sn)) {
    console.warn(`[huellero] SN no permitido: "${sn}" desde ${req.ip}`);
    return res.status(403).end();
  }
  req.sn = sn;
  if (MODO === "prueba") {
    anotar("peticiones.log",
      `${ahora()} ${req.method} ${req.originalUrl} desde ${req.ip} (${req.get("user-agent") || "-"})`);
  }
  res.type("text/plain");
  next();
});

// Todo lo que manda el aparato llega como texto o binario, nunca JSON.
router.use(express.raw({ type: () => true, limit: "20mb" }));

// ── 1. Saludo inicial: el aparato pide su configuración ────────────────
router.get("/cdata", (req, res) => {
  if (MODO === "prueba") anotar("aparato.log", `${ahora()} saludo SN=${req.sn} ${JSON.stringify(req.query)}`);
  res.send([
    `GET OPTION FROM: ${req.sn}`,
    // Stamp=0 → que envíe todas las marcaciones que tenga guardadas
    // (las repetidas se ignoran al guardar).
    "ATTLOGStamp=0",
    "OPERLOGStamp=0",
    "ATTPHOTOStamp=0",
    "ErrorDelay=30",
    "Delay=10",
    "TransTimes=00:00;14:05",
    "TransInterval=1",
    "TransFlag=TransData AttLog OpLog EnrollUser ChgUser",
    "TimeZone=-5",
    "Realtime=1",
    "Encrypt=None",
  ].join("\n") + "\n");
});

// ── 2. El aparato envía datos ──────────────────────────────────────────
router.post("/cdata", async (req, res) => {
  const tabla = String(req.query.table || "").toUpperCase();

  // Las fotos de marcación son binarias y biométricas: se descartan por ahora.
  if (tabla === "ATTPHOTO") {
    if (MODO === "prueba") anotar("aparato.log", `${ahora()} foto de marcación recibida (${req.body?.length || 0} bytes) — descartada`);
    return res.send("OK");
  }

  const texto = cuerpoTexto(req);
  try {
    if (tabla === "ATTLOG") {
      const marcas = parsearAttlog(texto);
      if (MODO === "prueba") {
        marcas.forEach(m => anotar("marcaciones.log", JSON.stringify({ sn: req.sn, ...m })));
      } else {
        if (marcas.length) {
          await supabase("huellero_marcaciones", marcas.map(m => ({
            sn: req.sn,
            pin: m.pin,
            // La hora del aparato es hora de Colombia, sin zona: se la ponemos.
            hora: `${m.fecha_hora_local.replace(" ", "T")}-05:00`,
            verificacion: m.verificacion,
            estado_aparato: m.estado,
            origen: "push",
          })), "sn,pin,hora");
        }
      }
      return res.send(`OK: ${marcas.length}`);
    }

    // OPERLOG / USERINFO: usuarios, huellas y bitácora de operaciones.
    const lineas = texto.split(/\r?\n/).filter(l => l.trim());
    const usuarios = lineas.filter(l => l.startsWith("USER ")).map(parsearUsuario);
    if (MODO === "prueba") {
      lineas.forEach(l => anotar("operaciones.log", `${tabla} ${sinBiometria(l)}`));
    } else if (usuarios.length) {
      // Solo código y nombre: el enlace con Personal se hace en Asistencia → Huellero.
      await supabase("huellero_usuarios", usuarios.filter(u => u.PIN).map(u => ({
        pin: u.PIN,
        nombre: u.Name || null,
        actualizado_en: ahora(),
      })), "pin", true);
    }
    return res.send(`OK: ${lineas.length}`);
  } catch (e) {
    console.error("[huellero]", e.message);
    // Sin "OK" el aparato reintenta más tarde: no se pierde nada.
    return res.status(500).send("ERROR");
  }
});

// ── 3. El aparato pregunta si hay órdenes ──────────────────────────────
const ordenesEnviadas = new Set();
router.get("/getrequest", (req, res) => {
  if (MODO === "prueba" && !ordenesEnviadas.has(req.sn)) {
    ordenesEnviadas.add(req.sn);
    anotar("aparato.log", `${ahora()} enviando órdenes de solo lectura: ${ORDENES_PRUEBA.join(" | ")}`);
    return res.send(ORDENES_PRUEBA.map((o, i) => `C:${900 + i}:${o}`).join("\n") + "\n");
  }
  res.send("OK");
});

// ── 4. El aparato responde a una orden ─────────────────────────────────
router.post("/devicecmd", (req, res) => {
  if (MODO === "prueba") anotar("aparato.log", `${ahora()} respuesta a orden: ${sinBiometria(cuerpoTexto(req)).slice(0, 4000)}`);
  res.send("OK");
});

// Protocolo nuevo: respuesta a "DATA QUERY tablename=..." llega aquí.
router.post("/querydata", (req, res) => {
  if (MODO === "prueba") {
    cuerpoTexto(req).split(/\r?\n/).filter(l => l.trim())
      .forEach(l => anotar("operaciones.log", `QUERYDATA ${sinBiometria(l)}`));
  }
  res.send("OK");
});

// Hora del servidor (algunos firmwares la piden para sincronizar el reloj).
router.get("/rtdata", (req, res) => {
  const col = new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
  res.send(`DateTime=${col},ServerTZ=-0500`);
});

router.get("/ping", (req, res) => res.send("OK"));

// Cualquier otra ruta: se anota (en prueba) para ver qué más pide el aparato.
router.all("*", (req, res) => {
  if (MODO === "prueba") anotar("aparato.log", `${ahora()} ruta no manejada ${req.method} ${req.path}: ${cuerpoTexto(req).slice(0, 500)}`);
  res.send("OK");
});

module.exports = { router, MODO, parsearAttlog, parsearUsuario, sinBiometria };
