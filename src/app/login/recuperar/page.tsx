"use client";

import { useState } from "react";
import Link from "next/link";
import { requestPasswordReset } from "./actions";

export default function RecuperarPage() {
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    const result = await requestPasswordReset(formData);
    setPending(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setSent(true);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[radial-gradient(ellipse_at_top,var(--accent-soft),var(--background)_60%)] px-4">
      <div className="w-full max-w-sm rounded-[28px] border border-border bg-card p-8 shadow-[0_24px_48px_-24px_rgba(28,27,31,0.25)]">
        <h1 className="text-lg font-extrabold tracking-tight text-foreground">¿Has olvidado tu contraseña?</h1>
        {sent ? (
          <>
            <p className="mt-2 text-sm text-muted">
              Si tu cuenta existe y ya habías entrado alguna vez, te hemos mandado un email con un enlace para
              elegir una contraseña nueva. Mira también en spam.
            </p>
            <p className="mt-3 text-sm text-muted">
              Si nunca has entrado en la app o no te llega nada en unos minutos, pide a un admin que te
              restablezca la contraseña.
            </p>
          </>
        ) : (
          <>
            <p className="mb-5 mt-1 text-sm text-muted">
              Escribe el email de tu cuenta y te mandamos un enlace para elegir una nueva.
            </p>
            <form action={handleSubmit} className="space-y-4">
              <input
                type="email"
                name="email"
                required
                autoComplete="email"
                placeholder="tu@email.com"
                className="w-full rounded-xl border border-border bg-background px-3 py-3 text-base text-foreground outline-none focus:border-accent"
              />
              {error && <p className="text-sm text-red-600">{error}</p>}
              <button
                type="submit"
                disabled={pending}
                className="w-full rounded-xl bg-accent px-3 py-2.5 text-base font-bold text-accent-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {pending ? "Enviando..." : "Enviar enlace"}
              </button>
            </form>
          </>
        )}
        <Link href="/login" className="mt-5 block text-center text-xs font-semibold text-muted hover:text-foreground">
          Volver a iniciar sesión
        </Link>
      </div>
    </div>
  );
}
