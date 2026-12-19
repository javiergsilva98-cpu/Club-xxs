"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { assertCanExport } from "@/lib/export-auth";
import { clubSign } from "@/lib/treasury";

export type BankImportItem = {
  kind: "cuota" | "alta" | "saldo" | "plazo" | "gasto";
  expenseType?: string | null; // solo gasto
  pendingId?: string | null; // solo plazo: pago pendiente que se salda
  memberId: string | null;
  amount: number;
  date: string; // yyyy-mm-dd, fecha del apunte en el banco
  months: number; // solo cuota: en cuántas cuotas mensuales se reparte
  label: string; // nombre/concepto del banco, para la descripción
  ref: string; // ver bankRef()
};

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

// Crea en tesorería los movimientos que tesorería ha revisado y marcado
// en la pantalla de conciliación:
// - cuota: una cuota por mes (la primera con la fecha del banco y las
//   siguientes el día 1 de cada mes), para que "cuota al día" funcione
//   igual que si se hubieran apuntado mes a mes.
// - alta: tipo "alta" (cuenta de la asociación) sin socio asociado (no da saldo para
//   consumiciones); el nombre queda en la descripción.
// - saldo: ingreso a nombre del socio, que cuenta como pago de sus
//   consumiciones.
// - plazo: pago de un plazo de alta fraccionada; se guarda como alta
//   (cuenta de la asociación) y el plazo pendiente queda pagado.
const EXPENSE_TYPES = ["compra_ordinaria", "compra_evento", "compra_grande", "urgencia"];

export async function importBankPayments(
  items: BankImportItem[],
): Promise<{ error?: string; created?: number; skipped?: number }> {
  const permError = await assertCanExport();
  if (permError) return { error: permError };
  if (!Array.isArray(items) || items.length === 0) return { error: "No hay nada que registrar." };
  if (items.length > 500) return { error: "Demasiados movimientos de una vez." };

  const rows: Record<string, unknown>[] = [];
  const pendingIds: string[] = [];
  for (const it of items) {
    const amount = Math.round(Number(it.amount) * 100) / 100;
    const isExpense = it.kind === "gasto";
    if (
      !["cuota", "alta", "saldo", "plazo", "gasto"].includes(it.kind) ||
      !(isExpense ? amount < 0 : amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(it.date)) {
      return { error: "Hay una línea con datos no válidos." };
    }
    const ref = String(it.ref).slice(0, 300);
    const label = String(it.label).slice(0, 200);

    if (it.kind === "gasto") {
      const type = String(it.expenseType ?? "");
      if (!EXPENSE_TYPES.includes(type)) return { error: "Tipo de gasto no válido." };
      rows.push({
        movement_type: type,
        amount: -amount,
        movement_date: it.date,
        member_id: null,
        description: `${label} ${ref}`,
      });
    } else if (it.kind === "cuota") {
      if (!it.memberId) return { error: `Elige el socio de la cuota de ${label}.` };
      const months = Math.min(24, Math.max(1, Math.floor(Number(it.months) || 1)));
      const base = Math.floor((amount * 100) / months);
      const remainder = Math.round(amount * 100) - base * months;
      const [y, m] = it.date.split("-").map(Number);
      for (let i = 0; i < months; i++) {
        const month0 = m - 1 + i;
        const year = y + Math.floor(month0 / 12);
        const mm = (month0 % 12) + 1;
        const date = i === 0 ? it.date : `${year}-${String(mm).padStart(2, "0")}-01`;
        rows.push({
          movement_type: "cuota",
          amount: (base + (i === 0 ? remainder : 0)) / 100,
          movement_date: date,
          member_id: it.memberId,
          description:
            months > 1
              ? `Cuota ${MONTHS[mm - 1]} ${year} (${i + 1}/${months}) ${ref}`
              : `Cuota ${MONTHS[mm - 1]} ${year} ${ref}`,
        });
      }
    } else if (it.kind === "plazo") {
      if (!it.pendingId) return { error: `Elige el plazo pendiente de ${label}.` };
      pendingIds.push(String(it.pendingId));
      rows.push({
        movement_type: "alta",
        amount,
        movement_date: it.date,
        member_id: null,
        description: `Plazo alta · ${label} ${ref}`,
      });
    } else if (it.kind === "alta") {
      rows.push({
        movement_type: "alta",
        amount,
        movement_date: it.date,
        member_id: null,
        description: `Alta · ${label} ${ref}`,
      });
    } else {
      if (!it.memberId) return { error: `Elige el socio del ingreso de ${label}.` };
      rows.push({
        movement_type: "ingreso",
        amount,
        movement_date: it.date,
        member_id: it.memberId,
        description: `Ingreso por banco ${ref}`,
      });
    }
  }

  const supabase = await createClient();

  // No duplicar nunca: si un apunte del banco ya se registró (mismo
  // fichero subido dos veces, dos ficheros que se solapan, doble clic,
  // otra pestaña…), se salta. La referencia va en la descripción.
  const { data: existing, error: existingError } = await supabase
    .from("treasury_movements")
    .select("description")
    .like("description", "%[banco %");
  if (existingError) return { error: existingError.message };
  const existingRefs = new Set(
    (existing ?? []).flatMap((m) => (m.description ?? "").match(/\[banco [^\]]*\]/g) ?? []),
  );
  const refOf = (d: unknown) => String(d ?? "").match(/\[banco [^\]]*\]/)?.[0] ?? "";
  const skippedRefs = new Set<string>();
  const toInsert = rows.filter((r) => {
    const ref = refOf(r.description);
    if (ref && existingRefs.has(ref)) {
      skippedRefs.add(ref);
      return false;
    }
    return true;
  });
  // Plazos cuyo apunte ya estaba registrado: no se vuelven a marcar.
  const skippedItems = items.filter((it) => skippedRefs.has(String(it.ref).slice(0, 300)));
  for (const it of skippedItems) {
    const i = pendingIds.indexOf(String(it.pendingId ?? ""));
    if (i !== -1) pendingIds.splice(i, 1);
  }

  if (toInsert.length > 0) {
    const { error } = await supabase.from("treasury_movements").insert(toInsert);
    if (error) return { error: error.message };
  }

  if (pendingIds.length > 0) {
    const { error: pendingError } = await supabase
      .from("pending_payments")
      .update({ paid_at: new Date().toISOString() })
      .in("id", pendingIds)
      .is("paid_at", null);
    if (pendingError) {
      return { error: `Movimientos guardados, pero no se pudieron marcar los plazos: ${pendingError.message}` };
    }
    revalidatePath("/");
  }

  revalidatePath("/tesoreria");
  revalidatePath("/tesoreria/conciliacion");
  return { created: toInsert.length, skipped: skippedItems.length };
}

// Cierre de mes. El neto de la app lo calcula el servidor (ingresos
// menos gastos del mes, sin efectivo); el del banco y su saldo final
// vienen del extracto que se ha subido.
export async function closeMonth(input: {
  month: string; // yyyy-mm
  bankNet: number | null;
  bankBalance: number | null;
  note: string;
}): Promise<{ error?: string }> {
  const permError = await assertCanExport();
  if (permError) return { error: permError };
  if (!/^\d{4}-\d{2}$/.test(input.month)) return { error: "Mes no válido." };

  const [y, m] = input.month.split("-").map(Number);
  const start = `${input.month}-01`;
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("treasury_movements")
    .select("*")
    .gte("movement_date", start)
    .lt("movement_date", next);
  if (error) return { error: error.message };
  const appNet = (data ?? [])
    .filter((mv) => (mv as { payment_method?: string | null }).payment_method !== "efectivo")
    .reduce((acc, mv) => acc + clubSign(mv.movement_type) * Number(mv.amount), 0);

  const num = (v: number | null) => (v === null || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
  const { error: insertError } = await supabase.from("treasury_closings").insert({
    month: start,
    app_net: Math.round(appNet * 100) / 100,
    bank_net: num(input.bankNet),
    bank_balance: num(input.bankBalance),
    note: input.note.trim().slice(0, 300) || null,
  });
  if (insertError) {
    if (insertError.code === "23505") return { error: "Ese mes ya está cerrado." };
    return { error: insertError.message };
  }
  revalidatePath("/tesoreria");
  revalidatePath("/tesoreria/conciliacion");
  return {};
}

export async function reopenMonth(month: string): Promise<{ error?: string }> {
  const permError = await assertCanExport();
  if (permError) return { error: permError };
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: "Mes no válido." };
  const supabase = await createClient();
  const { error } = await supabase.from("treasury_closings").delete().eq("month", `${month}-01`);
  if (error) return { error: error.message };
  revalidatePath("/tesoreria");
  revalidatePath("/tesoreria/conciliacion");
  return {};
}
