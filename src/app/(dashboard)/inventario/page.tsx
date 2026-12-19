import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getDemoRole } from "@/lib/demo-context";
import { ExportLink } from "@/components/export-link";
import { RestockForm } from "./restock-form";
import { InventoryItemRow } from "./inventory-item-row";
import {
  EXPORT_ROLES,
  INVENTORY_VIEW_ROLES,
  RESTOCK_ROLES,
  INVENTORY_EDIT_ROLES as CREATE_NEW_ROLES,
  INVENTORY_COUNT_ROLES as COUNT_ROLES,
} from "@/lib/permissions";

// Vista completa (stock + coste + precio de venta): solo gestión, el
// bodeguero no la necesita, usa el formulario de reposición de abajo.
// Dar de alta un artículo nuevo, hacer conteo físico y editar el
// umbral de aviso son las mismas manos que pueden tocar inventario a
// fondo (Fase 10: tesorero se suma a bodeguero aquí).

type RawItem = {
  id: string;
  name: string;
  unit: string;
  current_stock: number;
  low_stock_threshold: number;
  current_cost: number;
  menu_items: { name: string; price: number; needs_price_review: boolean }[] | null;
};

export default async function InventarioPage() {
  const supabase = await createClient();
  const demoRole = await getDemoRole();

  if (demoRole === "socio") {
    return (
      <p className="text-sm text-muted">
        El inventario lo gestionan los admin y el bodeguero.
      </p>
    );
  }

  const [{ data: itemsData }] = await Promise.all([
    supabase
      .from("inventory_items")
      .select("id, name, unit, current_stock, low_stock_threshold, current_cost, menu_items(name, price, needs_price_review)")
      .order("name"),
  ]);

  const raw = (itemsData ?? []) as unknown as RawItem[];
  const rows = raw.map((item) => ({
    id: item.id,
    name: item.name,
    unit: item.unit,
    current_stock: item.current_stock,
    low_stock_threshold: item.low_stock_threshold,
    current_cost: item.current_cost,
    sale_price: item.menu_items && item.menu_items.length > 0 ? item.menu_items[0].price : null,
    needsPriceReview: item.menu_items?.some((mi) => mi.needs_price_review) ?? false,
  }));

  const canRestock = RESTOCK_ROLES.includes(demoRole);
  const canCreateNew = CREATE_NEW_ROLES.includes(demoRole);
  const canSeeFullView = INVENTORY_VIEW_ROLES.includes(demoRole);
  const lowStock = rows.filter((item) => item.current_stock <= item.low_stock_threshold);

  return (
    <div>
      <div className="mb-5 flex items-center justify-between">
        <h1 className="text-xl font-extrabold tracking-tight text-foreground">Inventario</h1>
        <div className="flex items-center gap-3">
          {COUNT_ROLES.includes(demoRole) && (
            <Link href="/inventario/conteo" className="text-xs font-semibold text-accent">
              Conteo físico →
            </Link>
          )}
          {canSeeFullView && EXPORT_ROLES.includes(demoRole) && (
            <ExportLink href="/api/export/inventario" label="Reposiciones" />
          )}
        </div>
      </div>

      {lowStock.length > 0 && (
        <div className="mb-5 rounded-[18px] border border-warning-soft bg-warning-soft/40 p-4">
          <p className="text-sm font-bold text-warning">
            Quedan pocas unidades de {lowStock.length} artículo{lowStock.length === 1 ? "" : "s"}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {lowStock.map((i) => `${i.name} (${i.current_stock} ${i.unit})`).join(" · ")}
          </p>
        </div>
      )}

      {canSeeFullView ? (
        <>
          <div className="mb-7 overflow-hidden rounded-[18px] border border-border bg-card">
            {rows.map((item, idx) => (
              <InventoryItemRow
                key={item.id}
                item={item}
                isLast={idx === rows.length - 1}
                canEditThreshold={CREATE_NEW_ROLES.includes(demoRole)}
              />
            ))}
            {rows.length === 0 && (
              <p className="px-3.5 py-6 text-center text-sm text-muted">Todavía no hay artículos en bodega. Da de alta el primero con el formulario de abajo.</p>
            )}
          </div>
        </>
      ) : (
        <p className="mb-5 text-sm text-muted">
          Como bodeguero das entrada a productos y haces el conteo físico. El detalle de coste y precio
          de venta lo consultan los admins.
        </p>
      )}

      {canRestock ? (
        <>
          <p className="mb-2.5 text-xs font-bold uppercase tracking-wide text-muted">Entrada de productos</p>
          <RestockForm items={rows} canCreateNew={canCreateNew} />
        </>
      ) : (
        <p className="text-sm text-muted">
          Consultas el inventario, pero dar entrada a productos es cosa de los admins y el bodeguero.
        </p>
      )}
    </div>
  );
}
