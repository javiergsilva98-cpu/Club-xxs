"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type ActionResult = { error?: string } | void;

export async function createTreasuryMovement(formData: FormData): Promise<ActionResult> {
  const movementType = formData.get("movement_type") as string;
  const amount = Number(formData.get("amount"));
  const movementDate = (formData.get("movement_date") as string) || undefined;
  const description = (formData.get("description") as string) || null;
  const memberId = (formData.get("member_id") as string) || null;
  const paymentMethod = (formData.get("payment_method") as string) || null;
  const accountRaw = (formData.get("account") as string) || null;
  const account = accountRaw === "asociacion" || accountRaw === "bodega" ? accountRaw : null;

  if (!movementType || !amount || amount <= 0) {
    return { error: "Indica tipo e importe válidos." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("treasury_movements").insert({
    movement_type: movementType,
    amount,
    movement_date: movementDate,
    description,
    member_id: memberId,
    // La base de datos fija la cuenta de cuotas, altas y traspasos.
    ...(account ? { account } : {}),
    // Solo se envía si se ha elegido: así el alta sigue funcionando
    // aunque aún no se haya aplicado la migración 0035.
    ...(paymentMethod ? { payment_method: paymentMethod } : {}),
  });

  if (error) {
    if (paymentMethod && error.message.includes("payment_method")) {
      return { error: "La forma de pago aún no está activada en la base de datos (falta la migración 0035). Deja \"Sin indicar\" de momento." };
    }
    return { error: error.message };
  }

  revalidatePath("/tesoreria");
}

export async function updateClubSettings(formData: FormData): Promise<ActionResult> {
  const reservedFunds = Number(formData.get("reserved_funds"));
  const reservedNote = (formData.get("reserved_note") as string) || null;

  if (Number.isNaN(reservedFunds) || reservedFunds < 0) {
    return { error: "Indica un importe reservado válido." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("club_settings")
    .update({ reserved_funds: reservedFunds, reserved_note: reservedNote })
    .eq("id", true);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/tesoreria");
  revalidatePath("/");
}
