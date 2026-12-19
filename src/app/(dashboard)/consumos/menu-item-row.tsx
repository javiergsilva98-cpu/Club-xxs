"use client";

import { useState } from "react";
import { updateMenuItem, deleteMenuItem, toggleMenuItemActive } from "./actions";

type MenuItem = {
  id: string;
  name: string;
  category: string;
  price: number;
  guest_price: number;
  current_cost: number;
  needs_price_review: boolean;
  active: boolean;
  inventory_item_id: string | null;
  stock_mode: string;
};
type InventoryItem = { id: string; name: string };

export function MenuItemRow({
  item,
  isLast,
  inventoryItems,
}: {
  item: MenuItem;
  isLast: boolean;
  inventoryItems: InventoryItem[];
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: (fd: FormData) => Promise<{ error?: string } | void>, formData: FormData) {
    setPending(true);
    setError(null);
    const result = await action(formData);
    setPending(false);
    if (result && "error" in result && result.error) {
      setError(result.error);
    }
  }

  return (
    <form
      className={`flex flex-wrap items-center gap-2 px-3.5 py-3 ${isLast ? "" : "border-b border-border"}`}
      action={(fd) => run(updateMenuItem, fd)}
    >
      <input type="hidden" name="id" value={item.id} />
      <input
        name="name"
        defaultValue={item.name}
        required
        className={`min-w-[9rem] flex-1 rounded-xl border border-border bg-background px-2.5 py-1.5 text-sm outline-none focus:border-accent ${
          item.active ? "text-foreground" : "text-muted line-through"
        }`}
      />
      <select
        name="category"
        defaultValue={item.category}
        className="rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-accent"
      >
        <option value="bebida">Bebida</option>
        <option value="aperitivo">Aperitivo</option>
      </select>
      <label className="flex flex-col text-[10px] text-muted">
        Socio €
        <input
          name="price"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0.01"
          required
          defaultValue={item.price}
          className="w-20 rounded-xl border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none focus:border-accent"
        />
      </label>
      <label className="flex flex-col text-[10px] text-muted">
        Invitado €
        <input
          name="guest_price"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          defaultValue={item.guest_price}
          className="w-20 rounded-xl border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none focus:border-accent"
        />
      </label>
      <span className="text-[10px] text-muted">coste {item.current_cost.toFixed(2)} €</span>
      <select
        name="inventory_item_id"
        required
        defaultValue={item.inventory_item_id ?? ""}
        className="rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-accent"
      >
        <option value="" disabled>
          Elige bodega
        </option>
        {inventoryItems.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}
          </option>
        ))}
      </select>
      <select
        name="stock_mode"
        defaultValue={item.stock_mode}
        title="Individual: 1 consumo = 1 unidad. Compartido: se reparte entre varios socios y se descuenta 1 unidad en total."
        className="rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-accent"
      >
        <option value="unit">Individual</option>
        <option value="shared">Compartido</option>
      </select>
      <button
        type="submit"
        disabled={pending}
        className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold text-muted transition-colors hover:text-foreground disabled:opacity-50"
      >
        Guardar
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={(e) => {
          const fd = new FormData(e.currentTarget.form!);
          fd.set("next_active", (!item.active).toString());
          run(toggleMenuItemActive, fd);
        }}
        className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold text-muted transition-colors hover:text-foreground disabled:opacity-50"
      >
        {item.active ? "Desactivar" : "Activar"}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={(e) => {
          if (!window.confirm(`¿Eliminar "${item.name}" de la carta? No se puede deshacer.`)) return;
          run(deleteMenuItem, new FormData(e.currentTarget.form!));
        }}
        className="rounded-full border border-border px-2.5 py-1 text-[11px] font-semibold text-warning transition-colors hover:bg-warning-soft disabled:opacity-50"
      >
        Eliminar
      </button>
      {error && <p className="w-full text-xs text-red-600">{error}</p>}
    </form>
  );
}
