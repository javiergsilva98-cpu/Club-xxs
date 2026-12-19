import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getDemoRole, getDemoMemberIdCookie } from "@/lib/demo-context";
import { WalletIcon, AlertIcon, CheckIcon } from "@/components/icons";
import { ExportLink } from "@/components/export-link";
import { MovementForm } from "./movement-form";
import { ClubSettingsForm } from "./club-settings-form";
import { PendingPaymentsAdmin, type PendingPayment } from "./pending-payments";
import { INCOME_TYPES as INGRESO_TYPES, TYPE_LABELS, ACCOUNT_LABELS, type Account } from "@/lib/treasury";
import { MONEY_EDIT_ROLES as TREASURY_MANAGE_ROLES, MONEY_VIEW_ROLES } from "@/lib/permissions";


type Movement = {
  id: string;
  movement_type: string;
  amount: number;
  movement_date: string;
  description: string | null;
  member_id: string | null;
  event_id: string | null;
  account?: Account | null;
};
type Consumption = { id: string; member_id: string; quantity: number; unit_price: number; consumed_at: string; menu_items: { name: string } | null };
type Member = { id: string; full_name: string };

function eur(n: number) {
  return `${n.toFixed(2)} €`;
}

function formatDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" });
}

function currentMonthStart() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

export default async function TesoreriaPage({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string }>;
}) {
  const { vista } = await searchParams;
  const supabase = await createClient();
  const demoRole = await getDemoRole();
  // Admin ve la tesorería general y, con la pestaña "Mi cuenta", la suya
  // personal igual que un socio.
  const canSeeGeneral = MONEY_VIEW_ROLES.includes(demoRole);
  const showPersonal = !canSeeGeneral || vista === "personal";

  const [{ data: movementsData }, { data: consumptionsData }, { data: membersData }, { data: clubBalanceData }, { data: availableBalanceData }, { data: settingsData }] =
    await Promise.all([
      supabase
        .from("treasury_movements")
        .select("*")
        .order("movement_date", { ascending: false }),
      supabase.from("consumptions").select("id, member_id, quantity, unit_price, consumed_at, menu_items(name)"),
      supabase.from("members").select("id, full_name").eq("status", "activo").order("full_name"),
      supabase.rpc("club_balance"),
      supabase.rpc("club_available_balance"),
      supabase.from("club_settings").select("reserved_funds, reserved_note").eq("id", true).maybeSingle(),
    ]);

  const movements = (movementsData ?? []) as Movement[];
  const consumptions = (consumptionsData ?? []) as unknown as Consumption[];
  const members = (membersData ?? []) as Member[];
  // Calculado con funciones de base de datos aparte (no sumando localmente
  // "movements") porque un socio real, por RLS, solo ve sus propios
  // movimientos: sumar solo lo que él ve daría un "saldo del club" erróneo.
  const clubBalance = (clubBalanceData as number | null) ?? 0;
  const availableBalance = (availableBalanceData as number | null) ?? clubBalance;
  const reservedFunds = settingsData?.reserved_funds ?? 0;
  const reservedNote = settingsData?.reserved_note ?? "";

  const gastosImportantes = movements
    .filter((m) => m.movement_type === "compra_grande")
    .slice(0, 5);

  const sum = (predicate: (m: Movement) => boolean) =>
    movements.filter(predicate).reduce((acc, m) => acc + m.amount, 0);

  // Dos cuentas (migración 0040): asociación (altas y cuotas) y bodega
  // (consumiciones, invitados, compras). Si la migración no está aplicada
  // los movimientos llegan sin "account" y se usa la cuenta por tipo.
  const accountOf = (m: Movement): Account =>
    m.account ?? (["cuota", "alta", "compra_grande", "urgencia"].includes(m.movement_type) ? "asociacion" : "bodega");
  const isExpense = (m: Movement) => !INGRESO_TYPES.includes(m.movement_type) && m.movement_type !== "traspaso";
  const traspasos = sum((m) => m.movement_type === "traspaso");
  const asociacion = {
    altas: sum((m) => m.movement_type === "alta"),
    cuotas: sum((m) => m.movement_type === "cuota"),
    otrosIngresos: sum((m) => m.movement_type === "ingreso" && accountOf(m) === "asociacion"),
    gastos: sum((m) => isExpense(m) && accountOf(m) === "asociacion"),
  };
  const asociacionSaldo =
    asociacion.altas + asociacion.cuotas + asociacion.otrosIngresos - asociacion.gastos - traspasos;
  const bodega = {
    ingresos: sum((m) => m.movement_type === "ingreso" && accountOf(m) === "bodega"),
    compras: sum((m) => ["compra_ordinaria", "compra_evento"].includes(m.movement_type) && accountOf(m) === "bodega"),
    otrosGastos: sum(
      (m) => ["compra_grande", "urgencia"].includes(m.movement_type) && accountOf(m) === "bodega",
    ),
  };
  const bodegaMargen = bodega.ingresos - bodega.compras - bodega.otrosGastos;
  const bodegaSaldo = traspasos + bodegaMargen;

  // Igual que en la vista del propio socio: el saldo de consumiciones
  // solo cuenta ingresos explícitos de tipo "ingreso" (no la cuota, que
  // es un cajón aparte con su propio sello pagada/pendiente) menos lo
  // consumido. Antes esta función sumaba también las cuotas, lo que
  // hacía que el saldo que veía presidencia/tesorero de un socio no
  // coincidiera con el que el propio socio veía de sí mismo.
  function memberBalance(memberId: string) {
    const paid = movements
      .filter((m) => m.member_id === memberId && m.movement_type === "ingreso")
      .reduce((acc, m) => acc + m.amount, 0);
    const consumed = consumptions
      .filter((c) => c.member_id === memberId)
      .reduce((acc, c) => acc + c.quantity * c.unit_price, 0);
    return paid - consumed;
  }

  function memberCuotaThisMonth(memberId: string) {
    const monthStart = currentMonthStart();
    return movements.some(
      (m) => m.member_id === memberId && m.movement_type === "cuota" && m.movement_date >= monthStart,
    );
  }

  if (showPersonal) {
    const cookieId = await getDemoMemberIdCookie();
    const currentId = members.find((m) => m.id === cookieId)?.id ?? members[0]?.id ?? "";

    const myMovements = movements.filter((m) => m.member_id === currentId);
    const myConsumptions = consumptions.filter((c) => c.member_id === currentId);

    // Saldo de consumiciones: solo lo que se ha consumido menos lo que se
    // ha ingresado para pagarlo. La cuota mensual queda fuera a propósito
    // (es un concepto distinto, ver bloque de cuota más abajo) para que el
    // socio no vea un único número que mezcle ambas cosas.
    const consumedTotal = myConsumptions.reduce((acc, c) => acc + c.quantity * c.unit_price, 0);
    const paidTowardsConsumption = myMovements
      .filter((m) => m.movement_type === "ingreso")
      .reduce((acc, m) => acc + m.amount, 0);
    const consumptionBalance = paidTowardsConsumption - consumedTotal;

    const monthStart = currentMonthStart();
    const cuotaThisMonth = myMovements.some((m) => m.movement_type === "cuota" && m.movement_date >= monthStart);

    const ledger = [
      ...myConsumptions.map((c) => ({
        id: `c-${c.id}`,
        date: c.consumed_at,
        concept: c.menu_items?.name ?? "Consumición",
        amount: -(c.quantity * c.unit_price),
      })),
      ...myMovements.map((m) => ({
        id: `m-${m.id}`,
        date: m.movement_date,
        concept: m.description ?? (m.movement_type === "cuota" ? "Cuota mensual" : m.movement_type.replace("_", " ")),
        amount: INGRESO_TYPES.includes(m.movement_type) ? m.amount : -m.amount,
      })),
    ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return (
      <div>
        <h1 className="mb-3 text-xl font-extrabold tracking-tight text-foreground">
          {canSeeGeneral ? "Tesorería" : "Mi cuenta"}
        </h1>
        {canSeeGeneral && <TreasuryTabs personal />}

        <div className="rounded-[18px] border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wide text-muted">Cuota mensual</span>
            <span
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                cuotaThisMonth ? "bg-success-soft text-success" : "bg-warning-soft text-warning"
              }`}
            >
              {cuotaThisMonth ? <CheckIcon className="h-3 w-3" /> : <AlertIcon className="h-3 w-3" />}
              {cuotaThisMonth ? "Pagada" : "Pendiente"}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted">
            {cuotaThisMonth
              ? "Ya está al día este mes."
              : "Todavía no consta el pago de la cuota de este mes."}
          </p>
        </div>

        <div className="mt-3 rounded-[26px] bg-accent p-6 text-accent-foreground shadow-[0_16px_30px_-14px_var(--color-accent)]">
          <span className="text-sm font-semibold text-white/80">Mi saldo de consumiciones</span>
          <div className="mt-2 text-4xl font-extrabold tracking-tight">{eur(consumptionBalance)}</div>
          <p className="mt-1 text-sm text-white/85">
            {consumptionBalance < 0 ? "Debes al club" : "A tu favor"} · no incluye la cuota
          </p>
        </div>

        <p className="mb-2.5 mt-7 text-xs font-bold uppercase tracking-wide text-muted">Mis movimientos</p>
        <div className="max-h-[420px] overflow-y-auto overflow-x-hidden rounded-[18px] border border-border bg-card">
          {ledger.map((row, idx) => (
            <div
              key={row.id}
              className={`flex items-center gap-3 px-3.5 py-3 ${idx !== ledger.length - 1 ? "border-b border-border" : ""}`}
            >
              <div className="flex-1">
                <p className="text-sm font-semibold capitalize text-foreground">{row.concept}</p>
                <p className="text-xs text-muted">{formatDate(row.date.slice(0, 10))}</p>
              </div>
              <p className={`text-sm font-bold ${row.amount < 0 ? "text-foreground" : "text-success"}`}>
                {row.amount < 0 ? "-" : "+"}
                {eur(Math.abs(row.amount))}
              </p>
            </div>
          ))}
          {ledger.length === 0 && (
            <p className="px-3.5 py-6 text-center text-sm text-muted">Todavía no hay movimientos.</p>
          )}
        </div>

        <p className="mb-2.5 mt-7 text-xs font-bold uppercase tracking-wide text-muted">Saldo del club</p>
        <div className="rounded-[18px] border border-border bg-card p-4">
          <p className="text-xs text-muted">Caja disponible (sin fondos reservados)</p>
          <p className="mt-1.5 text-2xl font-extrabold text-foreground">{eur(availableBalance)}</p>
        </div>

        {gastosImportantes.length > 0 && (
          <>
            <p className="mb-2.5 mt-5 text-xs font-bold uppercase tracking-wide text-muted">
              Últimos gastos importantes
            </p>
            <div className="overflow-hidden rounded-[18px] border border-border bg-card">
              {gastosImportantes.map((m, idx) => (
                <div
                  key={m.id}
                  className={`flex items-center justify-between px-3.5 py-3 ${
                    idx !== gastosImportantes.length - 1 ? "border-b border-border" : ""
                  }`}
                >
                  <div>
                    <p className="text-sm font-semibold text-foreground">{m.description ?? "Compra grande"}</p>
                    <p className="text-xs text-muted">{formatDate(m.movement_date)}</p>
                  </div>
                  <p className="text-sm font-bold text-foreground">-{eur(m.amount)}</p>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    );
  }

  // Pagos pendientes (alta fraccionada). Si la migración 0036 aún no se
  // ha aplicado la consulta falla y se muestra un aviso en su lugar.
  const { data: pendingData, error: pendingError } = TREASURY_MANAGE_ROLES.includes(demoRole)
    ? await supabase
        .from("pending_payments")
        .select("*, members(full_name)")
        .order("due_date", { ascending: true })
    : { data: [], error: null };

  return (
    <div>
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="mb-3 text-xl font-extrabold tracking-tight text-foreground">Tesorería</h1>
          <TreasuryTabs personal={false} />
        </div>
        {TREASURY_MANAGE_ROLES.includes(demoRole) && (
          <div className="flex flex-wrap justify-end gap-2">
            <Link
              href="/tesoreria/conciliacion"
              className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-[11px] font-semibold text-accent-foreground transition-opacity hover:opacity-90"
            >
              Importar Excel
            </Link>
            <ExportLink href="/api/export/movimientos" label="Movimientos" />
            <ExportLink href="/api/export/saldos" label="Saldos" />
            <ExportLink href="/api/export/pagos" label="Pagos" />
          </div>
        )}
      </div>

      <div className="rounded-[26px] bg-accent p-6 text-accent-foreground shadow-[0_16px_30px_-14px_var(--color-accent)]">
        <span className="text-sm font-semibold text-white/80">Saldo del club</span>
        <div className="mt-2 text-4xl font-extrabold tracking-tight">{eur(clubBalance)}</div>
        <p className="mt-2 text-sm text-white/85">
          Caja disponible (sin {eur(reservedFunds)} reservados): <strong>{eur(availableBalance)}</strong>
        </p>
      </div>

      <div className="mb-7 mt-7 grid gap-2.5 md:grid-cols-2">
        <div className="flex flex-col gap-2.5">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">
            Cuenta de la asociación · {eur(asociacionSaldo)}
          </p>
          <BreakdownCard label="Altas" value={asociacion.altas} />
          <BreakdownCard label="Cuotas de socio" value={asociacion.cuotas} />
          <p className="px-1 text-xs text-muted">
            {asociacion.otrosIngresos > 0 && <>Otros ingresos {eur(asociacion.otrosIngresos)} · </>}
            Gastos {eur(-asociacion.gastos)} · Traspasado a la bodega {eur(-traspasos)}
          </p>
        </div>
        <div className="flex flex-col gap-2.5">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">Cuenta de la bodega</p>
          <div className="flex-1 rounded-[18px] border border-border bg-card p-4">
            <p className="text-xs text-muted">Saldo de la bodega</p>
            <p className="mt-1.5 text-2xl font-extrabold text-foreground">{eur(bodegaSaldo)}</p>
            <dl className="mt-3 space-y-1.5 text-sm">
              <AccountLine label="Hucha recibida de la asociación" value={traspasos} />
              <AccountLine label="Ingresos (consumiciones, invitados, datáfono)" value={bodega.ingresos} />
              <AccountLine label="Compras (inventario y eventos)" value={-bodega.compras} />
              {bodega.otrosGastos > 0 && <AccountLine label="Otros gastos" value={-bodega.otrosGastos} />}
            </dl>
            <p
              className={`mt-3 rounded-xl px-3 py-2 text-xs font-semibold ${
                bodegaMargen >= 0 ? "bg-success-soft text-success" : "bg-warning-soft text-warning"
              }`}
            >
              Margen propio (sin la hucha): {eur(bodegaMargen)}
              {bodegaMargen >= 0 ? " · se financia sola" : " · está tirando de la hucha"}
            </p>
          </div>
        </div>
      </div>

      <p className="mb-2.5 text-xs font-bold uppercase tracking-wide text-muted">Saldo por socio</p>
      <p className="mb-3 text-xs text-muted">
        Saldo de consumiciones (ingresos aparte de la cuota, menos lo consumido) y estado de la cuota
        de este mes, por separado — igual que ve cada socio de sí mismo.
      </p>
      <div className="mb-7 overflow-hidden rounded-[18px] border border-border bg-card">
        {members.map((m, idx) => {
          const balance = memberBalance(m.id);
          const cuotaPaid = memberCuotaThisMonth(m.id);
          return (
            <div
              key={m.id}
              className={`flex items-center justify-between px-3.5 py-3 ${
                idx !== members.length - 1 ? "border-b border-border" : ""
              }`}
            >
              <div>
                <span className="text-sm font-semibold text-foreground">{m.full_name}</span>
                <span
                  className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    cuotaPaid ? "bg-success-soft text-success" : "bg-warning-soft text-warning"
                  }`}
                >
                  {cuotaPaid ? "Cuota al día" : "Cuota pendiente"}
                </span>
              </div>
              <span className={`text-sm font-bold ${balance < 0 ? "text-warning" : "text-success"}`}>
                {eur(balance)}
              </span>
            </div>
          );
        })}
        {members.length === 0 && (
          <p className="px-3.5 py-6 text-center text-sm text-muted">Todavía no hay socios activos.</p>
        )}
      </div>

      <p className="mb-2.5 text-xs font-bold uppercase tracking-wide text-muted">Movimientos recientes</p>
      <div className="overflow-hidden rounded-[18px] border border-border bg-card">
        {movements.slice(0, 20).map((m, idx, arr) => (
          <div
            key={m.id}
            className={`flex items-center gap-3 px-3.5 py-3 ${idx !== arr.length - 1 ? "border-b border-border" : ""}`}
          >
            <div
              className={`flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center rounded-xl ${
                INGRESO_TYPES.includes(m.movement_type) ? "bg-success-soft" : "bg-accent-soft"
              }`}
            >
              <WalletIcon
                className={`h-4 w-4 ${INGRESO_TYPES.includes(m.movement_type) ? "text-success" : "text-accent"}`}
              />
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold capitalize text-foreground">
                {m.description ?? TYPE_LABELS[m.movement_type] ?? m.movement_type}
              </p>
              <p className="text-xs text-muted">
                {formatDate(m.movement_date)} · {ACCOUNT_LABELS[accountOf(m)]}
              </p>
            </div>
            <p
              className={`text-sm font-bold ${
                INGRESO_TYPES.includes(m.movement_type) ? "text-success" : "text-foreground"
              }`}
            >
              {m.movement_type === "traspaso" ? "↔ " : INGRESO_TYPES.includes(m.movement_type) ? "+" : "-"}
              {eur(m.amount)}
            </p>
          </div>
        ))}
        {movements.length === 0 && (
          <p className="px-3.5 py-6 text-center text-sm text-muted">Todavía no hay movimientos.</p>
        )}
      </div>

      {TREASURY_MANAGE_ROLES.includes(demoRole) && (
        <>
          <Link
            href="/tesoreria/conciliacion"
            className="mt-7 flex items-center justify-between rounded-[18px] border border-border bg-card p-4 text-sm font-semibold text-foreground transition-colors hover:border-accent"
          >
            <span>
              Importar Excel y cuadrar con banco / datáfono
              <span className="mt-0.5 block text-xs font-normal text-muted">
                Importa el Excel del banco o del datáfono (.xls o CSV): apunta cuotas y gastos y te dice qué no cuadra.
              </span>
            </span>
            <span className="text-accent">→</span>
          </Link>

          <p className="mb-2.5 mt-7 text-xs font-bold uppercase tracking-wide text-muted">
            Pagos pendientes (alta fraccionada)
          </p>
          <PendingPaymentsAdmin
            members={members}
            payments={(pendingData ?? []) as unknown as PendingPayment[]}
            tableMissing={pendingError !== null}
          />

          <p className="mb-2.5 mt-7 text-xs font-bold uppercase tracking-wide text-muted">Registrar movimiento</p>
          <MovementForm members={members} />

          <p className="mb-2.5 mt-7 text-xs font-bold uppercase tracking-wide text-muted">
            Fondos reservados/comprometidos
          </p>
          <p className="mb-3 text-xs text-muted">
            Se restan del &quot;Saldo del club&quot; para calcular la caja realmente disponible (ej.
            dinero ya apartado para el seguro de los próximos meses). No afectan al saldo por socio.
          </p>
          <ClubSettingsForm reservedFunds={reservedFunds} reservedNote={reservedNote} />
        </>
      )}
    </div>
  );
}

function BreakdownCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-[18px] border border-border bg-card p-3.5">
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-1 text-base font-bold ${value < 0 ? "text-warning" : "text-foreground"}`}>{eur(value)}</p>
    </div>
  );
}

function AccountLine({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className={`font-semibold ${value < 0 ? "text-warning" : "text-foreground"}`}>{eur(value)}</dd>
    </div>
  );
}

function TreasuryTabs({ personal }: { personal: boolean }) {
  const base = "rounded-full border px-3.5 py-1.5 text-xs font-semibold";
  const on = "border-accent bg-accent-soft text-accent";
  const off = "border-border bg-card text-muted hover:text-foreground";
  return (
    <div className="mb-5 flex gap-2">
      <Link href="/tesoreria" className={`${base} ${personal ? off : on}`}>
        General del club
      </Link>
      <Link href="/tesoreria?vista=personal" className={`${base} ${personal ? on : off}`}>
        Mi cuenta
      </Link>
    </div>
  );
}
