"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMessage(null);
    const supabase = createClient();

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setMessage(
        error.message === "Invalid login credentials"
          ? "Email o contraseña incorrectos."
          : "No se ha podido iniciar sesión. Inténtalo de nuevo.",
      );
    } else {
      window.location.href = "/";
    }
    setLoading(false);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[radial-gradient(ellipse_at_top,var(--accent-soft),var(--background)_60%)] px-4">
      <div className="w-full max-w-sm rounded-[28px] border border-border bg-card p-8 shadow-[0_24px_48px_-24px_rgba(28,27,31,0.25)]">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-sm font-extrabold text-accent-foreground shadow-[0_10px_20px_-10px_var(--color-accent)]">
            XXS
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-foreground">Club XXS</h1>
            <p className="text-sm text-muted">Inicia sesión para entrar</p>
          </div>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-foreground">Email</label>
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-3 text-base text-foreground outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-foreground">Contraseña</label>
            <input
              type="password"
              autoComplete="current-password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-border bg-background px-3 py-3 text-base text-foreground outline-none focus:border-accent"
            />
          </div>
          {message && <p className="text-sm text-red-600">{message}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-accent px-3 py-2.5 text-base font-bold text-accent-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {loading ? "Cargando..." : "Entrar"}
          </button>
        </form>
        <p className="mt-4 text-center text-xs text-muted">
          El registro es solo por invitación. Pide a un administrador que te cree la cuenta.
        </p>
      </div>
    </div>
  );
}
