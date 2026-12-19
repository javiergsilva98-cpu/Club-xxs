import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { assertCanExport } from "@/lib/export-auth";
import type { AppPayment } from "@/lib/reconciliation";
import { INCOME_TYPES, TYPE_LABELS } from "@/lib/treasury";
import { ReconciliationTool, type OpenPending, type Closing } from "./reconciliation-tool";


// Pantalla de conciliación: cruza los cobros registrados en la app
// (cuotas e ingresos) con el extracto del banco/datáfono que suba
// tesorería. Se protege con el rol real del perfil (como las
// exportaciones), no con el selector de rol de la demo.
export default async function ConciliacionPage() {
  const permError = await assertCanExport();
  if (permError) {
    return <p className="text-sm text-muted">{permError}</p>;
  }

  const supabase = await createClient();
  // select("*") para no romper si aún no se ha aplicado la migración
  // 0035 (columna payment_method): en ese caso llega sin forma de pago.
  // Todo el libro: ingresos en positivo y gastos en negativo, para casar
  // también los cargos del banco con las compras.
  const [{ data }, { data: membersData }, { data: closingsData }, { data: balanceData }] = await Promise.all([
    supabase
      .from("treasury_movements")
      .select("*, members(full_name)")
      .order("movement_date", { ascending: true }),
    supabase.from("members").select("id, full_name").order("full_name"),
    supabase.from("treasury_closings").select("month, app_net, bank_net, bank_balance, note, closed_at").order("month"),
    supabase.rpc("club_balance"),
  ]);
  // Plazos pendientes (alta fraccionada) para casarlos con las
  // transferencias. Si la migración 0036 no está aplicada, lista vacía.
  const { data: pendingData } = await supabase
    .from("pending_payments")
    .select("id, member_id, concept, amount, due_date")
    .is("paid_at", null)
    .order("due_date");

  const payments: AppPayment[] = (
    (data ?? []) as Array<{
      id: string;
      movement_type: string;
      movement_date: string;
      amount: number;
      description: string | null;
      payment_method?: string | null;
      members: { full_name: string } | null;
    }>
  )
    // El traspaso a la bodega es interno: no pasa por el banco.
    .filter((m) => m.movement_type !== "traspaso")
    .map((m) => {
    const income = INCOME_TYPES.includes(m.movement_type);
    return {
      id: m.id,
      date: m.movement_date,
      amount: income ? Number(m.amount) : -Number(m.amount),
      label: [TYPE_LABELS[m.movement_type] ?? m.movement_type, m.members?.full_name, m.description]
        .filter(Boolean)
        .join(" · "),
      method: m.payment_method ?? null,
    };
  });

  // Apuntes del banco que ya se registraron desde esta pantalla (llevan
  // la referencia "[banco …]" en la descripción): no se vuelven a proponer.
  const importedRefs = (data ?? [])
    .map((m) => (m as { description: string | null }).description ?? "")
    .flatMap((d) => d.match(/\[banco [^\]]*\]/g) ?? []);

  // Migración 0035 aplicada: la columna existe. Si aún no hay movimientos
  // no se puede comprobar con los datos, así que se da por buena.
  const hasMethodColumn = (data ?? []).length === 0 || (data ?? []).some((m) => "payment_method" in (m as object));

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h1 className="text-xl font-extrabold tracking-tight text-foreground">Cuadrar con banco / datáfono</h1>
        <Link href="/tesoreria" className="text-sm font-semibold text-accent">
          ← Tesorería
        </Link>
      </div>
      <p className="mb-5 text-sm text-muted">
        Sube el extracto del banco o el listado de operaciones del datáfono (.xls o CSV) y la app lo
        cruza con el libro de Tesorería: cobros y también gastos. El fichero no se guarda; solo se
        apunta lo que confirmes. Subir dos veces el mismo fichero, o dos que se solapen en fechas, no
        duplica nada.
      </p>
      <ReconciliationTool
        payments={payments}
        hasMethodColumn={hasMethodColumn}
        members={(membersData ?? []) as { id: string; full_name: string }[]}
        importedRefs={importedRefs}
        pendingPayments={(pendingData ?? []) as OpenPending[]}
        closings={(closingsData ?? []) as Closing[]}
        appBalance={Number(balanceData ?? 0)}
      />
    </div>
  );
}
