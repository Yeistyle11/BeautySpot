// ─── Proxy ─────────────────────────────────────────────────────────

/** Tiempo máximo (ms) que el gateway espera la respuesta de un servicio antes de abortar. */
export const PROXY_TIMEOUT_MS = 10_000;

/**
 * Espera para una subida de archivo, que además de viajar se procesa al otro
 * lado (decodificar, girar, reducir y reencodar).
 */
export const PROXY_TIMEOUT_SUBIDA_MS = 30_000;

/**
 * Lo que el gateway resta a su propio tiempo límite al fijar el `x-deadline`
 * de la petición: lo que necesita para leer la respuesta y devolverla.
 */
export const PROXY_MARGEN_DEADLINE_MS = 500;

/**
 * Lo más que el gateway deja pasar en una petición multipart: la imagen más el
 * margen del propio formato. Lo que pase de ahí no llega a ningún servicio.
 */
export const MAXIMO_BYTES_SUBIDA = 6 * 1024 * 1024;

// ─── Límite de peticiones ─────────────────────────────────────────────────

/** Máximo de peticiones a rutas de autenticación por ventana (más estricto por seguridad). */
export const RATE_LIMIT_AUTH_REQUESTS = 5;
/** Máximo de peticiones a rutas generales por ventana. */
export const RATE_LIMIT_GENERAL_REQUESTS = 100;
/**
 * Máximo de reservas públicas por ventana. Un invitado reserva una vez y se va;
 * lo que este número corta es llenar la agenda de un salón con citas falsas,
 * que además dispara un correo por cada una.
 */
export const RATE_LIMIT_RESERVA_PUBLICA_REQUESTS = 5;
/**
 * Máximo de imágenes que una cuenta sube por ventana. Cada una se decodifica y
 * reencoda, que es lo más caro que hace el sistema por petición.
 */
export const RATE_LIMIT_SUBIDAS_REQUESTS = 30;
/** Duración (segundos) de la ventana deslizante del rate limiting. */
export const RATE_LIMIT_WINDOW_SECONDS = 60;

// ─── Imágenes ──────────────────────────────────────────────────────

/** Para qué se sube una imagen; decide quién puede subirla y a qué tamaño queda. */
export const PROPOSITOS_DE_IMAGEN = [
  "logo",
  "portada",
  "galeria",
  "historia",
  "profesional",
] as const;
export type PropositoDeImagen = (typeof PROPOSITOS_DE_IMAGEN)[number];

/** Peso máximo del archivo que se sube. */
export const MAXIMO_BYTES_IMAGEN = 5 * 1024 * 1024;

/** Tipos de archivo que se aceptan al subir una imagen. */
export const TIPOS_DE_IMAGEN = ["image/jpeg", "image/png", "image/webp"];

/** Fotos que caben en la galería de un escaparate. */
export const MAXIMO_IMAGENES_GALERIA = 24;

/** Prefijo con el que la app sirve las imágenes que se suben a ella. */
export const PREFIJO_DE_IMAGENES = "/media/";

// ─── Reglas de negocio ─────────────────────────────────────────────

/** Horas mínimas de antelación para cancelar o reagendar una cita sin coste. */
export const HORAS_MINIMAS_CANCELACION = 2;

/** Proporción del importe de la cita que se convierte en puntos de fidelidad. */
export const PROPORCION_PUNTOS_FIDELIDAD = 0.1;

/**
 * Lo que descuenta un punto al canjearlo, en la moneda del negocio; es el
 * inverso de `PROPORCION_PUNTOS_FIDELIDAD`.
 */
export const VALOR_DEL_PUNTO = 1;

/**
 * Colores con los que se puede pintar un nivel de fidelidad. La lista es
 * cerrada: el color acaba en una clase de Tailwind compilada.
 */
export const COLORES_DE_NIVEL = [
  "bronce",
  "plata",
  "oro",
  "cian",
  "morado",
  "verde",
  "rosa",
  "azul",
] as const;

export type ColorDeNivel = (typeof COLORES_DE_NIVEL)[number];

/** Escalón del programa de fidelidad: a partir de `min` puntos, el cliente es `label`. */
export interface NivelDeFidelidad {
  min: number;
  label: string;
  color: ColorDeNivel;
}

/** Niveles que ve un negocio que no ha configurado los suyos. */
export const NIVELES_FIDELIDAD_POR_DEFECTO: NivelDeFidelidad[] = [
  { min: 0, label: "Bronce", color: "bronce" },
  { min: 100, label: "Plata", color: "plata" },
  { min: 300, label: "Oro", color: "oro" },
  { min: 600, label: "Platino", color: "cian" },
  { min: 1000, label: "Diamante", color: "morado" },
];

/** Escalones que puede tener el programa, para que la pantalla no crezca sin fin. */
export const MAXIMO_NIVELES_FIDELIDAD = 8;

/**
 * Nivel alcanzado con esos puntos, o el mas bajo si no llega a ninguno. Da por
 * hecho que los niveles vienen ordenados de menos a mas.
 */
export function nivelDePuntos(
  puntos: number,
  niveles: NivelDeFidelidad[] = NIVELES_FIDELIDAD_POR_DEFECTO
): NivelDeFidelidad | null {
  let alcanzado: NivelDeFidelidad | null = null;
  for (const nivel of niveles) {
    if (puntos >= nivel.min) alcanzado = nivel;
  }
  return alcanzado ?? niveles[0] ?? null;
}

/** Siguiente nivel por alcanzar, o `null` si ya está en el más alto. */
export function siguienteNivel(
  puntos: number,
  niveles: NivelDeFidelidad[] = NIVELES_FIDELIDAD_POR_DEFECTO
): NivelDeFidelidad | null {
  return niveles.find((nivel) => puntos < nivel.min) ?? null;
}

/** IVA colombiano que se aplica al facturar. */
export const IVA = 0.19;

/**
 * Longitud máxima del texto de una búsqueda. Nadie escribe un nombre de salón
 * de cien caracteres, y sin tope el texto entero entra en el LIKE.
 */
export const LONGITUD_MAXIMA_BUSQUEDA = 100;

// ─── Validación de datos de contacto ───────────────────────────────

/**
 * Telefono aceptado: entre 7 y 20 digitos, con prefijo internacional y
 * separadores opcionales.
 */
export const PATRON_TELEFONO = /^\+?[\d][\d\s().-]{5,19}$/;

/** Mensaje único para el teléfono, para que todos los formularios digan lo mismo. */
export const MENSAJE_TELEFONO =
  "El teléfono debe tener entre 7 y 20 dígitos, con prefijo internacional opcional";

/** Horas que vale el enlace de confirmación de correo. */
export const HORAS_VERIFICACION_CORREO = 24;

/** Fallos de contraseña seguidos que bloquean la cuenta desde una IP. */
export const MAX_INTENTOS_FALLIDOS = 5;

/**
 * Fallos seguidos que bloquean una cuenta desde todas las IP. Es el tope de un
 * ataque repartido entre muchas; el de cada IP es `MAX_INTENTOS_FALLIDOS`.
 */
export const MAX_INTENTOS_FALLIDOS_CUENTA = 50;

/** Horas mínimas entre dos avisos de bloqueo al titular de una cuenta. */
export const HORAS_ENTRE_AVISOS_DE_BLOQUEO = 1;

/** Horas que vale el enlace con el que alguien del equipo elige su contraseña. */
export const HORAS_ALTA_DE_STAFF = 72;

/** Minutos que dura el primer bloqueo; los siguientes doblan la espera. */
export const BLOQUEO_BASE_MINUTOS = 15;

/** Tope de la espera, para que un bloqueo no se vuelva permanente. */
export const BLOQUEO_MAXIMO_MINUTOS = 24 * 60;

/** Longitud mínima de una contraseña. */
export const LONGITUD_MINIMA_CONTRASENA = 10;

/** Contraseña aceptada: al menos una minúscula, una mayúscula y un dígito. */
export const PATRON_CONTRASENA = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/;

/** Los requisitos de la contraseña, tal como se le muestran al usuario. */
export const REQUISITOS_DE_CONTRASENA = `Mínimo ${LONGITUD_MINIMA_CONTRASENA} caracteres, con mayúsculas, minúsculas y números`;

/** Mensaje único para la contraseña, para que todos los formularios digan lo mismo. */
export const MENSAJE_CONTRASENA =
  "La contraseña debe combinar mayúsculas, minúsculas y números";

/** Contrasenas descartadas por comunes, las primeras de un diccionario. */
export const CONTRASENAS_PROHIBIDAS = [
  "password",
  "contrasena",
  "contraseña",
  "12345678",
  "123456789",
  "1234567890",
  "qwertyuiop",
  "beautyspot",
  "administrador",
];

/**
 * Tipos de negocio que admite la plataforma: `etiqueta` nombra uno,
 * `categoria` nombra al conjunto en la portada e `icono`, su dibujo.
 */
export const TIPOS_DE_NEGOCIO = [
  {
    valor: "BARBERIA",
    etiqueta: "Barbería",
    categoria: "Barberías",
    icono: "scissors",
  },
  {
    valor: "SALON",
    etiqueta: "Salón de belleza",
    categoria: "Salones de belleza",
    icono: "mirror",
  },
  { valor: "SPA", etiqueta: "Spa", categoria: "Spas", icono: "spa" },
  {
    valor: "BELLEZA",
    etiqueta: "Centro estético",
    categoria: "Centros estéticos",
    icono: "sparkles",
  },
] as const;

/** Valores válidos de tipo de negocio, para validar lo que llega por la API. */
export const VALORES_TIPO_DE_NEGOCIO: string[] = TIPOS_DE_NEGOCIO.map(
  (t) => t.valor
);

// ─── Edición simultánea ───────────────────────────────────────────────────

/**
 * Código del 409 de una escritura condicional cuya fila cambió. El navegador lo
 * distingue del otro 409, el del dato que ya existe: uno se resuelve recargando
 * y el otro corrigiendo el formulario.
 */
export const CODIGO_EDICION_SIMULTANEA = "EDICION_SIMULTANEA";

// ─── Mensajes de validación ───────────────────────────────────────────────

/** Nombre de cada campo de la API, con su artículo, como se le dice al usuario. */
export const CAMPOS_EN_CASTELLANO: Record<string, string> = {
  active: "el estado",
  amount: "el importe",
  avatar: "la foto",
  birthDate: "la fecha de nacimiento",
  branchId: "la sede",
  businessId: "el negocio",
  categoryId: "la categoría",
  clientId: "el cliente",
  color: "el color",
  date: "la fecha",
  description: "la descripción",
  documento: "el documento",
  duration: "la duración",
  email: "el correo",
  endTime: "la hora de fin",
  from: "la fecha inicial",
  guestEmail: "el correo",
  guestName: "el nombre",
  guestPhone: "el teléfono",
  icon: "el icono",
  items: "las líneas",
  limit: "el tamaño de página",
  method: "el método de pago",
  name: "el nombre",
  nit: "el NIT",
  notes: "las notas",
  nota: "la nota",
  openingAmount: "el fondo de caja",
  openTime: "la hora de apertura",
  page: "la página",
  password: "la contraseña",
  phone: "el teléfono",
  photos: "las fotos",
  price: "el precio",
  professionalId: "el profesional",
  professionalIds: "los profesionales",
  rating: "la puntuación",
  razonSocial: "la razón social",
  reason: "el motivo",
  serie: "la serie",
  serviceId: "el servicio",
  serviceIds: "los servicios",
  slug: "la dirección del perfil",
  sortOrder: "el orden",
  startTime: "la hora de inicio",
  status: "el estado",
  tasaDeImpuesto: "el impuesto",
  tipo: "el tipo",
  to: "la fecha final",
  token: "el enlace",
  userId: "el usuario",
};

/** Cómo se le cuenta al usuario cada regla de class-validator. */
const REGLAS_DE_VALIDACION: Record<string, (campo: string) => string> = {
  arrayMaxSize: (campo) => `Revisa ${campo}: supera el máximo permitido`,
  arrayMinSize: (campo) => `Revisa ${campo}: no llega al mínimo permitido`,
  arrayNotEmpty: (campo) => `Falta indicar ${campo}`,
  isEmail: () => "El correo no tiene un formato válido",
  isNotEmpty: (campo) => `Falta indicar ${campo}`,
  isPositive: (campo) => `Revisa ${campo}: tiene que ser mayor que cero`,
  isUrl: (campo) => `Revisa ${campo}: no es una dirección web válida`,
  max: (campo) => `Revisa ${campo}: supera el máximo permitido`,
  maxLength: (campo) => `Revisa ${campo}: es más largo de lo permitido`,
  min: (campo) => `Revisa ${campo}: no llega al mínimo permitido`,
  minLength: (campo) => `Revisa ${campo}: es más corto de lo permitido`,
};

/** Frase para las reglas que solo dicen que el valor no encaja. */
const FORMATO_NO_VALIDO = (campo: string) =>
  `Revisa ${campo}: el formato no es válido`;

/** Marcas del inglés con el que class-validator redacta sus propios mensajes. */
const MENSAJE_SIN_REDACTAR =
  /\b(must be|must not be|must contain|must match|must have|must equal|should not be empty|each value in|is not a valid)\b/;

/** Nombre del campo tal como se le nombra al usuario. */
function campoEnCastellano(propiedad: string): string {
  return CAMPOS_EN_CASTELLANO[propiedad] ?? "este dato";
}

/**
 * Traduce al castellano el mensaje de una regla de validación incumplida, y
 * devuelve el original cuando el DTO ya lo redactó.
 */
export function mensajeDeValidacion(
  regla: string,
  propiedad: string,
  original: string
): string {
  if (!MENSAJE_SIN_REDACTAR.test(original)) return original;

  const campo = campoEnCastellano(propiedad);
  const frase = REGLAS_DE_VALIDACION[regla] ?? FORMATO_NO_VALIDO;
  return frase(campo);
}
