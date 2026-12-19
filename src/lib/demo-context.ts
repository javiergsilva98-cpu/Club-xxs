import { cache } from "react";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { DEMO_ROLE_COOKIE, normalizeRole, type ClubRole } from "@/lib/demo-role";

// Rol y ficha de socio REALES de la cuenta con sesión iniciada.
export const getSessionProfile = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { role: "socio" as ClubRole, memberId: null as string | null, userId: null as string | null };
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, member_id")
    .eq("id", user.id)
    .maybeSingle();
  return {
    role: normalizeRole(profile?.role),
    memberId: (profile?.member_id as string | null) ?? null,
    userId: user.id,
  };
});

export async function getRealRole(): Promise<ClubRole> {
  return (await getSessionProfile()).role;
}

// Rol con el que se pinta la interfaz: el real, salvo que un admin haya
// activado "Ver como socio" para hacer pruebas.
export async function getDemoRole(): Promise<ClubRole> {
  const real = await getRealRole();
  if (real !== "admin") return real;
  const value = (await cookies()).get(DEMO_ROLE_COOKIE)?.value;
  return value === "socio" ? "socio" : real;
}

// Socio en nombre del que se actúa: siempre la ficha propia de la cuenta.
export async function getDemoMemberIdCookie(): Promise<string | null> {
  return (await getSessionProfile()).memberId;
}
