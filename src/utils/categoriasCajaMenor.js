// Categorías de gasto de Caja Menor + sugerencia automática por palabras del
// concepto. La sugerencia es solo eso: el usuario la confirma o la cambia.
// Se guarda el `id` en caja_menor_facturas.categoria (texto).

export const CATEGORIAS_CM = [
  { id: "transporte",    label: "Transporte y domicilios",    icon: "🚕" },
  { id: "alimentacion",  label: "Alimentación",               icon: "🍽" },
  { id: "mantenimiento", label: "Mantenimiento y materiales", icon: "🔧" },
  { id: "insumos",       label: "Insumos de planta y aseo",   icon: "📦" },
  { id: "papeleria",     label: "Papelería y oficina",        icon: "🖊" },
  { id: "tramites",      label: "Trámites y certificados",    icon: "📜" },
  { id: "servicios",     label: "Servicios y tecnología",     icon: "💻" },
  { id: "personal",      label: "Personal de apoyo",          icon: "👷" },
  { id: "otros",         label: "Otros",                      icon: "•" },
];

export const SIN_CATEGORIA = { id: "", label: "Sin categoría", icon: "?" };

const POR_ID = new Map(CATEGORIAS_CM.map(c => [c.id, c]));
export const categoriaPorId = (id) => POR_ID.get(id) || SIN_CATEGORIA;

const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

// El orden importa: "transporte de materiales" es transporte, no materiales;
// "comida" gana sobre "compra de". Las palabras solo se anclan al inicio
// (sin límite al final) para que el singular encuentre el plural
// ("guante" → "guantes", "material" → "materiales").
const REGLAS = [
  ["transporte",    /\b(transporte|trasnporte|ransporte|indriver|taxi|domicili|domiciolio|peaje|flete|acarreo|llevar|recoger|recogio|traer)/],
  ["alimentacion",  /\b(comida|almuerzo|desayuno|cena|pizza|pollo|refrigerio|torta|mecato|agua(?!.*compresor)|esplenda|tinto|cafe)/],
  ["personal",      /\b(apoyo|jornal)/],
  ["tramites",      /\b(certificado|camara de comercio|antecedentes|diplomado|tramite|notaria)/],
  ["servicios",     /\b(servicio de ia|servicio ia|ia claude|claude|software|suscripcion|internet|sim card|plan de datos)/],
  ["papeleria",     /\b(lapicero|marcador|papeleria|usb|memoria|crayola|buzon|celular|impresion|fotocopia|resma|decoracion)/],
  ["insumos",       /\b(guante|bolsa|zuncho|grapa|cera\b|caja|etiqueta|patagonia|bandeja|limpieza|aseo|papelera|tapabocas|set filt|dispensador)/],
  ["mantenimiento", /\b(tuberia|tubo|repuesto|compresor|cortina|pintura|cemento|tablero|cable|canaleta|rodachina|lija|llave|manguera|filtro|estante|estanteria|estuco|soldadura|tapon|material|abanico|aragan|gato|pegante|boquilla|cono\b|senal|brocha|hembra|pasadora|llana|carreta|triturado|aditamento|multitoma)/],
];

export function sugerirCategoria(concepto) {
  const c = norm(concepto);
  if (!c.trim()) return "";
  for (const [id, re] of REGLAS) if (re.test(c)) return id;
  return "otros";
}
