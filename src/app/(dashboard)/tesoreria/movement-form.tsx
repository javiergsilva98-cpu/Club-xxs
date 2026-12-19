"use client";

import { useRef, useState } from "react";
import { createTreasuryMovement } from "./actions";
import { ACCOUNT_LABELS, defaultAccount, type Account } from "@/lib/treasury";

const MOVEMENT_TYPES = [
  { value: "cuota", label: "Cuota de socio" },
  { value: "alta", label: "Alta" },
  { value: "ingreso", label: "Ingreso (consumiciones, invitados…)" },
  { value: "traspaso", label: "Traspaso a bodega (hucha)" },
  { value: "compra_ordinaria", label: "Compra ordinaria" },
  { value: "compra_evento", label: "Compra de evento" },
  { value: "compra_grande", label: "Compra grande" },
  { value: "urgencia", label: "Urgencia" },
];

// Para poder cuadrar con el datáfono/banco (ver /tesoreria/conciliacion)
// hace falta saber cómo se cobró cada ingreso. Opcional en los gastos.
const PAYMENT_METHODS = [
  { value: "", label: "Sin indicar" },
  { value: "tarjeta", label: "Tarjeta (datáfono)" },
  { value: "efectivo", label: "Efectivo" },
  { value: "bizum", label: "Bizum" },
  { value: "transferencia", label: "Transferencia" },
];

export function MovementForm({ members }: { members: { id: string; full_name: string }[] }) {
  const [pending, setPending] = useState(false);
  const [type, setType] = useState("cuota");
  const [account, setAccount] = useState<Account>(defaultAccount("cuota"));
  // Cuotas y altas son siempre de la asociación y el traspaso entra
  // siempre en la bodega; en el resto se puede cambiar la cuenta.
  const fixedAccount = ["cuota", "alta", "traspaso"].includes(type);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <form
      ref={formRef}
      className="flex flex-col gap-3 rounded-[18px] border border-border bg-card p-4 sm:flex-row sm:flex-wrap sm:items-end"
      action={async (formData) => {
        setPending(true);
        setError(null);
        const result = await createTreasuryMovement(formData);
        setPending(false);
        if (result && "error" in result && result.error) {
          setError(result.error);
          return;
        }
        formRef.current?.reset();
        setType("cuota");
        setAccount(defaultAccount("cuota"));
      }}
    >
      <div>
        <label className="mb-1 block text-xs text-muted">Tipo</label>
        <select
          name="movement_type"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setAccount(e.target.value === "traspaso" ? "bodega" : defaultAccount(e.target.value));
          }}
          className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
        >
          {MOVEMENT_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs text-muted">Cuenta</label>
        <select
          name="account"
          value={account}
          disabled={fixedAccount}
          onChange={(e) => setAccount(e.target.value as Account)}
          className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent disabled:opacity-60"
        >
          {(Object.keys(ACCOUNT_LABELS) as Account[]).map((a) => (
            <option key={a} value={a}>
              {ACCOUNT_LABELS[a]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs text-muted">Importe (€)</label>
        <input
          name="amount"
          type="number"
          step="0.01"
          min="0.01"
          required
          className="w-24 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs text-muted">Forma de pago</label>
        <select
          name="payment_method"
          defaultValue=""
          className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
        >
          {PAYMENT_METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs text-muted">Fecha</label>
        <input
          name="movement_date"
          type="date"
          className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs text-muted">Socio (opcional)</label>
        <select
          name="member_id"
          className="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
        >
          <option value="">Sin especificar</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.full_name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex-1">
        <label className="mb-1 block text-xs text-muted">Descripción</label>
        <input
          name="description"
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent"
        />
      </div>
      <button
        type="submit"
        disabled={pending}
        className="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {pending ? "Guardando..." : "Registrar movimiento"}
      </button>
      {error && <p className="w-full text-sm text-red-600">{error}</p>}
    </form>
  );
}
