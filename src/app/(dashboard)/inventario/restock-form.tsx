"use client";

import { useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { CameraIcon } from "@/components/icons";
import { registerRestock, createInventoryItem } from "./actions";

type Item = { id: string; name: string; unit: string };

const inputClass =
  "rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent";

// Entrada de productos. El artículo se escribe: si ya existe se suma al
// stock; si no, se crea (y entra en la carta con el precio de venta que
// se indique). El responsable es siempre quien da la entrada.
export function RestockForm({ items, canCreateNew }: { items: Item[]; canCreateNew: boolean }) {
  const [name, setName] = useState("");
  const [priceMode, setPriceMode] = useState<"unit" | "total">("unit");
  const [quantity, setQuantity] = useState("");
  const [amount, setAmount] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const existing = items.find((i) => i.name.trim().toLowerCase() === name.trim().toLowerCase());
  const isNew = name.trim().length > 0 && !existing;
  const qty = Number(quantity);
  const amt = Number(amount);
  const total = priceMode === "unit" ? qty * amt : amt;
  const unit = priceMode === "unit" ? amt : qty > 0 ? amt / qty : 0;
  const hasNumbers = qty > 0 && amount !== "" && amt >= 0;

  async function handleReceiptChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("El ticket debe ser una imagen (foto o captura).");
      return;
    }
    setUploading(true);
    setError(null);
    const supabase = createClient();
    const extension = file.name.split(".").pop() || "jpg";
    const path = `${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;
    const { error: uploadError } = await supabase.storage.from("tickets").upload(path, file, {
      cacheControl: "3600",
      upsert: false,
    });
    setUploading(false);
    if (uploadError) {
      setError("No se pudo subir el ticket: " + uploadError.message);
      return;
    }
    const { data } = supabase.storage.from("tickets").getPublicUrl(path);
    setReceiptUrl(data.publicUrl);
  }


  return (
    <form
      ref={formRef}
      className="flex flex-col gap-3 rounded-[18px] border border-border bg-card p-4"
      action={async (formData) => {
        setPending(true);
        setError(null);
        setDone(null);
        formData.set("receipt_photo_url", receiptUrl ?? "");
        formData.set("cost", total.toFixed(2));
        let result;
        if (existing) {
          formData.set("inventory_item_id", existing.id);
          result = await registerRestock(formData);
        } else {
          result = await createInventoryItem(formData);
        }
        setPending(false);
        if (result && "error" in result && result.error) {
          setError(result.error);
          return;
        }
        setDone(`${existing ? "Entrada registrada" : "Artículo creado"}: ${qty} ud de ${name.trim()}.`);
        formRef.current?.reset();
        setName("");
        setQuantity("");
        setAmount("");
        setReceiptUrl(null);
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="sm:min-w-[14rem] sm:flex-1">
          <label className="mb-1 block text-xs text-muted">Artículo</label>
          <input
            name="name"
            list="inventory-items"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Elige de la lista o escribe uno nuevo"
            autoComplete="off"
            className={`w-full ${inputClass}`}
          />
          <datalist id="inventory-items">
            {items.map((item) => (
              <option key={item.id} value={item.name} />
            ))}
          </datalist>
          {isNew && (
            <p className="mt-1 text-[11px] font-semibold text-accent">
              {canCreateNew ? "Artículo nuevo: se creará al guardar." : "No está en la lista. Pide a un admin que lo cree."}
            </p>
          )}
        </div>
        <div>
          <label className="mb-1 block text-xs text-muted">Unidades</label>
          <input
            name="quantity"
            type="number"
            inputMode="numeric"
            step="1"
            min="1"
            required
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className={`w-24 ${inputClass}`}
          />
        </div>
        <div>
          <div className="mb-1 flex gap-1">
            {(["unit", "total"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setPriceMode(m)}
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  priceMode === m ? "bg-accent text-accent-foreground" : "text-muted"
                }`}
              >
                {m === "unit" ? "Precio unidad" : "Precio total"}
              </button>
            ))}
          </div>
          <input
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="€"
            className={`w-28 ${inputClass}`}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-muted">Ticket / factura (opcional)</label>
          <label className="flex w-fit cursor-pointer items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-2 text-xs font-semibold text-muted hover:text-foreground">
            <CameraIcon className="h-4 w-4" />
            {uploading ? "Subiendo..." : receiptUrl ? "Ticket adjuntado" : "Adjuntar foto"}
            <input type="file" accept="image/*" onChange={handleReceiptChange} className="hidden" />
          </label>
        </div>
      </div>

      {hasNumbers && (
        <p className="text-xs text-muted">
          {qty} ud × {unit.toFixed(2)} € = <span className="font-bold text-foreground">{total.toFixed(2)} €</span>
        </p>
      )}

      {isNew && canCreateNew && (
        <div className="flex flex-col gap-3 rounded-xl border border-dashed border-border p-3 sm:flex-row sm:flex-wrap sm:items-end">
          <p className="w-full text-xs font-semibold text-foreground">Datos del artículo nuevo para la carta</p>
          <div>
            <label className="mb-1 block text-xs text-muted">Categoría</label>
            <select name="category" defaultValue="bebida" className={inputClass}>
              <option value="bebida">Bebida</option>
              <option value="aperitivo">Aperitivo</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Precio venta socio (€)</label>
            <input name="price" type="number" inputMode="decimal" step="0.01" min="0.01" required className={`w-28 ${inputClass}`} />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Precio venta invitado (€)</label>
            <input
              name="guest_price"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              placeholder="Igual"
              className={`w-28 ${inputClass}`}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending || uploading || (isNew && !canCreateNew)}
          className="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {pending ? "Guardando..." : isNew ? "Crear artículo y dar entrada" : "Registrar entrada"}
        </button>
        <p className="text-[11px] text-muted">Responsable: tú (la cuenta con la que has entrado).</p>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {done && <p className="text-sm text-success">{done}</p>}
    </form>
  );
}
