import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { TabletApp } from "./tablet-app";

export const metadata: Metadata = { title: "Tablet · Pedidos" };

// Vista tablet: pensada para la tablet fija del club. Solo sirve para
// que cada socio elija su nombre, meta su PIN y pida. Sin menú ni más
// secciones.
export default async function TabletPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/login");
  }

  const [{ data: membersData, error: membersError }, { data: menuData }] = await Promise.all([
    supabase.rpc("tablet_members"),
    supabase
      .from("menu_items")
      .select("id, name, category, price, guest_price, stock_mode")
      .eq("active", true)
      .order("category")
      .order("name"),
  ]);

  const members = (membersData ?? []) as { id: string; full_name: string; has_pin: boolean }[];
  // Los artículos "para compartir" (botellas) necesitan elegir a varios
  // socios, así que en la tablet solo salen los individuales.
  const menu = ((menuData ?? []) as {
    id: string;
    name: string;
    category: string;
    price: number;
    guest_price: number | null;
    stock_mode: string;
  }[]).filter((m) => m.stock_mode !== "shared");

  return <TabletApp members={members} menu={menu} setupError={membersError ? membersError.message : null} />;
}
