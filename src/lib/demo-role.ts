// Roles del club. Desde el lanzamiento solo quedan tres: Admin, Bodeguero
// y Socio. Los roles antiguos (presidente, vicepresidente, tesorero,
// secretario) siguen pudiendo aparecer en la base de datos hasta que se
// aplique la migración 0031, así que se normalizan aquí:
//   presidente / vicepresidente / tesorero -> admin
//   secretario                             -> socio

export const CLUB_ROLES = ["admin", "bodeguero", "socio"] as const;
export type ClubRole = (typeof CLUB_ROLES)[number];

export const CLUB_ROLE_LABELS: Record<ClubRole, string> = {
  admin: "Admin",
  bodeguero: "Bodeguero",
  socio: "Socio",
};

const LEGACY_ROLE_MAP: Record<string, ClubRole> = {
  presidente: "admin",
  vicepresidente: "admin",
  tesorero: "admin",
  secretario: "socio",
};

export function normalizeRole(value: string | null | undefined): ClubRole {
  if (!value) return "socio";
  if ((CLUB_ROLES as readonly string[]).includes(value)) return value as ClubRole;
  return LEGACY_ROLE_MAP[value] ?? "socio";
}

export function roleLabel(value: string | null | undefined): string {
  return CLUB_ROLE_LABELS[normalizeRole(value)];
}

// Admin puede activar "Ver como socio" para comprobar qué ve un socio. Solo es
// un filtro visual: el resto de cuentas siempre ven su rol real.
export const DEMO_ROLE_COOKIE = "demo_role";

export function isClubRole(value: string | undefined): value is ClubRole {
  return !!value && (CLUB_ROLES as readonly string[]).includes(value);
}

type NavItem = { href: string; label: string };

// Menú por rol. Las secciones "extra" (calendario, votaciones, fichaje,
// documentación, auditoría) están en pausa para el lanzamiento: ver
// src/lib/features.ts.
export const NAV_BY_ROLE: Record<ClubRole, NavItem[]> = {
  admin: [
    { href: "/consumos", label: "Consumiciones" },
    { href: "/tesoreria", label: "Tesorería" },
    { href: "/inventario", label: "Inventario" },
    { href: "/socios", label: "Socios" },
    { href: "/incidencias", label: "Incidencias" },
    { href: "/perfil", label: "Mi perfil" },
  ],
  bodeguero: [
    { href: "/consumos", label: "Consumiciones" },
    { href: "/tesoreria", label: "Mi cuenta" },
    { href: "/inventario", label: "Inventario" },
    { href: "/incidencias", label: "Incidencias" },
    { href: "/perfil", label: "Mi perfil" },
  ],
  socio: [
    { href: "/consumos", label: "Consumiciones" },
    { href: "/tesoreria", label: "Mi cuenta" },
    { href: "/incidencias", label: "Incidencias" },
    { href: "/perfil", label: "Mi perfil" },
  ],
};

// Gestión que solo usa un admin de vez en cuando (alta de socios, PIN,
// cuentas): fuera del menú para que la app quede en lo básico, pero
// accesible desde el Panel.
export const ADMIN_TOOLS: NavItem[] = [
  { href: "/socios", label: "Socios: altas y PIN" },
  { href: "/usuarios", label: "Cuentas de acceso" },
  { href: "/tablet", label: "Vista tablet" },
];
