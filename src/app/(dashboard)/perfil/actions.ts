"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type ActionResult = { error?: string } | void;

export async function updateOwnProfile(formData: FormData): Promise<ActionResult> {
  const fullName = (formData.get("full_name") as string)?.trim();
  const avatarUrl = (formData.get("avatar_url") as string) || null;

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_own_member_profile", {
    p_full_name: fullName,
    p_avatar_url: avatarUrl,
  });

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/perfil");
  revalidatePath("/");
}

// PIN de 4 números para pedir desde la tablet del club. La función de
// base de datos solo deja cambiar el PIN propio, o cualquiera si eres
// admin, y lo guarda con hash.
export async function setMemberPin(formData: FormData): Promise<ActionResult> {
  const memberId = formData.get("member_id") as string;
  const pin = ((formData.get("pin") as string) ?? "").trim();
  const confirm = ((formData.get("pin_confirm") as string) ?? "").trim();

  if (!memberId) {
    return { error: "Falta la ficha de socio." };
  }
  if (!/^\d{4}$/.test(pin)) {
    return { error: "El PIN tiene que ser de 4 números." };
  }
  if (pin !== confirm) {
    return { error: "Los dos PIN no coinciden." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_member_pin", { p_member_id: memberId, p_pin: pin });
  if (error) {
    return { error: error.message };
  }

  revalidatePath("/perfil");
  revalidatePath("/socios");
}
