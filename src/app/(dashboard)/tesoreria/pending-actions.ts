"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { assertCanExport } from "@/lib/export-auth";

type Result = { error?: string };

function refresh() {
  revalidatePath("/");
  revalidatePath("/tesoreria");
}

// Alta fraccionada: crea un plazo por mes a partir del mes siguiente,
// con vencimiento el día 25 y aviso desde el día 15. El primer pago (el
// que se hace al pedir el alta) se registra aparte como cualquier otro
// ingreso o desde la conciliación con el banco.
export async function createSplitPayments(formData: FormData): Promise<Result> {
  const permError = await assertCanExport();
  if (permError) return { error: permError };

  const memberId = String(formData.get("member_id") ?? "");
  const concept = String(formData.get("concept") ?? "").trim() || "Alta fraccionada";
  const amounts = String(formData.get("amounts") ?? "")
    .split(/[;\s]+/)
    .filter(Boolean)
    .map((a) => Number(a.replace(",", ".")));
  const start = String(formData.get("start_month") ?? ""); // yyyy-mm del primer plazo

  if (!memberId) return { error: "Elige el socio." };
  if (amounts.length === 0 || amounts.length > 12 || amounts.some((a) => !(a > 0))) {
    return { error: "Indica los importes de los plazos, separados por espacios (ej. 47 46)." };
  }
  if (!/^\d{4}-\d{2}$/.test(start)) return { error: "Indica el mes del primer plazo." };

  const [y, m] = start.split("-").map(Number);
  const rows = amounts.map((amount, i) => {
    const month0 = m - 1 + i;
    const year = y + Math.floor(month0 / 12);
    const mm = String((month0 % 12) + 1).padStart(2, "0");
    return {
      member_id: memberId,
      concept: amounts.length > 1 ? `${concept} (${i + 1}/${amounts.length})` : concept,
      amount: Math.round(amount * 100) / 100,
      due_date: `${year}-${mm}-25`,
      remind_from: `${year}-${mm}-15`,
    };
  });

  const supabase = await createClient();
  const { error } = await supabase.from("pending_payments").insert(rows);
  if (error) return { error: error.message };
  refresh();
  return {};
}

export async function markPendingPaid(id: string): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_pending_payment_paid", { p_id: id });
  if (error) return { error: error.message };
  refresh();
  return {};
}

export async function deletePending(id: string): Promise<Result> {
  const permError = await assertCanExport();
  if (permError) return { error: permError };
  const supabase = await createClient();
  const { error } = await supabase.from("pending_payments").delete().eq("id", id);
  if (error) return { error: error.message };
  refresh();
  return {};
}
