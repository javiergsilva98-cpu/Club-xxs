import { createClient } from "@/lib/supabase/server";
import { normalizeRole, type ClubRole } from "@/lib/demo-role";

export const ACCOUNT_MANAGE_ROLES: ClubRole[] = ["admin"];

// Comprobación real (rol de la fila `profiles` del usuario autenticado),
// no el selector "Ver como": crear/gestionar cuentas de acceso es
// sensible. La usan tanto /usuarios como el alta de socios en /socios.
export async function assertCanManageAccounts(): Promise<string | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return "No has iniciado sesión.";
  }
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!profile || !ACCOUNT_MANAGE_ROLES.includes(normalizeRole(profile.role))) {
    return "No tienes permiso para gestionar cuentas.";
  }
  return null;
}
