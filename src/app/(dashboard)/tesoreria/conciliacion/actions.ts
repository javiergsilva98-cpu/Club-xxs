"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { assertCanExport } from "@/lib/export-auth";

export type BankImportItem = {
  kind: "cuota" | "alta" | "saldo";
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
// - alta: ingreso del club sin socio asociado (no da saldo para
//   consumiciones); el nombre queda en la descripción.
// - saldo: ingreso a nombre del socio, que cuenta como pago de sus
//   consumiciones.
export async function importBankPayments(items: BankImportItem[]): Promise<{ error?: string; created?: number }> {
  const permError = await assertCanExport();
  if (permError) return { error: permError };
  if (!Array.isArray(items) || items.length === 0) return { error: "No hay nada que registrar." };
  if (items.length > 500) return { error: "Demasiados movimientos de una vez." };

  const rows: Record<string, unknown>[] = [];
  for (const it of items) {
    const amount = Math.round(Number(it.amount) * 100) / 100;
    if (!["cuota", "alta", "saldo"].includes(it.kind) || !(amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(it.date)) {
      return { error: "Hay una línea con datos no válidos." };
    }
    const ref = String(it.ref).slice(0, 300);
    const label = String(it.label).slice(0, 200);

    if (it.kind === "cuota") {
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
    } else if (it.kind === "alta") {
      rows.push({
        movement_type: "ingreso",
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
  const { error } = await supabase.from("treasury_movements").insert(rows);
  if (error) return { error: error.message };

  revalidatePath("/tesoreria");
  revalidatePath("/tesoreria/conciliacion");
  return { created: rows.length };
}
