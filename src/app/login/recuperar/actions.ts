"use server";

import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

// "He olvidado mi contraseña". Solo se manda el email a cuentas que ya
// han hecho su primer inicio de sesión y cambiado la contraseña
// provisional (must_change_password = false). Una cuenta recién creada
// por un admin que nunca ha entrado no puede usarlo: para esa, el admin
// le restablece la contraseña desde Cuentas de acceso.
//
// La respuesta es siempre la misma, exista o no la cuenta, para que nadie
// pueda usar este formulario para averiguar qué emails están dados de alta.
export async function requestPasswordReset(formData: FormData): Promise<{ ok: true } | { error: string }> {
  const email = ((formData.get("email") as string) ?? "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    return { error: "Escribe tu email." };
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("id, must_change_password")
    .ilike("email", email)
    .maybeSingle();

  if (profile && profile.must_change_password === false) {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    const proto = h.get("x-forwarded-proto") ?? "https";
    const origin = `${proto}://${host}`;

    // Cliente con cookies: con PKCE, Supabase guarda aquí el verificador
    // que luego usa /auth/callback para canjear el enlace del email.
    const supabase = await createClient();
    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${origin}/auth/callback?next=/nueva-password`,
    });
  }

  return { ok: true };
}
