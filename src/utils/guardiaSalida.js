// Aviso de "cambios sin guardar" al salir de una pantalla.
//
// Una pantalla con trabajo sin guardar (p.ej. el Packing List) registra una
// función que devuelve el mensaje a mostrar, o null si no hay nada pendiente.
// Quien navega fuera de ella (menú de módulos, pestañas, "← Volver", "Salir")
// llama a puedeSalir() antes de cambiar de vista.

let guardia = null;

export function setGuardiaSalida(fn) {
  guardia = fn;
}

export function puedeSalir() {
  const msg = guardia ? guardia() : null;
  return !msg || window.confirm(msg);
}
