import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const nextParam = searchParams.get("next") ?? "/";
  // Solo rutas propias (evita redirigir a otra web con "//dominio").
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/";

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      // Enlace caducado, ya usado o abierto en otro navegador.
      return NextResponse.redirect(`${origin}/login?error=enlace`);
    }
  }

  return NextResponse.redirect(`${origin}${next}`);
}
