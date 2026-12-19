"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

// La tablet nunca guarda una sesión del socio: cada acción vuelve a
// mandar su PIN, y es la base de datos (funciones tablet_* de la
// migración 0031) la que lo comprueba y cuenta los intentos fallidos.

type Result = { error?: string };

export async function tabletLogin(memberId: string, pin: string): Promise<Result> {
  if (!memberId || !/^\d{4}$/.test(pin)) {
    return { error: "PIN incorrecto." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("tablet_login", { p_member_id: memberId, p_pin: pin });
  if (error) {
    return { error: "No se pudo comprobar el PIN. Avisa a un admin." };
  }
  return data ? { error: data as string } : {};
}

export async function tabletOrder(
  memberId: string,
  pin: string,
  menuItemId: string,
  isGuest: boolean,
): Promise<Result> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("tablet_order", {
    p_member_id: memberId,
    p_pin: pin,
    p_menu_item_id: menuItemId,
    p_is_guest: isGuest,
  });
  if (error) {
    return { error: "No se pudo apuntar el pedido. Inténtalo otra vez o avisa a un admin." };
  }
  if (data) {
    return { error: data as string };
  }
  revalidatePath("/consumos");
  return {};
}

export type RecentOrder = { item_name: string; unit_price: number; is_guest: boolean; consumed_at: string };

export async function tabletRecentOrders(memberId: string, pin: string): Promise<RecentOrder[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("tablet_recent_orders", { p_member_id: memberId, p_pin: pin });
  return (data ?? []) as RecentOrder[];
}

// Invitado que viene solo: escribe su nombre y pide a precio de
// invitado. El precio lo pone la base de datos (tablet_guest_order).
export async function tabletGuestOrder(guestName: string, menuItemId: string): Promise<Result> {
  const name = guestName.trim();
  if (!name) {
    return { error: "Escribe tu nombre." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("tablet_guest_order", {
    p_guest_name: name.slice(0, 80),
    p_menu_item_id: menuItemId,
  });
  if (error) {
    return { error: "No se pudo apuntar el pedido. Inténtalo otra vez o avisa a un admin." };
  }
  if (data) {
    return { error: data as string };
  }
  revalidatePath("/consumos");
  return {};
}
