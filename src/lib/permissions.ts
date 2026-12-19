// Matriz de permisos de la interfaz. Desde el lanzamiento solo hay tres
// roles: admin (acceso total), bodeguero (bodega/carta) y socio.
//
// La aplicación real vive en las políticas RLS de supabase/migrations.
// Los roles antiguos (presidente, vicepresidente, tesorero) se convierten
// en admin con la migración 0031, y todas las políticas ya incluían a
// admin, así que la RLS sigue cuadrando con esta matriz.

import type { ClubRole } from "./demo-role";
import { ACCOUNT_MANAGE_ROLES } from "./account-auth";
import { EXPORT_ROLES } from "./export-auth";

export { ACCOUNT_MANAGE_ROLES, EXPORT_ROLES };

export const MONEY_VIEW_ROLES: ClubRole[] = ["admin"];
export const MONEY_EDIT_ROLES: ClubRole[] = ["admin"];

export const INVENTORY_VIEW_ROLES: ClubRole[] = ["admin"];
export const INVENTORY_EDIT_ROLES: ClubRole[] = ["admin", "bodeguero"];
export const RESTOCK_ROLES = INVENTORY_EDIT_ROLES;
export const INVENTORY_COUNT_ROLES = INVENTORY_EDIT_ROLES;

export const MENU_MANAGE_ROLES: ClubRole[] = ["admin", "bodeguero"];
export const FULL_HISTORY_ROLES = MONEY_VIEW_ROLES;

export const VOTE_CREATE_ROLES: ClubRole[] = ["admin"];
export const VOTE_MANAGE_ROLES: ClubRole[] = ["admin", "bodeguero"];

export const INCIDENCIAS_RESOLVE_ROLES: ClubRole[] = ["admin", "bodeguero"];
export const FICHAJE_HISTORY_ROLES: ClubRole[] = ["admin"];

export const DOCUMENTS_GENERAL_MANAGE_ROLES: ClubRole[] = ["admin"];
export const DOCUMENTS_PRIVATE_ROLES: ClubRole[] = ["admin"];

export const MEMBER_MANAGE_ROLES: ClubRole[] = ACCOUNT_MANAGE_ROLES;
export const GUEST_MANAGE_ROLES = MEMBER_MANAGE_ROLES;

export const CALENDAR_MANAGE_ROLES: ClubRole[] = ["admin"];

export const AUDIT_ROLES: ClubRole[] = ["admin"];
