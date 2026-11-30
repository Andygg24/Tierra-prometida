import { useState, useEffect, useMemo, useRef } from "react";
import CajaMenorAnalisis from "./CajaMenorAnalisis.jsx";
import CajaMenorReembolso from "./CajaMenorReembolso.jsx";
import { CATEGORIAS_CM, categoriaPorId, sugerirCategoria } from "../utils/categoriasCajaMenor.js";
import LimonLoader from "./LimonLoader.jsx";
import CustomSelect from "./CustomSelect.jsx";
import { btnSecundario, btnPrimario, btnTablaEditar, btnTablaEliminar } from "./buttonStyles.js";
import { useCajaMenor } from "../hooks/useCajaMenor.js";
import { useTerceros } from "../hooks/useTerceros.js";
import { fechaLocalISO } from "../utils/dates.js";

const TIPOS_DOCUMENTO = ["Factura", "Cuenta de cobro", "N/A"];

// Campo de texto libre (para poder escribir un nombre nuevo que todavía no
// es tercero) + sugerencias de terceros ya registrados debajo, alfabético y
// topado a 10 hasta que pidan "ver más" — a diferencia de SearchableSelect
// (que es de solo-selección), acá cada tecla sí actualiza el valor real.
function ComboTerceros({ value, onChangeText, onPick, opciones, placeholder, inputStyle }) {
  const [open, setOpen]           = useState(false);
  const [mostrarTodos, setMostrarTodos] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const h = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const q = value.trim().toLowerCase();
  const filtradas = q ? opciones.filter(t => t.nombre.toLowerCase().includes(q)) : opciones;
  const visibles  = mostrarTodos ? filtradas : filtradas.slice(0, 10);

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <input
        style={inputStyle}
        value={value}
        onChange={e => { onChangeText(e.target.value); setOpen(true); setMostrarTodos(false); }}
        onFocus={() => setOpen(true)}
        placeholder={placeholder}
      />
      {open && filtradas.length > 0 && (
        <div style={{
          position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, zIndex: 50,
          background: "rgba(7,8,18,0.97)", backdropFilter: "blur(30px)", WebkitBackdropFilter: "blur(30px)",
          border: "1px solid rgba(139,92,246,0.3)", borderRadius: 10, maxHeight: 240, overflowY: "auto",
          boxShadow: "0 8px 24px rgba(0,0,0,0.45)", padding: 4,
        }}>
          {visibles.map(t => (
            <div
              key={t.id}
              onMouseDown={e => { e.preventDefault(); onPick(t); setOpen(false); }}
              style={{ padding: "8px 12px", fontSize: 11, color: "rgba(255,255,255,0.8)", cursor: "pointer", borderRadius: 7 }}
              onMouseEnter={e => { e.currentTarget.style.background = "rgba(139,92,246,0.16)"; e.currentTarget.style.color = "white"; }}
              onMouseLeave={e => { e.currentTarget.style.background = "transparent"; e.currentTarget.style.color = "rgba(255,255,255,0.8)"; }}
            >
              {t.nombre}
            </div>
          ))}
          {!mostrarTodos && filtradas.length > 10 && (
            <div onMouseDown={e => { e.preventDefault(); setMostrarTodos(true); }} style={{ padding: "8px 12px", fontSize: 11, color: "#a5b4fc", fontWeight: 700, cursor: "pointer", textDecoration: "underline" }}>
              Ver más ({filtradas.length - 10})
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function facturaVacia() {
  return {
    fecha: fechaLocalISO(), nit: "", nombre: "", tipoDocumento: "Factura", numeroDocumento: "",
    concepto: "", categoria: "", monto: "", fotos: [], obs: "", registradoPor: "",
  };
}

function abonoVacio() {
  return { fecha: fechaLocalISO(), monto: "", concepto: "", obs: "", registradoPor: "" };
}

function terceroVacio() {
  return { nombre: "", nit: "", tipo: "Persona", telefono: "", obs: "", registradoPor: "" };
}

function fmtCOP(v) { return `$${Math.round(Number(v) || 0).toLocaleString("es-CO")}`; }
function fmtFechaCorta(f) {
  return f ? new Date(f + "T12:00:00").toLocaleDateString("es-CO", { day: "2-digit", month: "short", year: "numeric" }) : "—";
}

const nombreUsuarioSesion = () => {
  try { return JSON.parse(localStorage.getItem("tp_session"))?.nombre || ""; } catch { return ""; }
};

// Ordena por fecha descendente (más reciente primero) — no basta con el
// orden de Supabase porque las ediciones/creaciones locales se agregan al
// principio del array del hook sin resortear.
function ordenarPorFechaDesc(lista) {
  return [...lista].sort((a, b) => (b.fecha || "").localeCompare(a.fecha || "") || b.id - a.id);
}

// Redimensiona/comprime la foto antes de guardarla como base64 — una foto de
// cámara sin comprimir puede pesar varios MB, esto la deja liviana (~200KB).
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

export default function CajaMenorTab({ mob }) {
  const [isMobLocal, setIsMobLocal] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 680
  );
  useEffect(() => {
    const h = () => setIsMobLocal(window.innerWidth < 680);
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, []);
  const m = mob || isMobLocal;

  // La lista de facturas NO carga todo el historial: por defecto trae las
  // últimas N, y si se elige un rango de fechas o se busca, la consulta se
  // hace en la base con ese filtro. El saldo y los proveedores salen de
  // `resumenFacturas` (todas las facturas, sin fotos), no de la lista.
  const [busqueda, setBusqueda]       = useState("");
  const [filtroDesde, setFiltroDesde] = useState("");
  const [filtroHasta, setFiltroHasta] = useState("");
  const [limiteFacturas, setLimiteFacturas] = useState("15");

  const { facturas, resumenFacturas, abonos, loading, refrescando, errorCarga, saldoConfiable, recargar, guardarFactura, cargarFotos, eliminarFactura, guardarAbono, eliminarAbono, asignarCategorias, cargarFacturasRango } =
    useCajaMenor({ ultimas: Number(limiteFacturas), desde: filtroDesde, hasta: filtroHasta, busqueda });
  const { terceros, loading: loadingTerceros, guardarTercero, toggleActivo, eliminarTercero } = useTerceros();

  const [tabCM, setTabCM] = useState(0);
  const TAB_CM = ["📋 Facturas", "💵 Abonos", "🏢 Terceros", "📈 Análisis", "📑 Reembolso"];

  const inp = {
    background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.12)",
    borderRadius: 8, padding: m ? "10px 11px" : "7px 10px", color: "white",
    fontSize: m ? 16 : 12, fontFamily: "inherit", width: "100%", minWidth: 0,
    boxSizing: "border-box", minHeight: m ? 44 : 32,
  };
  const lbl = { fontSize: m ? 11 : 9, color: "rgba(255,255,255,0.45)", marginBottom: 4, fontWeight: 600, letterSpacing: 0.3 };
  const cardS = { background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 10, padding: m ? 14 : 16 };
  const campoBox = { minWidth: 0 };
  const camposCols = m ? "1fr 1fr" : "repeat(4,1fr)";

  // Ver foto en grande (lightbox) — desde la lista, el formulario o un escaneo.
  const [imagenAmpliada, setImagenAmpliada] = useState(null);
  const verImagen = (url) => { if (url) setImagenAmpliada(url); };

  // La lista no trae las fotos: "👁 Imagen" las pide en ese momento.
  const [cargandoImagenId, setCargandoImagenId] = useState(null);
  const verImagenFactura = async (f) => {
    setCargandoImagenId(f.id);
    const { ok, fotos } = await cargarFotos(f.id);
    setCargandoImagenId(null);
    if (ok && fotos.length) verImagen(fotos[0]);
    else window.alert("No se pudo cargar la foto. Revisa tu conexión e intenta de nuevo.");
  };

  // ══════════════ FACTURAS: lista / detalle ══════════════
  const [facturaSel, setFacturaSel] = useState(null); // null = lista | "new" | id
  const [form, setForm]             = useState(facturaVacia);
  const [guardando, setGuardando]   = useState(false);
  const [guardadoOk, setGuardadoOk] = useState(false);
  const [errorGuardado, setErrorGuardado] = useState("");
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  // Fotos de la factura abierta: "cargando" | "error" | "" (listas o sin fotos).
  const [estadoFotos, setEstadoFotos] = useState("");
  const fotosListas = Array.isArray(form.fotos);

  const setCampo = (campo, valor) => setForm(f => ({ ...f, [campo]: valor }));
  // La categoría se sugiere sola según el concepto mientras el usuario no la
  // haya elegido a mano (o la factura no tuviera una guardada).
  const [categoriaManual, setCategoriaManual] = useState(false);
  const onConceptoChange = (v) => setForm(f => ({ ...f, concepto: v, categoria: categoriaManual ? f.categoria : sugerirCategoria(v) }));

  // Proveedores ya usados en facturas anteriores — para autocompletar Nombre
  // y NIT (compras repetidas al mismo proveedor) sin tener que digitarlos de nuevo.
  const proveedoresPorNombre = useMemo(() => {
    const mapa = new Map();
    resumenFacturas.forEach(f => { if (f.nombre && !mapa.has(f.nombre)) mapa.set(f.nombre, f.nit || ""); });
    return mapa;
  }, [resumenFacturas]);
  const proveedoresPorNit = useMemo(() => {
    const mapa = new Map();
    resumenFacturas.forEach(f => { if (f.nit && !mapa.has(f.nit)) mapa.set(f.nit, f.nombre || ""); });
    return mapa;
  }, [resumenFacturas]);

  // Terceros activos del catálogo — para ofrecerlos como autocompletado en el
  // formulario de Facturas, además de la heurística sobre facturas anteriores.
  const terceroPorNombre = useMemo(() => {
    const mapa = new Map();
    terceros.filter(t => t.activo).forEach(t => { if (t.nombre && !mapa.has(t.nombre)) mapa.set(t.nombre, t.nit || ""); });
    return mapa;
  }, [terceros]);

  const onNombreChange = (v) => {
    const nitConocido = terceroPorNombre.get(v.trim()) || proveedoresPorNombre.get(v.trim());
    setForm(f => ({ ...f, nombre: v, nit: (!f.nit && nitConocido) ? nitConocido : f.nit }));
  };
  const onNitChange = (v) => {
    const nombreConocido = proveedoresPorNit.get(v.trim());
    setForm(f => ({ ...f, nit: v, nombre: (!f.nombre && nombreConocido) ? nombreConocido : f.nombre }));
  };

  // Opciones del selector de Nombre en Factura — alfabético, con buscador
  // (SearchableSelect) y opción de escribir uno nuevo (allowCustom).
  const tercerosActivosOrdenados = useMemo(
    () => terceros.filter(t => t.activo).sort((a, b) => a.nombre.localeCompare(b.nombre)),
    [terceros]
  );

  // Si el nombre ya coincide con un tercero existente, no tiene sentido
  // ofrecer "guardarlo como tercero nuevo" — ya está.
  const tercerCoincideExacto = useMemo(() => {
    const key = form.nombre.trim().toLowerCase();
    return key ? terceros.some(t => t.nombre.trim().toLowerCase() === key) : false;
  }, [form.nombre, terceros]);
  const [guardarComoTercero, setGuardarComoTercero] = useState(false);

  const nuevaFactura = () => {
    setCategoriaManual(false);
    setForm(facturaVacia());
    setFacturaSel("new");
    setErrorGuardado("");
    setEstadoFotos("");
    setGuardarComoTercero(false);
  };
  const fotosPedidasDe = useRef(null);
  const traerFotosDe = async (id) => {
    fotosPedidasDe.current = id;
    setEstadoFotos("cargando");
    const { ok, fotos } = await cargarFotos(id);
    // Si mientras tanto se abrió otra factura, estas fotos ya no aplican.
    if (fotosPedidasDe.current !== id) return;
    if (ok) setForm(prev => (prev.id === id ? { ...prev, fotos } : prev));
    setEstadoFotos(ok ? "" : "error");
  };
  const abrirFactura = (f) => {
    // Sin fotos se sabe de entrada que el arreglo va vacío; con fotos se
    // dejan `undefined` (sin cargar) hasta que lleguen.
    setCategoriaManual(!!f.categoria);
    setForm({ ...facturaVacia(), ...f, fotos: f.tieneFotos ? undefined : [] });
    setFacturaSel(f.id);
    setErrorGuardado("");
    setEstadoFotos("");
    setGuardarComoTercero(false);
    if (f.tieneFotos) traerFotosDe(f.id);
  };
  const volverLista = () => {
    fotosPedidasDe.current = null;
    setFacturaSel(null);
    setForm(facturaVacia());
    setEstadoFotos("");
  };

  // `crearOtra`: además de guardar, deja el formulario limpio y listo para
  // capturar la siguiente factura de una — para cuando llegan varias
  // facturas juntas y no tiene sentido volver a la lista entre cada una.
  const guardar = async (crearOtra = false) => {
    setErrorGuardado("");
    if (!form.concepto.trim()) { setErrorGuardado("Falta el concepto de la factura."); return; }
    if (!form.monto) { setErrorGuardado("Falta el monto de la factura."); return; }
    setGuardando(true);
    const esNueva = facturaSel === "new";
    const { ok, id } = await guardarFactura(
      { ...form, registradoPor: form.registradoPor || nombreUsuarioSesion() },
      esNueva ? null : facturaSel
    );
    setGuardando(false);
    if (ok) {
      if (guardarComoTercero && form.nombre.trim() && !tercerCoincideExacto) {
        await guardarTercero({
          nombre: form.nombre.trim(), nit: form.nit || "", tipo: "Persona", telefono: "",
          obs: "Creado al guardar una factura.", registradoPor: form.registradoPor || nombreUsuarioSesion(),
        }, null);
      }
      setGuardadoOk(true);
      setTimeout(() => setGuardadoOk(false), crearOtra ? 1200 : 2000);
      if (crearOtra) {
        setCategoriaManual(false);
        setForm(facturaVacia());
        setFacturaSel("new");
        setGuardarComoTercero(false);
      } else if (esNueva && id) {
        setFacturaSel(id);
        setGuardarComoTercero(false);
      }
    } else {
      setErrorGuardado("No se pudo guardar la factura. Revisa tu conexión e intenta de nuevo.");
    }
  };

  const eliminar = (f) => {
    if (window.confirm(`¿Eliminar la factura "${f.concepto || f.id}"? Esta acción no se puede deshacer.`)) {
      eliminarFactura(f.id);
      if (facturaSel === f.id) volverLista();
    }
  };

  const onFotosSeleccionadas = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    // Agregar antes de que lleguen las fotos guardadas las reemplazaría.
    if (!files.length || !fotosListas) return;
    setSubiendoFoto(true);
    try {
      const nuevas = await Promise.all(files.map(comprimirImagen));
      setForm(f => ({ ...f, fotos: [...(f.fotos || []), ...nuevas] }));
    } catch {
      setErrorGuardado("No se pudo procesar una de las fotos — intenta con otra imagen.");
    }
    setSubiendoFoto(false);
  };

  const quitarFoto = (idx) => {
    setForm(f => ({ ...f, fotos: (f.fotos || []).filter((_, i) => i !== idx) }));
  };

  const facturasFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const filtradas = facturas.filter(f => {
      if (filtroDesde && (!f.fecha || f.fecha < filtroDesde)) return false;
      if (filtroHasta && (!f.fecha || f.fecha > filtroHasta)) return false;
      if (!q) return true;
      return [f.concepto, f.nombre, f.nit, f.numeroDocumento].some(v => (v || "").toLowerCase().includes(q));
    });
    return ordenarPorFechaDesc(filtradas);
  }, [facturas, busqueda, filtroDesde, filtroHasta]);

  const totalFacturasFiltradas = useMemo(
    () => facturasFiltradas.reduce((a, f) => a + (Number(f.monto) || 0), 0),
    [facturasFiltradas]
  );

  // ── Saldo de Caja (siempre sobre TODAS las facturas y abonos, no sobre lo que muestre la lista) ──
  const saldoCaja = useMemo(() => {
    const totalAbonos   = abonos.reduce((a, x) => a + (Number(x.monto) || 0), 0);
    const totalFacturas = resumenFacturas.reduce((a, x) => a + (Number(x.monto) || 0), 0);
    return { totalAbonos, totalFacturas, saldo: totalAbonos - totalFacturas };
  }, [abonos, resumenFacturas]);

  // ── Saldo que quedó en caja después de cada movimiento (historial corrido) ──
  // Mismo criterio que Análisis: por fecha, y dentro del mismo día los abonos
  // entran antes que los gastos; entre movimientos del mismo tipo y día manda
  // el orden en que se registraron (id). Si faltan datos no se muestra (no se inventa).
  const { saldoTrasFactura, saldoTrasAbono } = useMemo(() => {
    const porFactura = new Map(), porAbono = new Map();
    if (!saldoConfiable) return { saldoTrasFactura: porFactura, saldoTrasAbono: porAbono };
    const movs = [
      ...abonos.map(a => ({ fecha: a.fecha || "", orden: 0, id: a.id, delta: Number(a.monto) || 0 })),
      ...resumenFacturas.map(f => ({ fecha: f.fecha || "", orden: 1, id: f.id, delta: -(Number(f.monto) || 0), factura: true })),
    ].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.orden - b.orden || a.id - b.id);
    let saldo = 0;
    movs.forEach(m => { saldo += m.delta; (m.factura ? porFactura : porAbono).set(m.id, saldo); });
    return { saldoTrasFactura: porFactura, saldoTrasAbono: porAbono };
  }, [abonos, resumenFacturas, saldoConfiable]);

  // ── Lista de Facturas con los abonos (reembolsos) intercalados ──
  // Entran los abonos del mismo periodo que se está viendo: el rango elegido,
  // o desde la factura más vieja mostrada; con búsqueda, los que coincidan.
  const filasFacturas = useMemo(() => {
    if (!facturasFiltradas.length) return [];
    const q = busqueda.trim().toLowerCase();
    const masVieja = facturasFiltradas.reduce((min, f) => (f.fecha && (!min || f.fecha < min) ? f.fecha : min), "");
    const desde = filtroDesde || masVieja;
    const abonosVisibles = abonos.filter(a => {
      if (!a.fecha) return false;
      if (desde && a.fecha < desde) return false;
      if (filtroHasta && a.fecha > filtroHasta) return false;
      if (q && ![a.concepto, a.obs, "abono", "reembolso"].some(v => (v || "").toLowerCase().includes(q))) return false;
      return true;
    });
    return [
      ...facturasFiltradas.map(f => ({ tipo: "factura", orden: 1, item: f })),
      ...abonosVisibles.map(a => ({ tipo: "abono", orden: 0, item: a })),
    ].sort((a, b) => (b.item.fecha || "").localeCompare(a.item.fecha || "") || b.orden - a.orden || b.item.id - a.item.id);
  }, [facturasFiltradas, abonos, busqueda, filtroDesde, filtroHasta]);

  // ══════════════ ABONOS: lista / detalle ══════════════
  const [abonoSel, setAbonoSel]         = useState(null); // null = lista | "new" | id
  const [abonoForm, setAbonoForm]       = useState(abonoVacio);
  const [guardandoAbono, setGuardandoAbono] = useState(false);
  const [guardadoOkAbono, setGuardadoOkAbono] = useState(false);
  const [errorAbono, setErrorAbono]     = useState("");
  const [busquedaAbono, setBusquedaAbono] = useState("");

  const setCampoAbono = (campo, valor) => setAbonoForm(f => ({ ...f, [campo]: valor }));

  const nuevoAbono = () => {
    setAbonoForm(abonoVacio());
    setAbonoSel("new");
    setErrorAbono("");
  };
  const abrirAbono = (a) => {
    setAbonoForm({ ...abonoVacio(), ...a });
    setAbonoSel(a.id);
    setErrorAbono("");
  };
  const volverListaAbonos = () => {
    setAbonoSel(null);
    setAbonoForm(abonoVacio());
  };

  const guardarAbonoForm = async () => {
    setErrorAbono("");
    if (!abonoForm.concepto.trim()) { setErrorAbono("Falta el motivo del abono."); return; }
    if (!abonoForm.monto) { setErrorAbono("Falta el monto del abono."); return; }
    setGuardandoAbono(true);
    const esNuevo = abonoSel === "new";
    const ok = await guardarAbono(
      { ...abonoForm, registradoPor: abonoForm.registradoPor || nombreUsuarioSesion() },
      esNuevo ? null : abonoSel
    );
    setGuardandoAbono(false);
    if (ok) {
      setGuardadoOkAbono(true);
      setTimeout(() => setGuardadoOkAbono(false), 2000);
      if (esNuevo) volverListaAbonos();
    } else {
      setErrorAbono("No se pudo guardar el abono. Revisa tu conexión e intenta de nuevo.");
    }
  };

  const eliminarAbonoForm = (a) => {
    if (window.confirm(`¿Eliminar el abono "${a.concepto || a.id}"? Esta acción no se puede deshacer.`)) {
      eliminarAbono(a.id);
      if (abonoSel === a.id) volverListaAbonos();
    }
  };

  const abonosFiltrados = useMemo(() => {
    const q = busquedaAbono.trim().toLowerCase();
    const filtrados = abonos.filter(a => !q || (a.concepto || "").toLowerCase().includes(q));
    return ordenarPorFechaDesc(filtrados);
  }, [abonos, busquedaAbono]);

  // ══════════════ TERCEROS: lista / detalle ══════════════
  const [tercerSel, setTercerSel]           = useState(null); // null = lista | "new" | id
  const [tercerForm, setTercerForm]         = useState(terceroVacio);
  const [guardandoTercero, setGuardandoTercero] = useState(false);
  const [guardadoOkTercero, setGuardadoOkTercero] = useState(false);
  const [errorTercero, setErrorTercero]     = useState("");
  const [busquedaTercero, setBusquedaTercero] = useState("");

  const setCampoTercero = (campo, valor) => setTercerForm(f => ({ ...f, [campo]: valor }));

  const nuevoTercero = () => {
    setTercerForm(terceroVacio());
    setTercerSel("new");
    setErrorTercero("");
  };
  const abrirTercero = (t) => {
    setTercerForm({ ...terceroVacio(), ...t });
    setTercerSel(t.id);
    setErrorTercero("");
  };
  const volverListaTerceros = () => {
    setTercerSel(null);
    setTercerForm(terceroVacio());
  };

  const guardarTerceroForm = async () => {
    setErrorTercero("");
    if (!tercerForm.nombre.trim()) { setErrorTercero("Falta el nombre."); return; }
    setGuardandoTercero(true);
    const esNuevo = tercerSel === "new";
    const { ok } = await guardarTercero(
      { ...tercerForm, registradoPor: tercerForm.registradoPor || nombreUsuarioSesion() },
      esNuevo ? null : tercerSel
    );
    setGuardandoTercero(false);
    if (ok) {
      setGuardadoOkTercero(true);
      setTimeout(() => setGuardadoOkTercero(false), 2000);
      if (esNuevo) volverListaTerceros();
    } else {
      setErrorTercero("No se pudo guardar. Revisa tu conexión e intenta de nuevo.");
    }
  };

  const eliminarTerceroForm = (t) => {
    if (window.confirm(`¿Eliminar a "${t.nombre || t.id}"? Esta acción no se puede deshacer.`)) {
      eliminarTercero(t.id);
      if (tercerSel === t.id) volverListaTerceros();
    }
  };

  // Crea un Tercero por cada nombre distinto que ya aparece en las facturas
  // guardadas — para poblar el catálogo con lo que ya se venía registrando
  // como texto libre, sin tener que volver a escribirlo a mano.
  const [importandoTerceros, setImportandoTerceros] = useState(false);
  const importarTercerosDesdeFacturas = async () => {
    setImportandoTerceros(true);
    const existentes = new Set(terceros.map(t => t.nombre.trim().toLowerCase()));
    const nuevos = new Map();
    resumenFacturas.forEach(f => {
      const nombre = (f.nombre || "").trim();
      if (!nombre) return;
      const key = nombre.toLowerCase();
      if (existentes.has(key) || nuevos.has(key)) return;
      nuevos.set(key, { nombre, nit: f.nit || "" });
    });
    let creados = 0;
    for (const { nombre, nit } of nuevos.values()) {
      const { ok } = await guardarTercero({
        nombre, nit, tipo: "Persona", telefono: "",
        obs: "Importado automáticamente desde facturas existentes.",
        registradoPor: nombreUsuarioSesion(),
      }, null);
      if (ok) creados++;
    }
    setImportandoTerceros(false);
    alert(creados > 0
      ? `Se crearon ${creados} tercero(s) nuevo(s) a partir de las facturas ya guardadas.`
      : "No había proveedores nuevos por importar — ya estaban todos en Terceros.");
  };

  // Tercero seleccionado tal como está en la base (no en el formulario en
  // edición) — para mostrar y togglear "activo" sin depender del guardado.
  const tercerActual = tercerSel && tercerSel !== "new" ? terceros.find(t => t.id === tercerSel) : null;

  const tercerosFiltrados = useMemo(() => {
    const q = busquedaTercero.trim().toLowerCase();
    const filtrados = terceros.filter(t => !q || [t.nombre, t.nit, t.telefono].some(v => (v || "").toLowerCase().includes(q)));
    return [...filtrados].sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [terceros, busquedaTercero]);

  if (loading || loadingTerceros) return <LimonLoader texto="Cargando Caja Menor" />;

  return (
    <div>
      {/* ── Saldo de Caja ── */}
      {errorCarga && (
        <div style={{ fontSize: 12, color: "#ff8a8a", background: "rgba(255,80,80,0.08)", border: "1px solid rgba(255,80,80,0.3)", borderRadius: 8, padding: "8px 12px", marginBottom: 10, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span>{saldoConfiable ? "No se pudo cargar completa la lista de facturas" : "No se pudieron cargar todos los datos — el saldo puede estar incompleto"} ({errorCarga}).</span>
          <button onClick={recargar} style={btnSecundario}>↻ Reintentar</button>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: m ? "1fr 1fr" : "repeat(3,1fr)", gap: 10, marginBottom: 16 }}>
        <div style={{ ...cardS, textAlign: "center" }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: "#00C9A7" }}>{fmtCOP(saldoCaja.totalAbonos)}</div>
          <div style={{ fontSize: 9, color: "rgba(255,255,255,0.45)" }}>↓ Total Abonos</div>
        </div>
        <div style={{ ...cardS, textAlign: "center" }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: "#F9A826" }}>{fmtCOP(saldoCaja.totalFacturas)}</div>
          <div style={{ fontSize: 9, color: "rgba(255,255,255,0.45)" }}>↑ Total Gastado</div>
        </div>
        <div style={{ ...cardS, textAlign: "center" }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: saldoCaja.saldo >= 0 ? "#00C9A7" : "#FF6B6B" }}>{fmtCOP(saldoCaja.saldo)}</div>
          <div style={{ fontSize: 9, color: "rgba(255,255,255,0.45)" }}>💰 Saldo de Caja</div>
        </div>
      </div>

      {/* ── Tab strip ── */}
      <div style={{ display: "flex", gap: 4, overflowX: "auto", marginBottom: 16, paddingBottom: 2 }}>
        {TAB_CM.map((t, i) => (
          <button key={i} onClick={() => setTabCM(i)} style={{
            background: tabCM === i ? "rgba(249,168,38,0.15)" : "rgba(255,255,255,0.04)",
            border: `1px solid ${tabCM === i ? "#F9A82690" : "rgba(255,255,255,0.07)"}`,
            borderTop: `2px solid ${tabCM === i ? "#F9A826" : "transparent"}`,
            borderRadius: 8, padding: "8px 13px", cursor: "pointer",
            color: tabCM === i ? "#F9A826" : "rgba(255,255,255,0.42)",
            fontWeight: 700, fontSize: 12, whiteSpace: "nowrap", flexShrink: 0,
            fontFamily: "inherit",
          }}>{t}</button>
        ))}
      </div>

      {/* ═══ TAB 0 — FACTURAS ═══ */}
      {tabCM === 0 && (
        facturaSel === null ? (
          /* ── Lista maestra ── */
          <div style={cardS}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "white" }}>🧾 Facturas de Caja Menor</div>
              <button onClick={nuevaFactura} style={btnPrimario(false, false)}>+ Nueva Factura</button>
            </div>
            <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
              <input value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="🔍 Buscar por concepto, nombre, NIT o N° de documento..." style={{ ...inp, flex: "1 1 200px", minWidth: 160 }} />
              <div style={{ flex: m ? "1 1 45%" : "0 1 150px" }}>
                <div style={lbl}>Desde</div>
                <input type="date" style={inp} value={filtroDesde} onChange={e => setFiltroDesde(e.target.value)} />
              </div>
              <div style={{ flex: m ? "1 1 45%" : "0 1 150px" }}>
                <div style={lbl}>Hasta</div>
                <input type="date" style={inp} value={filtroHasta} onChange={e => setFiltroHasta(e.target.value)} />
              </div>
              {!(filtroDesde || filtroHasta || busqueda.trim()) && (
                <div style={{ flex: m ? "1 1 100%" : "0 1 130px" }}>
                  <div style={lbl}>Ver últimas</div>
                  <CustomSelect value={limiteFacturas} onChange={e => setLimiteFacturas(e.target.value)} style={inp}>
                    <option value="15">15</option>
                    <option value="30">30</option>
                    <option value="50">50</option>
                    <option value="100">100</option>
                  </CustomSelect>
                </div>
              )}
              {(filtroDesde || filtroHasta) && (
                <button onClick={() => { setFiltroDesde(""); setFiltroHasta(""); }} style={{ ...btnSecundario, height: m ? 44 : 32 }}>✕ Limpiar</button>
              )}
            </div>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", marginBottom: 8 }}>
              {refrescando ? "Cargando… " : ""}{busqueda.trim() ? "Resultados de la búsqueda (hasta 50)." : filtroDesde || filtroHasta ? "Mostrando el rango de fechas elegido." : `Mostrando las últimas ${limiteFacturas} facturas — busca o elige un rango de fechas para ver más. El saldo de arriba incluye todas.`}
            </div>
            {facturasFiltradas.length === 0 ? (
              <div style={{ fontSize: 12, color: "rgba(255,255,255,0.4)", padding: "12px 0" }}>
                {refrescando ? "Cargando…" : (busqueda.trim() || filtroDesde || filtroHasta ? "Ninguna factura coincide con lo buscado." : "Sin facturas registradas todavía.")}
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ color: "rgba(255,255,255,0.45)", textAlign: "left" }}>
                      <th style={{ padding: "6px" }}>Fecha</th><th style={{ padding: "6px" }}>Nombre</th>
                      <th style={{ padding: "6px" }}>Concepto</th>
                      <th style={{ padding: "6px" }}>Foto</th>
                      <th style={{ padding: "6px" }}>Valor</th>
                      <th style={{ padding: "6px" }} title="Lo que quedó en caja después de este movimiento">Saldo</th>
                      <th style={{ padding: "6px" }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filasFacturas.map(({ tipo, item }) => {
                      const saldoMapa = tipo === "abono" ? saldoTrasAbono : saldoTrasFactura;
                      const celdaSaldo = (
                        <td style={{ padding: "6px", fontWeight: 600, whiteSpace: "nowrap", color: !saldoMapa.has(item.id) ? "rgba(255,255,255,0.4)" : saldoMapa.get(item.id) < 0 ? "#FF6B6B" : "rgba(255,255,255,0.85)" }}>
                          {saldoMapa.has(item.id) ? fmtCOP(saldoMapa.get(item.id)) : "—"}
                        </td>
                      );
                      if (tipo === "abono") {
                        const a = item;
                        const abrir = () => { setTabCM(1); abrirAbono(a); };
                        return (
                          <tr key={`a-${a.id}`} style={{ borderTop: "1px solid rgba(255,255,255,0.06)", background: "rgba(0,201,167,0.07)", cursor: "pointer" }} onClick={abrir}>
                            <td style={{ padding: "6px", whiteSpace: "nowrap" }}>{fmtFechaCorta(a.fecha)}</td>
                            <td style={{ padding: "6px", color: "#00C9A7", fontWeight: 700 }}>💵 Abono / Reembolso</td>
                            <td style={{ padding: "6px" }}>{a.concepto || "—"}</td>
                            <td style={{ padding: "6px", textAlign: "center" }}>—</td>
                            <td style={{ padding: "6px", fontWeight: 700, color: "#00C9A7", whiteSpace: "nowrap" }}>+ {fmtCOP(a.monto)}</td>
                            {celdaSaldo}
                            <td style={{ padding: "6px", whiteSpace: "nowrap" }} onClick={e => e.stopPropagation()}>
                              <button onClick={abrir} style={btnTablaEditar}>Ver en Abonos</button>
                            </td>
                          </tr>
                        );
                      }
                      const f = item;
                      return (
                      <tr key={f.id} style={{ borderTop: "1px solid rgba(255,255,255,0.06)", cursor: "pointer" }} onClick={() => abrirFactura(f)}>
                        <td style={{ padding: "6px", whiteSpace: "nowrap" }}>{fmtFechaCorta(f.fecha)}</td>
                        <td style={{ padding: "6px", color: "white", fontWeight: 600 }}>{f.nombre || "—"}</td>
                        <td style={{ padding: "6px" }}>{f.concepto || "—"}{f.categoria && <div style={{ fontSize: 10, color: "rgba(255,255,255,0.4)", marginTop: 2 }}>{categoriaPorId(f.categoria).icon} {categoriaPorId(f.categoria).label}</div>}</td>
                        <td style={{ padding: "6px", textAlign: "center" }}>{f.tieneFotos ? "📷" : "—"}</td>
                        <td style={{ padding: "6px", fontWeight: 700, color: "#F9A826" }}>{fmtCOP(f.monto)}</td>
                        {celdaSaldo}
                        <td style={{ padding: "6px", whiteSpace: "nowrap" }} onClick={e => e.stopPropagation()}>
                          <button onClick={() => abrirFactura(f)} style={btnTablaEditar}>Editar</button>
                          {f.tieneFotos && <button onClick={() => verImagenFactura(f)} disabled={cargandoImagenId === f.id} style={btnTablaEditar}>{cargandoImagenId === f.id ? "Cargando…" : "👁 Imagen"}</button>}
                          <button onClick={() => eliminar(f)} style={btnTablaEliminar}>Eliminar</button>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr style={{ borderTop: "2px solid rgba(255,255,255,0.12)" }}>
                      <td colSpan={4} style={{ padding: "8px 6px", fontWeight: 700, color: "rgba(255,255,255,0.6)" }}>Total de las {facturasFiltradas.length} facturas mostradas</td>
                      <td style={{ padding: "8px 6px", fontWeight: 800, color: "#F9A826" }}>{fmtCOP(totalFacturasFiltradas)}</td>
                      <td></td><td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* ── Detalle / formulario ── */
          <div style={cardS}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "white" }}>
                🧾 {facturaSel === "new" ? "Nueva factura" : `Factura #${facturaSel}`}
              </div>
              <button onClick={volverLista} style={btnSecundario}>← Volver a la lista</button>
            </div>

            <datalist id="cm-nits">
              {[...proveedoresPorNit.keys()].map(n => <option key={n} value={n} />)}
            </datalist>

            <div style={{ display: "grid", gridTemplateColumns: camposCols, gap: 10, marginBottom: 14 }}>
              <div style={campoBox}><div style={lbl}>Fecha</div><input type="date" style={inp} value={form.fecha} onChange={e => setCampo("fecha", e.target.value)} /></div>
              <div style={campoBox}><div style={lbl}>Tipo de documento</div>
                <CustomSelect value={form.tipoDocumento} onChange={e => setCampo("tipoDocumento", e.target.value)} style={inp}>
                  {TIPOS_DOCUMENTO.map(t => <option key={t} value={t}>{t}</option>)}
                </CustomSelect>
              </div>
              <div style={campoBox}><div style={lbl}>N° de documento</div><input style={inp} value={form.numeroDocumento} onChange={e => setCampo("numeroDocumento", e.target.value)} placeholder="Ej: 4521" /></div>
              <div style={campoBox}><div style={lbl}>NIT o Cédula</div><input list="cm-nits" style={inp} value={form.nit} onChange={e => onNitChange(e.target.value)} placeholder="Ej: 900123456-1" /></div>
              <div style={campoBox}>
                <div style={lbl}>Nombre</div>
                <ComboTerceros
                  value={form.nombre}
                  onChangeText={onNombreChange}
                  onPick={t => setForm(f => ({ ...f, nombre: t.nombre, nit: t.nit || f.nit }))}
                  opciones={tercerosActivosOrdenados}
                  placeholder="Nombre o razón social"
                  inputStyle={inp}
                />
              </div>
              <div style={campoBox}><div style={lbl}>Concepto</div><input style={inp} value={form.concepto} onChange={e => onConceptoChange(e.target.value)} placeholder="Ej: Almuerzo, repuestos..." /></div>
              <div style={campoBox}><div style={lbl}>Categoría{form.categoria && !categoriaManual ? " (sugerida)" : ""}</div>
                <CustomSelect value={form.categoria} onChange={e => { setCategoriaManual(true); setCampo("categoria", e.target.value); }} style={inp}>
                  <option value="">Sin categoría</option>
                  {CATEGORIAS_CM.map(c => <option key={c.id} value={c.id}>{c.icon} {c.label}</option>)}
                </CustomSelect>
              </div>
              <div style={campoBox}><div style={lbl}>Valor total (COP)</div><input type="number" style={inp} value={form.monto} onChange={e => setCampo("monto", e.target.value)} placeholder="0" /></div>
            </div>

            {form.nombre.trim() && !tercerCoincideExacto && (
              <div
                onClick={() => setGuardarComoTercero(v => !v)}
                style={{
                  display: "flex", alignItems: "center", gap: 9, cursor: "pointer", userSelect: "none",
                  background: guardarComoTercero ? "rgba(0,201,167,0.1)" : "rgba(255,255,255,0.03)",
                  border: `1px solid ${guardarComoTercero ? "rgba(0,201,167,0.35)" : "rgba(255,255,255,0.1)"}`,
                  borderRadius: 8, padding: "9px 12px", marginBottom: 14,
                }}
              >
                <div style={{
                  width: 17, height: 17, borderRadius: 5, flexShrink: 0,
                  background: guardarComoTercero ? "#00C9A7" : "transparent",
                  border: `2px solid ${guardarComoTercero ? "#00C9A7" : "rgba(255,255,255,0.3)"}`,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 11, color: "#0b1a16", fontWeight: 900,
                }}>{guardarComoTercero ? "✓" : ""}</div>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: guardarComoTercero ? "#00C9A7" : "rgba(255,255,255,0.65)" }}>
                  Guardar "{form.nombre.trim()}" también como tercero nuevo (nombre + NIT/cédula)
                </span>
              </div>
            )}

            <div style={{ marginBottom: 14 }}>
              <div style={lbl}>Observaciones</div>
              <textarea style={{ ...inp, minHeight: m ? 70 : 56, resize: "vertical", fontFamily: "inherit" }} value={form.obs} onChange={e => setCampo("obs", e.target.value)} placeholder="Notas sobre esta factura..." />
            </div>

            <div style={{ fontSize: 11, fontWeight: 700, color: "rgba(255,255,255,0.5)", marginBottom: 6 }}>Fotos de la factura {form.fotos?.length > 0 && `(${form.fotos.length})`}</div>
            <div style={{ display: "flex", gap: 12, alignItems: "flex-start", marginBottom: 14, flexWrap: "wrap" }}>
              {form.fotos?.length > 0 && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {form.fotos.map((url, idx) => (
                    <div key={idx} style={{ position: "relative" }}>
                      <img src={url} alt={`Factura ${idx + 1}`} onClick={() => verImagen(url)} style={{ width: 100, height: 100, objectFit: "cover", borderRadius: 8, border: "1px solid rgba(255,255,255,0.12)", cursor: "pointer" }} />
                      <button onClick={() => quitarFoto(idx)} title="Quitar esta foto" style={{ position: "absolute", top: -6, right: -6, width: 22, height: 22, borderRadius: "50%", background: "#FF6B6B", border: "2px solid rgba(20,20,20,0.9)", color: "white", fontSize: 12, lineHeight: "18px", cursor: "pointer", padding: 0 }}>✕</button>
                    </div>
                  ))}
                </div>
              )}
              {estadoFotos === "cargando" && (
                <div style={{ fontSize: 12, color: "rgba(255,255,255,0.5)", padding: "8px 0" }}>Cargando fotos…</div>
              )}
              {estadoFotos === "error" && (
                <div style={{ fontSize: 12, color: "#FF6B6B", padding: "8px 0" }}>
                  No se pudieron cargar las fotos (siguen guardadas).{" "}
                  <button onClick={() => traerFotosDe(facturaSel)} style={btnTablaEditar}>Reintentar</button>
                </div>
              )}
              {fotosListas && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <label style={{ ...btnSecundario, display: "inline-block", cursor: subiendoFoto ? "wait" : "pointer", opacity: subiendoFoto ? 0.6 : 1 }}>
                    {subiendoFoto ? "Procesando..." : "📷 Tomar foto"}
                    <input type="file" accept="image/*" capture="environment" onChange={onFotosSeleccionadas} disabled={subiendoFoto} style={{ display: "none" }} />
                  </label>
                  <label style={{ ...btnSecundario, display: "inline-block", cursor: subiendoFoto ? "wait" : "pointer", opacity: subiendoFoto ? 0.6 : 1 }}>
                    {subiendoFoto ? "Procesando..." : "+ Agregar imagen nueva"}
                    <input type="file" accept="image/*" multiple onChange={onFotosSeleccionadas} disabled={subiendoFoto} style={{ display: "none" }} />
                  </label>
                </div>
              )}
            </div>

            {errorGuardado && (
              <div style={{ background: "rgba(255,107,107,0.1)", border: "1px solid rgba(255,107,107,0.3)", borderRadius: 8, padding: "10px 12px", marginBottom: 12, fontSize: 12, color: "#FF6B6B" }}>
                ⚠️ {errorGuardado}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
              {facturaSel !== "new" ? (
                <button onClick={() => eliminar({ id: facturaSel, concepto: form.concepto })} style={btnTablaEliminar}>Eliminar factura</button>
              ) : <span />}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button onClick={() => guardar(true)} disabled={guardando} style={btnSecundario}>
                  {guardando ? "Guardando..." : "➕ Guardar y crear otra"}
                </button>
                <button onClick={() => guardar(false)} disabled={guardando} style={btnPrimario(guardadoOk, guardando)}>
                  {guardadoOk ? "✓ Guardado" : guardando ? "Guardando..." : "Guardar Factura"}
                </button>
              </div>
            </div>
          </div>
        )
      )}

      {/* ═══ TAB 1 — ABONOS ═══ */}
      {tabCM === 1 && (
        abonoSel === null ? (
          /* ── Lista maestra ── */
          <div style={cardS}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "white" }}>💵 Abonos a Caja Menor</div>
              <button onClick={nuevoAbono} style={btnPrimario(false, false)}>+ Nuevo Abono</button>
            </div>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", marginBottom: 10 }}>Recargas o reembolsos que la empresa hace a la caja — dinero que entra al fondo, distinto de las facturas.</div>
            <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
              <input value={busquedaAbono} onChange={e => setBusquedaAbono(e.target.value)} placeholder="🔍 Buscar por motivo..." style={{ ...inp, flex: 1, minWidth: 160 }} />
            </div>
            {abonosFiltrados.length === 0 ? (
              <div style={{ fontSize: 12, color: "rgba(255,255,255,0.4)", padding: "12px 0" }}>Sin abonos registrados todavía.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ color: "rgba(255,255,255,0.45)", textAlign: "left" }}>
                      <th style={{ padding: "6px" }}>Fecha</th><th style={{ padding: "6px" }}>Motivo</th>
                      <th style={{ padding: "6px" }}>Registrado por</th>
                      <th style={{ padding: "6px" }}>Monto</th><th style={{ padding: "6px" }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {abonosFiltrados.map(a => (
                      <tr key={a.id} style={{ borderTop: "1px solid rgba(255,255,255,0.06)", cursor: "pointer" }} onClick={() => abrirAbono(a)}>
                        <td style={{ padding: "6px", whiteSpace: "nowrap" }}>{fmtFechaCorta(a.fecha)}</td>
                        <td style={{ padding: "6px", color: "white", fontWeight: 600 }}>{a.concepto || "—"}</td>
                        <td style={{ padding: "6px" }}>{a.registradoPor || "—"}</td>
                        <td style={{ padding: "6px", fontWeight: 700, color: "#00C9A7" }}>{fmtCOP(a.monto)}</td>
                        <td style={{ padding: "6px", whiteSpace: "nowrap" }} onClick={e => e.stopPropagation()}>
                          <button onClick={() => abrirAbono(a)} style={btnTablaEditar}>Editar</button>
                          <button onClick={() => eliminarAbonoForm(a)} style={btnTablaEliminar}>Eliminar</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ borderTop: "2px solid rgba(255,255,255,0.12)" }}>
                      <td colSpan={3} style={{ padding: "8px 6px", fontWeight: 700, color: "rgba(255,255,255,0.6)" }}>Total ({abonosFiltrados.length})</td>
                      <td style={{ padding: "8px 6px", fontWeight: 800, color: "#00C9A7" }}>{fmtCOP(abonosFiltrados.reduce((a, x) => a + (Number(x.monto) || 0), 0))}</td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* ── Detalle / formulario ── */
          <div style={cardS}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "white" }}>
                💵 {abonoSel === "new" ? "Nuevo abono" : `Abono #${abonoSel}`}
              </div>
              <button onClick={volverListaAbonos} style={btnSecundario}>← Volver a la lista</button>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: camposCols, gap: 10, marginBottom: 14 }}>
              <div style={campoBox}><div style={lbl}>Fecha</div><input type="date" style={inp} value={abonoForm.fecha} onChange={e => setCampoAbono("fecha", e.target.value)} /></div>
              <div style={campoBox}><div style={lbl}>Motivo</div><input style={inp} value={abonoForm.concepto} onChange={e => setCampoAbono("concepto", e.target.value)} placeholder="Ej: Reembolso mensual" /></div>
              <div style={campoBox}><div style={lbl}>Monto (COP)</div><input type="number" style={inp} value={abonoForm.monto} onChange={e => setCampoAbono("monto", e.target.value)} placeholder="0" /></div>
            </div>

            <div style={{ marginBottom: 14 }}>
              <div style={lbl}>Observaciones</div>
              <textarea style={{ ...inp, minHeight: m ? 70 : 56, resize: "vertical", fontFamily: "inherit" }} value={abonoForm.obs} onChange={e => setCampoAbono("obs", e.target.value)} placeholder="Notas sobre este abono..." />
            </div>

            {errorAbono && (
              <div style={{ background: "rgba(255,107,107,0.1)", border: "1px solid rgba(255,107,107,0.3)", borderRadius: 8, padding: "10px 12px", marginBottom: 12, fontSize: 12, color: "#FF6B6B" }}>
                ⚠️ {errorAbono}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
              {abonoSel !== "new" ? (
                <button onClick={() => eliminarAbonoForm({ id: abonoSel, concepto: abonoForm.concepto })} style={btnTablaEliminar}>Eliminar abono</button>
              ) : <span />}
              <button onClick={guardarAbonoForm} disabled={guardandoAbono} style={btnPrimario(guardadoOkAbono, guardandoAbono)}>
                {guardadoOkAbono ? "✓ Guardado" : guardandoAbono ? "Guardando..." : "Guardar Abono"}
              </button>
            </div>
          </div>
        )
      )}

      {/* ═══ TAB 2 — TERCEROS ═══ */}
      {tabCM === 2 && (
        tercerSel === null ? (
          /* ── Lista maestra ── */
          <div style={cardS}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "white" }}>🏢 Terceros — personas y empresas</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button onClick={importarTercerosDesdeFacturas} disabled={importandoTerceros} style={btnSecundario}>
                  {importandoTerceros ? "Importando..." : "📥 Crear desde facturas"}
                </button>
                <button onClick={nuevoTercero} style={btnPrimario(false, false)}>+ Nuevo tercero</button>
              </div>
            </div>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", marginBottom: 10 }}>Catálogo de proveedores y beneficiarios — cada uno se puede editar, y aparecen sugeridos al registrar una factura. "Crear desde facturas" arma un tercero por cada nombre distinto que ya tienes guardado en facturas anteriores.</div>
            <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
              <input value={busquedaTercero} onChange={e => setBusquedaTercero(e.target.value)} placeholder="🔍 Buscar por nombre, NIT o teléfono..." style={{ ...inp, flex: 1, minWidth: 160 }} />
            </div>
            {tercerosFiltrados.length === 0 ? (
              <div style={{ fontSize: 12, color: "rgba(255,255,255,0.4)", padding: "12px 0" }}>Sin terceros registrados todavía.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ color: "rgba(255,255,255,0.45)", textAlign: "left" }}>
                      <th style={{ padding: "6px" }}>Nombre</th><th style={{ padding: "6px" }}>Tipo</th>
                      <th style={{ padding: "6px" }}>NIT/Cédula</th><th style={{ padding: "6px" }}>Teléfono</th>
                      <th style={{ padding: "6px" }}>Estado</th><th style={{ padding: "6px" }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {tercerosFiltrados.map(t => (
                      <tr key={t.id} style={{ borderTop: "1px solid rgba(255,255,255,0.06)", cursor: "pointer", opacity: t.activo ? 1 : 0.5 }} onClick={() => abrirTercero(t)}>
                        <td style={{ padding: "6px", color: "white", fontWeight: 600 }}>{t.nombre || "—"}</td>
                        <td style={{ padding: "6px" }}>{t.tipo}</td>
                        <td style={{ padding: "6px" }}>{t.nit || "—"}</td>
                        <td style={{ padding: "6px" }}>{t.telefono || "—"}</td>
                        <td style={{ padding: "6px", color: t.activo ? "#00C9A7" : "rgba(255,255,255,0.4)", fontWeight: 700 }}>{t.activo ? "Activo" : "Inactivo"}</td>
                        <td style={{ padding: "6px", whiteSpace: "nowrap" }} onClick={e => e.stopPropagation()}>
                          <button onClick={() => abrirTercero(t)} style={btnTablaEditar}>Editar</button>
                          <button onClick={() => eliminarTerceroForm(t)} style={btnTablaEliminar}>Eliminar</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* ── Detalle / formulario ── */
          <div style={cardS}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "white" }}>
                🏢 {tercerSel === "new" ? "Nuevo tercero" : `Editando: ${tercerForm.nombre || tercerSel}`}
              </div>
              <button onClick={volverListaTerceros} style={btnSecundario}>← Volver a la lista</button>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: camposCols, gap: 10, marginBottom: 14 }}>
              <div style={campoBox}><div style={lbl}>Nombre / Razón social</div><input style={inp} value={tercerForm.nombre} onChange={e => setCampoTercero("nombre", e.target.value)} placeholder="Nombre o empresa" /></div>
              <div style={campoBox}><div style={lbl}>Tipo</div>
                <CustomSelect value={tercerForm.tipo} onChange={e => setCampoTercero("tipo", e.target.value)} style={inp}>
                  <option value="Persona">Persona</option>
                  <option value="Empresa">Empresa</option>
                </CustomSelect>
              </div>
              <div style={campoBox}><div style={lbl}>NIT / Cédula</div><input style={inp} value={tercerForm.nit} onChange={e => setCampoTercero("nit", e.target.value)} placeholder="Documento" /></div>
              <div style={campoBox}><div style={lbl}>Teléfono</div><input style={inp} value={tercerForm.telefono} onChange={e => setCampoTercero("telefono", e.target.value)} placeholder="Número de contacto" /></div>
            </div>

            {tercerActual && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", background: tercerActual.activo ? "rgba(0,201,167,0.08)" : "rgba(255,107,107,0.08)", border: `1px solid ${tercerActual.activo ? "rgba(0,201,167,0.3)" : "rgba(255,107,107,0.3)"}`, borderRadius: 8, padding: "9px 12px", marginBottom: 14 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: tercerActual.activo ? "#00C9A7" : "#FF6B6B" }}>
                  {tercerActual.activo ? "✓ Activo — aparece sugerido al registrar facturas" : "✕ Inactivo — ya no aparece sugerido"}
                </span>
                <button onClick={() => toggleActivo(tercerActual.id, !tercerActual.activo)} style={btnSecundario}>
                  {tercerActual.activo ? "Desactivar" : "Reactivar"}
                </button>
              </div>
            )}

            <div style={{ marginBottom: 14 }}>
              <div style={lbl}>Observaciones</div>
              <textarea style={{ ...inp, minHeight: m ? 70 : 56, resize: "vertical", fontFamily: "inherit" }} value={tercerForm.obs} onChange={e => setCampoTercero("obs", e.target.value)} placeholder="Notas sobre este tercero..." />
            </div>

            {errorTercero && (
              <div style={{ background: "rgba(255,107,107,0.1)", border: "1px solid rgba(255,107,107,0.3)", borderRadius: 8, padding: "10px 12px", marginBottom: 12, fontSize: 12, color: "#FF6B6B" }}>
                ⚠️ {errorTercero}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
              {tercerSel !== "new" ? (
                <button onClick={() => eliminarTerceroForm({ id: tercerSel, nombre: tercerForm.nombre })} style={btnTablaEliminar}>Eliminar tercero</button>
              ) : <span />}
              <button onClick={guardarTerceroForm} disabled={guardandoTercero} style={btnPrimario(guardadoOkTercero, guardandoTercero)}>
                {guardadoOkTercero ? "✓ Guardado" : guardandoTercero ? "Guardando..." : "Guardar Tercero"}
              </button>
            </div>
          </div>
        )
      )}

      {/* ═══ TAB 3 — ANÁLISIS ═══ */}
      {tabCM === 3 && (
        <CajaMenorAnalisis m={m} abonos={abonos} resumenFacturas={resumenFacturas} asignarCategorias={asignarCategorias} cardS={cardS} inp={inp} />
      )}

      {/* ═══ TAB 4 — REEMBOLSO ═══ */}
      {tabCM === 4 && (
        <CajaMenorReembolso m={m} abonos={abonos} resumenFacturas={resumenFacturas} cargarFacturasRango={cargarFacturasRango} cardS={cardS} inp={inp} lbl={lbl} />
      )}

      {/* ── Visor de imagen ampliada ── */}
      {imagenAmpliada && (
        <div onClick={() => setImagenAmpliada(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.85)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: 20, cursor: "zoom-out" }}>
          <img src={imagenAmpliada} alt="Factura ampliada" style={{ maxWidth: "100%", maxHeight: "100%", borderRadius: 8, boxShadow: "0 12px 40px rgba(0,0,0,0.6)" }} />
          <button onClick={() => setImagenAmpliada(null)} style={{ position: "absolute", top: 20, right: 20, background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.25)", borderRadius: 8, color: "white", fontSize: 20, width: 36, height: 36, cursor: "pointer" }}>✕</button>
        </div>
      )}
    </div>
  );
}
