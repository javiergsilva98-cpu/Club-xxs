import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ChangePasswordForm } from "@/app/cambiar-password/change-password-form";

// Destino del enlace de "He olvidado mi contraseña" (vía /auth/callback,
// que ya deja la sesión iniciada).
export default async function NuevaPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?error=enlace");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-8 shadow-sm">
        <h1 className="mb-1 text-lg font-semibold tracking-tight text-foreground">Elige una contraseña nueva</h1>
        <p className="mb-6 text-sm text-muted">Escríbela dos veces. Desde ahora entrarás con esta.</p>
        <ChangePasswordForm />
      </div>
    </div>
  );
}
