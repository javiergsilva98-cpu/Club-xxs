"use client";

import { useState } from "react";
import { setMemberPin } from "@/app/(dashboard)/perfil/actions";
import { LockIcon, CheckIcon } from "@/components/icons";

export function PinForm({
  memberId,
  hasPin,
  title = "PIN para la tablet",
  compact = false,
}: {
  memberId: string;
  hasPin: boolean;
  title?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(!hasPin && !compact);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function handleSubmit(formData: FormData) {
    setPending(true);
    setError(null);
    setSaved(false);
    formData.set("member_id", memberId);
    const result = await setMemberPin(formData);
    setPending(false);
    if (result && "error" in result && result.error) {
      setError(result.error);
      return;
    }
    setSaved(true);
    setOpen(false);
  }

  const inputClass =
    "w-full rounded-xl border border-border bg-background px-3 py-2.5 text-center text-lg font-bold tracking-[0.5em] text-foreground outline-none focus:border-accent";

  return (
    <div className={compact ? "" : "rounded-[18px] border border-border bg-card p-4"}>
      <div className="flex items-center gap-3">
        {!compact && (
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-accent-soft">
            <LockIcon className="h-[18px] w-[18px] text-accent" />
          </div>
        )}
        <div className="flex-1">
          <p className="text-sm font-bold text-foreground">{title}</p>
          <p className="text-xs text-muted">
            {saved
              ? "PIN guardado."
              : compact
                ? hasPin
                  ? "Tiene PIN"
                  : "Sin PIN todavía"
                : hasPin
                  ? "Ya tienes un PIN. Puedes cambiarlo cuando quieras."
                  : "Todavía no hay PIN. Hace falta para pedir desde la tablet del club."}
          </p>
        </div>
        {saved && <CheckIcon className="h-5 w-5 text-success" />}
        {!open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="rounded-xl border border-border px-3 py-2 text-xs font-semibold text-foreground hover:border-accent"
          >
            {hasPin || saved ? "Cambiar" : "Crear PIN"}
          </button>
        )}
      </div>

      {open && (
        <form action={handleSubmit} className="mt-3 grid grid-cols-2 gap-2">
          <input
            name="pin"
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4}"
            maxLength={4}
            autoComplete="off"
            placeholder="PIN"
            aria-label="PIN nuevo"
            required
            className={inputClass}
          />
          <input
            name="pin_confirm"
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4}"
            maxLength={4}
            autoComplete="off"
            placeholder="Repite"
            aria-label="Repite el PIN"
            required
            className={inputClass}
          />
          {error && <p className="col-span-2 text-xs font-medium text-red-600">{error}</p>}
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-xl border border-border px-3 py-2.5 text-sm font-semibold text-muted"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={pending}
            className="rounded-xl bg-accent px-3 py-2.5 text-sm font-semibold text-accent-foreground disabled:opacity-50"
          >
            {pending ? "Guardando..." : "Guardar PIN"}
          </button>
        </form>
      )}
    </div>
  );
}
