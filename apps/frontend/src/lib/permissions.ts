// Control de acceso del frontend por roles: que paginas ve cada uno (PAGES) y
// que acciones puede ejecutar (ACTIONS). Solo ajusta la UI; decide el backend.
import type { Role } from "./store";

/** Página del dashboard con su ruta, etiqueta, icono y los roles que pueden acceder. */
export interface PageAccess {
  path: string;
  label: string;
  icon: string;
  roles: Role[];
}

/** Catálogo de páginas del dashboard con los roles autorizados en cada una. */
export const PAGES: PageAccess[] = [
  {
    path: "/dashboard",
    label: "Resumen",
    icon: "LayoutDashboard",
    roles: ["SUPER_ADMIN", "OWNER", "ADMIN", "PROFESSIONAL"],
  },
  {
    path: "/dashboard/appointments",
    label: "Agenda",
    icon: "Calendar",
    roles: ["OWNER", "ADMIN", "PROFESSIONAL", "RECEPTIONIST"],
  },
  {
    path: "/dashboard/services",
    label: "Servicios",
    icon: "Scissors",
    roles: ["OWNER", "ADMIN", "PROFESSIONAL", "RECEPTIONIST"],
  },
  {
    path: "/dashboard/professionals",
    label: "Equipo",
    icon: "Users",
    roles: ["OWNER", "ADMIN", "PROFESSIONAL"],
  },
  {
    path: "/dashboard/blocked-slots",
    label: "Bloqueos",
    icon: "CalendarOff",
    roles: ["OWNER", "ADMIN"],
  },
  {
    path: "/dashboard/categories",
    label: "Categorías de equipo",
    icon: "Tag",
    roles: ["SUPER_ADMIN", "OWNER", "ADMIN"],
  },
  {
    path: "/dashboard/service-categories",
    label: "Categorías de servicio",
    icon: "LayoutGrid",
    roles: ["SUPER_ADMIN", "OWNER", "ADMIN"],
  },
  {
    path: "/dashboard/staff",
    label: "Cuentas",
    icon: "UserCog",
    roles: ["SUPER_ADMIN", "OWNER", "ADMIN"],
  },
  {
    path: "/dashboard/clients",
    label: "Clientes",
    icon: "UserCircle",
    roles: ["OWNER", "ADMIN", "RECEPTIONIST"],
  },
  {
    path: "/dashboard/payments",
    label: "Pagos",
    icon: "DollarSign",
    roles: ["OWNER", "ADMIN", "RECEPTIONIST"],
  },
  {
    path: "/dashboard/cash-register",
    label: "Caja",
    icon: "Wallet",
    roles: ["OWNER", "ADMIN", "RECEPTIONIST"],
  },
  {
    // Recepción las consulta, descarga y emite desde un cobro; cambiarles el
    // estado es de dueño y administrador, como en el backend.
    path: "/dashboard/invoices",
    label: "Facturas",
    icon: "Receipt",
    roles: ["OWNER", "ADMIN", "RECEPTIONIST"],
  },
  {
    path: "/dashboard/analytics",
    label: "Reportes",
    icon: "BarChart3",
    roles: ["SUPER_ADMIN", "OWNER", "ADMIN"],
  },
  {
    path: "/dashboard/client",
    label: "Mi Panel",
    icon: "Calendar",
    roles: ["CLIENT"],
  },
  {
    path: "/dashboard/client/appointments",
    label: "Mis Citas",
    icon: "Scissors",
    roles: ["CLIENT"],
  },
  {
    path: "/dashboard/client/invoices",
    label: "Mis Facturas",
    icon: "Receipt",
    roles: ["CLIENT"],
  },
  {
    path: "/dashboard/client/profile",
    label: "Mi Perfil",
    icon: "UserCircle",
    roles: ["CLIENT"],
  },
  {
    path: "/dashboard/onboarding",
    label: "Crear mi negocio",
    icon: "Store",
    roles: ["CLIENT"],
  },
  {
    // El escaparate publico; la ficha del negocio se edita en
    // /dashboard/marketplace.
    path: "/marketplace",
    label: "Buscar negocios",
    icon: "Search",
    roles: ["CLIENT"],
  },
  {
    path: "/dashboard/marketplace",
    label: "Marketplace",
    icon: "Megaphone",
    roles: ["OWNER", "ADMIN"],
  },
  {
    path: "/dashboard/notifications",
    label: "Notificaciones",
    icon: "Bell",
    roles: ["SUPER_ADMIN", "OWNER", "ADMIN", "PROFESSIONAL", "CLIENT"],
  },
  {
    path: "/dashboard/settings",
    label: "Configuración",
    icon: "Settings",
    roles: ["SUPER_ADMIN", "OWNER", "ADMIN", "PROFESSIONAL"],
  },
];

/** Acciones sensibles y los roles autorizados a ejecutarlas (usado por canDo). */
export const ACTIONS = {
  services_create: ["OWNER", "ADMIN"],
  services_edit: ["OWNER", "ADMIN"],
  services_delete: ["OWNER", "ADMIN"],
  professionals_create: ["OWNER", "ADMIN"],
  professionals_edit: ["OWNER", "ADMIN"],
  professionals_delete: ["OWNER", "ADMIN"],
  // El backend restringe los bloqueos a OWNER y ADMIN (@Roles del controlador).
  blocked_slots_create: ["OWNER", "ADMIN"],
  blocked_slots_delete: ["OWNER", "ADMIN"],
  categories_create: ["OWNER", "ADMIN"],
  categories_edit: ["OWNER", "ADMIN"],
  categories_delete: ["OWNER", "ADMIN"],
  service_categories_create: ["OWNER", "ADMIN"],
  service_categories_edit: ["OWNER", "ADMIN"],
  service_categories_delete: ["OWNER", "ADMIN"],
  clients_create: ["OWNER", "ADMIN", "RECEPTIONIST"],
  clients_edit: ["OWNER", "ADMIN", "RECEPTIONIST"],
  // Como la supresión de datos: es irreversible y mezcla dos historiales,
  // incluida la ficha de alergias.
  clients_merge: ["OWNER", "ADMIN"],
  appointments_create: ["OWNER", "ADMIN", "RECEPTIONIST"],
  appointments_confirm: ["OWNER", "ADMIN", "PROFESSIONAL", "RECEPTIONIST"],
  appointments_cancel: ["OWNER", "ADMIN", "RECEPTIONIST"],
  appointments_reschedule: ["OWNER", "ADMIN", "RECEPTIONIST"],
  payments_create: ["OWNER", "ADMIN", "RECEPTIONIST"],
  payments_edit: ["OWNER", "ADMIN"],
  // Devolver, no anular: un cobro completado no admite cambio de estado en el
  // servicio, así que la devolución es la única forma de deshacerlo.
  payments_refund: ["OWNER", "ADMIN"],
  invoices_create: ["OWNER", "ADMIN", "RECEPTIONIST"],
  invoices_status: ["OWNER", "ADMIN"],
  cash_register_open: ["OWNER", "ADMIN", "RECEPTIONIST"],
  cash_register_close: ["OWNER", "ADMIN", "RECEPTIONIST"],
  marketplace_edit: ["OWNER", "ADMIN"],
  staff_create: ["OWNER", "ADMIN", "SUPER_ADMIN"],
  staff_edit: ["OWNER", "ADMIN", "SUPER_ADMIN"],
  staff_deactivate: ["OWNER", "ADMIN", "SUPER_ADMIN"],
  staff_reset_password: ["OWNER", "ADMIN", "SUPER_ADMIN"],
  reviews_respond: ["OWNER", "ADMIN"],
  business_hours_edit: ["OWNER", "ADMIN"],
  business_edit: ["OWNER", "ADMIN"],
  billing_edit: ["OWNER"],
} as const;

/**
 * Indica si `ruta` cae dentro de la página `path`: ella misma o algo debajo, por
 * segmentos completos (/dashboard/client no contiene /dashboard/clients).
 * `/dashboard` solo se contiene a sí misma, porque todo cuelga de ella.
 */
function contiene(path: string, ruta: string): boolean {
  if (path === "/dashboard") return ruta === "/dashboard";
  return ruta === path || ruta.startsWith(`${path}/`);
}

/**
 * De las páginas dadas, la que corresponde a `ruta`: la más específica que la
 * contenga, de modo que en /dashboard/client/appointments se marca «Mis Citas»
 * y no también «Mi Panel». `null` si ninguna la contiene.
 */
export function paginaActiva(
  paths: readonly string[],
  ruta: string
): string | null {
  return (
    [...paths]
      .sort((a, b) => b.length - a.length)
      .find((path) => contiene(path, ruta)) ?? null
  );
}

/** Indica si el rol puede acceder a una ruta (gana el prefijo más específico de PAGES). */
export function canAccess(role: Role | null, path: string): boolean {
  if (!role) return false;
  const activa = paginaActiva(
    PAGES.map((p) => p.path),
    path
  );
  const page = PAGES.find((p) => p.path === activa);
  if (!page) return false;
  return page.roles.includes(role);
}

/** Indica si el rol está autorizado a ejecutar una acción concreta de {@link ACTIONS}. */
export function canDo(
  role: Role | null,
  action: keyof typeof ACTIONS
): boolean {
  if (!role) return false;
  return (
    (ACTIONS[action] as readonly Role[] | undefined)?.includes(role) ?? false
  );
}

/** Devuelve las páginas visibles para el rol (para construir el menú lateral). */
export function getPagesForRole(role: Role | null): PageAccess[] {
  if (!role) return [];
  return PAGES.filter((p) => p.roles.includes(role));
}

/** Ruta a la que redirigir tras el login: la primera página disponible para el rol. */
export function getDefaultPath(role: Role | null): string {
  const pages = getPagesForRole(role);
  return pages.length > 0 ? pages[0].path : "/dashboard";
}
