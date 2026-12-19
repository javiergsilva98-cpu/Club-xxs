"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

type ActionResult = { error?: string } | void;

// El responsable de la entrada lo pone la base de datos (la ficha de
// quien la apunta), no el formulario.
export async function registerRestock(formData: FormData): Promise<ActionResult> {
  const inventoryItemId = formData.get("inventory_item_id") as string;
  const quantity = Number(formData.get("quantity"));
  const cost = Number(formData.get("cost") || 0);
  const receiptPhotoUrl = (formData.get("receipt_photo_url") as string) || null;

  if (!inventoryItemId || !Number.isInteger(quantity) || quantity <= 0) {
    return { error: "Indica un artículo y un número de unidades válido." };
  }
  if (Number.isNaN(cost) || cost < 0) {
    return { error: "Indica lo que ha costado." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("inventory_restocks").insert({
    inventory_item_id: inventoryItemId,
    quantity,
    cost,
    receipt_photo_url: receiptPhotoUrl,
  });

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/inventario");
  revalidatePath("/consumos");
}

export async function createInventoryItem(formData: FormData): Promise<ActionResult> {
  const name = (formData.get("name") as string)?.trim();
  const category = (formData.get("category") as string) || "bebida";
  const quantity = Number(formData.get("quantity"));
  const cost = Number(formData.get("cost") || 0);
  const price = Number(formData.get("price"));
  const guestPrice = Number(formData.get("guest_price") || 0);
  const receiptPhotoUrl = (formData.get("receipt_photo_url") as string) || null;

  if (!name || !Number.isInteger(quantity) || quantity <= 0) {
    return { error: "Indica el nombre del artículo y cuántas unidades entran." };
  }
  if (Number.isNaN(cost) || cost < 0) {
    return { error: "Indica lo que ha costado." };
  }
  if (!price || price <= 0) {
    return { error: "Indica el precio de venta para socios." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_inventory_item", {
    p_name: name,
    p_category: category,
    p_quantity: quantity,
    p_cost: cost,
    p_price: price,
    p_guest_price: guestPrice > 0 ? guestPrice : null,
    p_receipt_photo_url: receiptPhotoUrl,
  });

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/inventario");
  revalidatePath("/consumos");
}

// Margen automático pausado (2026-12-19: precios fijos). Se deja por si
// se retoma; no se usa desde ninguna pantalla.
export async function updateMarginSettings(formData: FormData): Promise<ActionResult> {
  const saleMargin = Number(formData.get("sale_margin_pct"));
  const guestMargin = Number(formData.get("guest_margin_pct"));
  const minMargin = Number(formData.get("min_margin_pct"));

  if (
    Number.isNaN(saleMargin) || saleMargin < 0 ||
    Number.isNaN(guestMargin) || guestMargin < 0 ||
    Number.isNaN(minMargin) || minMargin < 0
  ) {
    return { error: "Indica un margen de socio, un margen de invitado y un margen mínimo válidos." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("club_settings")
    .update({ sale_margin_pct: saleMargin, guest_margin_pct: guestMargin, min_margin_pct: minMargin })
    .eq("id", true);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/inventario");
  revalidatePath("/consumos");
}

export async function updateLowStockThreshold(formData: FormData): Promise<ActionResult> {
  const id = formData.get("id") as string;
  const threshold = Number(formData.get("low_stock_threshold"));

  if (!id || Number.isNaN(threshold) || threshold < 0) {
    return { error: "Indica un umbral de aviso válido (0 o más)." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("inventory_items").update({ low_stock_threshold: threshold }).eq("id", id);

  if (error) {
    return { error: error.message };
  }

  revalidatePath("/inventario");
}
