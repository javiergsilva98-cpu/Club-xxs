import { createClient } from "@/lib/supabase/server";
import { normalizeRole, type ClubRole } from "@/lib/demo-role";

export const EXPORT_ROLES: ClubRole[] = ["admin"];

// Comprueba el rol real de `profiles`, no el selector "Ver como", porque
// exportar datos del club es sensible.
export async function assertCanExport(): Promise<string | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return "No has iniciado sesión.";
  }
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!profile || !EXPORT_ROLES.includes(normalizeRole(profile.role))) {
    return "No tienes permiso para exportar datos.";
  }
  return null;
}
