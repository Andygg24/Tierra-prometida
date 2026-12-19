import { useEffect, useState } from "react";
import { supabase } from "../supabase.js";

// Aviso en rojo cuando el sincronizador del huellero (PC de BioTime) lleva
// más de LIMITE_MIN minutos sin actualizar. Revisa cada minuto.
const LIMITE_MIN = 10;

export default function AvisoHuellero({ onVer }) {
  const [disps, setDisps] = useState([]);
  const [ahora, setAhora] = useState(() => Date.now());

  useEffect(() => {
    let vivo = true;
    const cargar = async () => {
      const { data, error } = await supabase.from("huellero_dispositivos").select("sn,modelo,ultima_sync");
      if (!vivo) return;
      if (!error) setDisps(data || []);
      setAhora(Date.now());
    };
    cargar();
    const t = setInterval(cargar, 60000);
    return () => { vivo = false; clearInterval(t); };
  }, []);

  const atrasados = disps
    .map(d => ({ ...d, min: d.ultima_sync ? Math.round((ahora - new Date(d.ultima_sync).getTime()) / 60000) : null }))
    .filter(d => d.min === null || d.min > LIMITE_MIN);
  if (!atrasados.length) return null;

  const tiempo = (m) => m === null ? "nunca se ha sincronizado"
    : m < 120 ? `lleva ${m} min sin sincronizar`
    : m < 2880 ? `lleva ${Math.floor(m / 60)} h sin sincronizar`
    : `lleva ${Math.floor(m / 1440)} días sin sincronizar`;

  return (
    <div role="alert" style={{ background:"rgba(239,68,68,0.14)", border:"1px solid #ef4444", borderRadius:10, padding:"10px 14px", marginBottom:12, color:"#fecaca", fontSize:12, lineHeight:1.5 }}>
      <div style={{ fontWeight:800, color:"#f87171", fontSize:13 }}>
        🔴 El huellero no está llegando a Jarvis — {atrasados.map(d => `${d.modelo || "huellero"} ${tiempo(d.min)}`).join(" · ")}
      </div>
      Las marcaciones no se pierden (quedan guardadas en BioTime y se suben solas al volver), pero mientras tanto Jarvis no ve quién entra o sale.
      Revisa que el <b>PC de BioTime</b> esté encendido y con internet, y que en su Programador de tareas siga corriendo <b>"Jarvis Huellero"</b> (registro en <code>C:\JarvisHuellero\sync.log</code>).
      {onVer && <button onClick={onVer} style={{ marginLeft:8, background:"rgba(239,68,68,0.25)", border:"1px solid #ef4444", borderRadius:7, color:"#fecaca", fontSize:11, fontWeight:700, padding:"3px 10px", cursor:"pointer" }}>Ver huellero</button>}
    </div>
  );
}
