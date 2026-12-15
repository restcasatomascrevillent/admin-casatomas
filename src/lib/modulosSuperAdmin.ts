// ============================================================================
//  Módulos del Super Admin y quién ve cada módulo (15/12/2026)
// ----------------------------------------------------------------------------
//  Petición del dueño: «En control panel que se pueda elegir qué módulos
//  aparecen en el admin, en el superadmin o se añadan más módulos».
//
//  Control del Panel ya tenía un interruptor por módulo del Admin Panel para
//  el equipo (`lib/modulosPanel.ts`). Ahora además:
//    · cada módulo del Admin Panel tiene un segundo interruptor: si lo ve el
//      super admin en SU menú del Admin Panel;
//    · los módulos del Super Admin (este catálogo) salen también en Control del
//      Panel, con un interruptor para que salgan o no en el menú del Super Admin.
//
//  Ocultar de tu menú no cierra la página: un super admin la sigue abriendo
//  con su dirección (no es un permiso, es orden del menú). Al equipo nunca se
//  le enseñan los módulos del Super Admin (SuperAdminRoute).
//
//  Dónde se guarda: en la misma tabla `admin_feature_toggles`, con la clave
//  `superadmin:<clave>` (sin fila, visible). Así no hace falta SQL: la tabla ya
//  deja leer a todos y escribir solo al super admin.
//
//  Una página nueva del Super Admin → añadirla aquí (`modulosSuperAdmin.test.ts`
//  falla si una ruta /super-admin de App.tsx no tiene módulo ni motivo).
// ============================================================================
import {
  Activity,
  Bot,
  FileBarChart2,
  FileSearch,
  LayoutDashboard,
  MapPin,
  Phone,
  ScrollText,
  Server,
  ShoppingCart,
  Star,
  Ticket,
  Users,
  Wallet,
} from "lucide-react";
import { matchPath } from "react-router-dom";
import type { IconoModulo } from "@/lib/modulosPanel";
import type { SectionKey } from "@/hooks/useUserRole";

/** Prefijo de la clave en `admin_feature_toggles` de «lo ve el super admin en su menú». */
export const PREFIJO_VISTA_SUPER_ADMIN = "superadmin:";

/** Clave de `admin_feature_toggles` que dice si el super admin ve ese módulo en su menú. */
export const claveVistaSuperAdmin = (clave: string) => `${PREFIJO_VISTA_SUPER_ADMIN}${clave}`;

/** Prefijo de la clave en `admin_feature_toggles` de «el super admin se lo ha dado al equipo». */
export const PREFIJO_DADO_AL_EQUIPO = "equipo:";

/** Clave de `admin_feature_toggles` que dice si un módulo del Super Admin se ha dado al equipo. */
export const claveDadoAlEquipo = (clave: string) => `${PREFIJO_DADO_AL_EQUIPO}${clave}`;

/** Grupos del menú del Super Admin, en su orden. «mas» es el desplegable «Más módulos» de abajo. */
export const GRUPOS_SUPER_ADMIN = [
  { id: "administracion", titulo: "Administración" },
  { id: "costes", titulo: "Costes" },
  { id: "web", titulo: "Web y clientes" },
  { id: "mas", titulo: "Más módulos" },
] as const;
export type GrupoSuperAdmin = (typeof GRUPOS_SUPER_ADMIN)[number]["id"];

export interface ModuloSuperAdmin {
  /** Clave propia (no choca con las del Admin Panel: «sa_usuarios» ≠ «usuarios»). */
  clave: string;
  nombre: string;
  /** Una línea para Control del Panel. */
  descripcion: string;
  /** Dirección del menú. */
  url: string;
  icono: IconoModulo;
  grupo: GrupoSuperAdmin;
  /** ¿Se puede quitar del menú? Control del Panel, no (es donde se vuelve a poner). */
  ocultable: boolean;
  motivoSiempreVisible?: string;
  /**
   * «Dar al equipo» (15/12/2026, el dueño eligió dejarlo preparado sin activar en ninguno): un módulo con
   * `equipo` se puede dar al equipo desde Control del Panel y sale en su menú del Admin Panel, a quien tenga
   * el permiso `seccion`, en `ruta`. Para preparar uno hace falta, ANTES de rellenar esto:
   *   1. la sección en `SECTIONS` (useUserRole) para darla en Usuarios;
   *   2. SQL: abrir sus tablas y funciones a `can_read_section(auth.uid(), '<seccion>')` (hoy son solo del
   *      super admin) y lo mismo en sus funciones de servidor;
   *   3. la ruta en App.tsx con `pagina(<Página />, "<seccion>")` y la página sin el marco del Super Admin.
   * Sin `equipo`, Control del Panel enseña «Dar al equipo» apagado y bloqueado, con el porqué.
   */
  equipo?: { seccion: SectionKey; ruta: string };
}

/**
 * Menú del Super Admin (orden del 2026-11-03; Gestor Gasto volvió a «Costes» el 2026-11-17). Abajo, en
 * «Más módulos», Ecommerce, Asistente Tel., Espacios y Bot Web.
 */
export const MODULOS_SUPER_ADMIN: readonly ModuloSuperAdmin[] = [
  {
    clave: "control_panel",
    nombre: "Control del Panel",
    descripcion: "Qué módulos ve el equipo y cuáles ves tú en cada menú (esta página).",
    url: "/super-admin",
    icono: LayoutDashboard,
    grupo: "administracion",
    ocultable: false,
    motivoSiempreVisible: "Desde aquí se vuelven a poner los módulos que quites.",
  },
  {
    clave: "sa_usuarios",
    nombre: "Usuarios",
    descripcion: "Alta de usuarios, tipos de usuario y permisos por sección.",
    url: "/super-admin/usuarios",
    icono: Users,
    grupo: "administracion",
    ocultable: true,
  },
  {
    clave: "auditoria",
    nombre: "Auditoría",
    descripcion: "Quién cambió qué en el panel, con opción de deshacer.",
    url: "/super-admin/auditoria",
    icono: ScrollText,
    grupo: "administracion",
    ocultable: true,
  },
  {
    clave: "informes",
    nombre: "Informes",
    descripcion: "Todos los informes del panel en un sitio.",
    url: "/super-admin/informes",
    icono: FileBarChart2,
    grupo: "administracion",
    ocultable: true,
  },
  {
    clave: "tickets",
    nombre: "Tickets",
    descripcion: "Peticiones de los usuarios del panel, analizadas por la IA.",
    url: "/super-admin/tickets",
    icono: Ticket,
    grupo: "administracion",
    ocultable: true,
  },
  {
    clave: "gestor_gasto",
    nombre: "Gestor Gasto",
    descripcion: "Gastos del restaurante por categoría y mes.",
    url: "/super-admin/gestor-gasto",
    icono: Wallet,
    grupo: "costes",
    ocultable: true,
  },
  {
    clave: "servicios",
    nombre: "Servicios",
    descripcion: "Servicios contratados y sus costes (incluida la IA).",
    url: "/super-admin/servicios",
    icono: Server,
    grupo: "costes",
    ocultable: true,
  },
  {
    clave: "trafico_web",
    nombre: "Tráfico web",
    descripcion: "Visitas y comportamiento de la web.",
    url: "/super-admin/trafico-web",
    icono: Activity,
    grupo: "web",
    ocultable: true,
  },
  {
    clave: "logs",
    nombre: "Logs",
    descripcion: "Actividad de la web, errores e incidencias.",
    url: "/super-admin/logs",
    icono: FileSearch,
    grupo: "web",
    ocultable: true,
  },
  {
    clave: "resenas",
    nombre: "Reseñas Google",
    descripcion: "Reseñas de Google y sus respuestas.",
    url: "/super-admin/resenas",
    icono: Star,
    grupo: "web",
    ocultable: true,
  },
  {
    clave: "ecommerce",
    nombre: "Ecommerce",
    descripcion: "Ventas online.",
    url: "/super-admin/ecommerce",
    icono: ShoppingCart,
    grupo: "mas",
    ocultable: true,
  },
  {
    clave: "asistente_telefonico",
    nombre: "Asistente Tel.",
    descripcion: "Asistente telefónico de reservas.",
    url: "/super-admin/asistente-telefonico",
    icono: Phone,
    grupo: "mas",
    ocultable: true,
  },
  {
    clave: "espacios",
    nombre: "Espacios",
    descripcion: "Salas y espacios para eventos.",
    url: "/super-admin/espacios",
    icono: MapPin,
    grupo: "mas",
    ocultable: true,
  },
  {
    clave: "bot_web",
    nombre: "Bot Web",
    descripcion: "Chat de la web: respuestas y conversaciones.",
    url: "/super-admin/bot-web",
    icono: Bot,
    grupo: "mas",
    ocultable: true,
  },
];

/** Rutas /super-admin de App.tsx que no son una entrada del menú, con el motivo. */
export const RUTAS_SUPER_ADMIN_FUERA_DEL_MENU: Readonly<Record<string, string>> = {
  "/super-admin/login": "Inicio de sesión del Super Admin.",
  "/super-admin/costes": "Redirección antigua a Servicios › Costes.",
  "/super-admin/plantillas-email": "Redirección antigua a Reservas › Configuración › Plantillas.",
};

/** ¿Sale el módulo del Super Admin en su menú? Los que no se pueden ocultar, siempre. */
export const moduloSuperAdminVisible = (modulo: ModuloSuperAdmin, isEnabled: (clave: string) => boolean): boolean =>
  !modulo.ocultable || isEnabled(claveVistaSuperAdmin(modulo.clave));

type FilaToggle = { section_key: string; enabled: boolean };

/**
 * ¿Está dado al equipo? Al revés que los demás interruptores, sin fila NO (nunca se abre nada al equipo
 * por defecto), y solo si el módulo está preparado (`equipo`).
 */
export const moduloDadoAlEquipo = (modulo: ModuloSuperAdmin, filas: ReadonlyArray<FilaToggle>): boolean =>
  !!modulo.equipo && filas.some((f) => f.section_key === claveDadoAlEquipo(modulo.clave) && f.enabled === true);

/** Módulos del Super Admin preparados para el equipo (los que pueden salir en el menú del Admin Panel). */
export const MODULOS_SUPER_ADMIN_PARA_EQUIPO: readonly ModuloSuperAdmin[] = MODULOS_SUPER_ADMIN.filter((m) => !!m.equipo);

/** Módulo del Super Admin cuya ruta para el equipo es esta dirección (o undefined). */
export function moduloSuperAdminDeRutaEquipo(pathname: string): ModuloSuperAdmin | undefined {
  const limpia = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return MODULOS_SUPER_ADMIN_PARA_EQUIPO.find((m) => !!m.equipo && !!matchPath({ path: m.equipo.ruta, end: true }, limpia));
}
