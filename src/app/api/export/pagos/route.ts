import { createClient } from "@/lib/supabase/server";
import { assertCanExport } from "@/lib/export-auth";
import { toCsv, csvResponse } from "@/lib/csv";

// Cobros (cuotas e ingresos) con forma de pago y hora de registro, para
// cuadrar a mano con el banco/datáfono en una hoja de cálculo si se
// prefiere a la pantalla de conciliación.
export async function GET() {
  const permError = await assertCanExport();
  if (permError) {
    return new Response(permError, { status: 403 });
  }

  const supabase = await createClient();
  // select("*"): funciona aunque aún no exista la columna payment_method.
  const { data } = await supabase
    .from("treasury_movements")
    .select("*, members(full_name)")
    .in("movement_type", ["cuota", "ingreso"])
    .order("movement_date", { ascending: true });

  const rows = (
    (data ?? []) as Array<{
      id: string;
      movement_date: string;
      movement_type: string;
      description: string | null;
      amount: number;
      created_at: string;
      payment_method?: string | null;
      members: { full_name: string } | null;
    }>
  ).map((m) => [
    m.movement_date,
    new Date(m.created_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" }),
    m.movement_type,
    m.payment_method ?? "",
    m.members?.full_name ?? "",
    m.description ?? "",
    Number(m.amount).toFixed(2).replace(".", ","),
    m.id,
  ]);

  const csv = toCsv(
    ["Fecha", "Registrado en la app", "Tipo", "Forma de pago", "Socio", "Descripción", "Importe (€)", "ID"],
    rows,
  );
  return csvResponse(`pagos-${new Date().toISOString().slice(0, 10)}.csv`, csv);
}
