"use client";

import { useRef, useState } from "react";
import { fmtDay } from "@/lib/format-day";
import { createSplitPayments, deletePending, markPendingPaid } from "./pending-actions";

export type PendingPayment = {
  id: string;
  member_id: string;
  concept: string;
  amount: number;
  due_date: string;
  remind_from: string;
  paid_at: string | null;
  member_acknowledged_at?: string | null;
  members?: { full_name: string } | null;
};

const inputClass =
  "rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent";

function eur(n: number) {
  return `${Number(n).toFixed(2)} €`;
}


function nextMonth() {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// Botón "Ya lo he pagado" / "Marcar pagado": lo usan el socio (Panel) y
// los admins (Tesorería).
export function MarkPaidButton({ id, label = "Ya lo he pagado" }: { id: string; label?: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setError(null);
          const r = await markPendingPaid(id);
          setPending(false);
          if (r.error) setError(r.error);
        }}
        className="rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-50"
      >
        {pending ? "Guardando..." : label}
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  );
}

function DeleteButton({ id }: { id: string }) {
  const [pending, setPending] = useState(false);
  return (
    <button
      type="button"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        await deletePending(id);
        setPending(false);
      }}
      className="text-xs font-semibold text-muted hover:text-red-600 disabled:opacity-50"
    >
      Borrar
    </button>
  );
}

export function PendingPaymentsAdmin({
  members,
  payments,
  tableMissing,
}: {
  members: { id: string; full_name: string }[];
  payments: PendingPayment[];
  tableMissing: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (tableMissing) {
    return (
      <p className="text-xs text-muted">
        Los pagos pendientes (alta fraccionada) aún no están activados en la base de datos: falta aplicar la
        migración 0036.
      </p>
    );
  }

  const open = payments.filter((p) => !p.paid_at);
  const paid = payments.filter((p) => p.paid_at).slice(0, 10);

  return (
    <div className="flex flex-col gap-3">
      <form
        ref={formRef}
        className="flex flex-col gap-3 rounded-[18px] border border-border bg-card p-4 sm:flex-row sm:flex-wrap sm:items-end"
        action={async (fd) => {
          setPending(true);
          setError(null);
          const r = await createSplitPayments(fd);
          setPending(false);
          if (r.error) {
            setError(r.error);
            return;
          }
          formRef.current?.reset();
        }}
      >
        <label className="text-xs text-muted">
          Socio
          <select name="member_id" required className={`mt-1 block ${inputClass}`} defaultValue="">
            <option value="">Elige socio…</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.full_name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted">
          Concepto
          <input name="concept" defaultValue="Alta fraccionada" className={`mt-1 block w-44 ${inputClass}`} />
        </label>
        <label className="text-xs text-muted">
          Plazos (€)
          <input name="amounts" defaultValue="47 46" className={`mt-1 block w-28 ${inputClass}`} />
        </label>
        <label className="text-xs text-muted">
          Primer plazo en
          <input name="start_month" type="month" defaultValue={nextMonth()} className={`mt-1 block ${inputClass}`} />
        </label>
        <button
          type="submit"
          disabled={pending}
          className="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-50"
        >
          {pending ? "Guardando..." : "Crear plazos"}
        </button>
        <p className="w-full text-xs text-muted">
          Un plazo por mes, a pagar antes del día 25. El socio ve el aviso en su Panel desde el día 15; con «Ya lo
          he pagado» solo lo oculta. El plazo cuenta como pagado cuando se concilia el ingreso del banco o lo
          confirma un admin.
        </p>
        {error && <p className="w-full text-sm text-red-600">{error}</p>}
      </form>

      <div className="rounded-[18px] border border-border bg-card">
        {open.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-3 border-b border-border px-3.5 py-2.5 text-sm last:border-0">
            <span className="flex-1 text-foreground">
              <strong>{p.members?.full_name ?? "Socio"}</strong> · {p.concept}
              <span className="block text-xs text-muted">
                Antes del {fmtDay(p.due_date)} · aviso desde el {fmtDay(p.remind_from)}
                {p.member_acknowledged_at && " · el socio dice que ya lo ha pagado"}
              </span>
            </span>
            <span className="font-semibold text-foreground">{eur(p.amount)}</span>
            <MarkPaidButton id={p.id} label="Confirmar pago" />
            <DeleteButton id={p.id} />
          </div>
        ))}
        {paid.map((p) => (
          <div key={p.id} className="flex items-center gap-3 border-b border-border px-3.5 py-2.5 text-sm text-muted last:border-0">
            <span className="flex-1">
              {p.members?.full_name ?? "Socio"} · {p.concept}
            </span>
            <span>{eur(p.amount)}</span>
            <span className="text-xs">Pagado</span>
          </div>
        ))}
        {payments.length === 0 && <p className="px-3.5 py-4 text-center text-sm text-muted">No hay pagos pendientes.</p>}
      </div>
    </div>
  );
}
