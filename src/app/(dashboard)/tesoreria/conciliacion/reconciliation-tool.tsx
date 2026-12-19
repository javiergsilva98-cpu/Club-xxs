"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { closeMonth, importBankPayments, reopenMonth, type BankImportItem } from "./actions";
import { toCsv } from "@/lib/csv";
import {
  type AppPayment,
  type BankRow,
  type ColumnGuess,
  bankRef,
  cancelReversals,
  detectSource,
  suggestMember,
  dailyTotals,
  guessColumns,
  guessHeaderRow,
  matchOneToOne,
  monthEndBalance,
  parseCsv,
  rowsToBankRows,
} from "@/lib/reconciliation";
import { readXls } from "@/lib/xls";
import { readXlsx } from "@/lib/xlsx";

const METHOD_LABELS: Record<string, string> = {
  efectivo: "Efectivo",
  tarjeta: "Tarjeta",
  bizum: "Bizum",
  transferencia: "Transferencia",
};

const inputClass =
  "rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent";

function eur(n: number) {
  return `${n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}

function fmtDate(iso: string) {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function download(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ReconciliationTool({
  payments,
  hasMethodColumn,
  members,
  importedRefs,
  pendingPayments,
  closings,
  appBalance,
}: {
  payments: AppPayment[];
  hasMethodColumn: boolean;
  members: Member[];
  importedRefs: string[];
  pendingPayments: OpenPending[];
  closings: Closing[];
  appBalance: number;
}) {
  const [ignoreReversals, setIgnoreReversals] = useState(true);
  const [source, setSource] = useState<"tpv" | "banco" | "otro">("otro");
  // Qué se va a subir: se elige antes del fichero y deja todo
  // preconfigurado con el formato de CaixaBank o de Comercia (TPV).
  const [kind, setKind] = useState<"banco" | "tpv" | null>(null);
  const [mismatch, setMismatch] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [rawRows, setRawRows] = useState<string[][]>([]);
  const [headerRow, setHeaderRow] = useState(0);
  const [cols, setCols] = useState<ColumnGuess>({ date: -1, amount: -1, concept: [] });
  const [fileError, setFileError] = useState<string | null>(null);
  const [include, setInclude] = useState("");
  const [exclude, setExclude] = useState("");
  const [onlyPositive, setOnlyPositive] = useState(true);
  const [method, setMethod] = useState<string>("todas");
  const [mode, setMode] = useState<"uno" | "dia">("uno");
  const [tolerance, setTolerance] = useState(2);
  const [offset, setOffset] = useState(1);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  async function onFile(file: File | undefined) {
    if (!file) return;
    // Los bancos españoles a veces exportan en Windows-1252 en vez de
    // UTF-8: si al leer como UTF-8 aparecen caracteres inválidos, se
    // vuelve a leer como windows-1252 para no romper acentos.
    const buf = await file.arrayBuffer();
    const head = new Uint8Array(buf.slice(0, 4));
    let rows: string[][];
    setFileError(null);
    try {
      if (head[0] === 0xd0 && head[1] === 0xcf) {
        // Excel 97-2003 (.xls): la descarga gratuita del banco.
        rows = readXls(buf);
      } else if (head[0] === 0x50 && head[1] === 0x4b) {
        // Excel moderno (.xlsx), p. ej. si se abre y se vuelve a guardar.
        rows = await readXlsx(buf);
      } else {
        let text = new TextDecoder("utf-8").decode(buf);
        if (text.includes("\uFFFD")) text = new TextDecoder("windows-1252").decode(buf);
        rows = parseCsv(text);
      }
    } catch (e) {
      setFileName(null);
      setRawRows([]);
      setFileError(e instanceof Error ? e.message : "No se pudo leer el fichero.");
      return;
    }
    const h = guessHeaderRow(rows);
    setFileName(file.name);
    setRawRows(rows);
    setHeaderRow(h);
    setCols(guessColumns(rows[h] ?? []));
    setFrom("");
    setTo("");
    const detected = detectSource(rows[h] ?? []);
    const chosen = kind ?? (detected === "otro" ? "banco" : detected);
    setSource(chosen);
    if (chosen === "tpv") presetTpv();
    else presetTransferencias();
    setMismatch(
      detected !== "otro" && detected !== chosen
        ? detected === "tpv"
          ? "Este fichero parece el listado del datáfono, no el del banco. Revisa que hayas elegido bien arriba."
          : "Este fichero parece el extracto del banco, no el del datáfono. Revisa que hayas elegido bien arriba."
        : null,
    );
  }

  function chooseKind(k: "banco" | "tpv") {
    setKind(k);
    setFileName(null);
    setRawRows([]);
    setFileError(null);
    setMismatch(null);
  }

  const headers = rawRows[headerRow] ?? [];
  const columnsReady = cols.date >= 0 && cols.amount >= 0;

  const parsed = useMemo(
    () => (columnsReady ? rowsToBankRows(rawRows, headerRow, cols) : { rows: [], skipped: 0 }),
    [rawRows, headerRow, cols, columnsReady],
  );

  // Rango por defecto: el que cubre el extracto subido.
  const bankMin = parsed.rows.reduce<string | null>((m, r) => (m === null || r.date < m ? r.date : m), null);
  const bankMax = parsed.rows.reduce<string | null>((m, r) => (m === null || r.date > m ? r.date : m), null);
  const rangeFrom = from || bankMin || "";
  const rangeTo = to || bankMax || "";
  const inRange = (d: string) => (!rangeFrom || d >= rangeFrom) && (!rangeTo || d <= rangeTo);

  const norm = (t: string) =>
    t
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  const inc = norm(include.trim());
  const exc = norm(exclude.trim());
  const filteredBank = parsed.rows.filter(
    (r) =>
      inRange(r.date) &&
      (!onlyPositive || r.amount > 0) &&
      (!inc || norm(r.concept).includes(inc)) &&
      (!exc || !norm(r.concept).includes(exc)),
  );

  // Atajos para el banco del club: el datáfono (Comercia Global Payments)
  // solo da un abono por día con la fecha y el importe, así que se cuadra
  // por día contra los cobros con tarjeta; el resto (transferencias y
  // traspasos de altas y cuotas) se cuadra cobro a cobro.
  function presetTpv() {
    setInclude("");
    setExclude("");
    setMode("uno");
    setTolerance(0);
    setOnlyPositive(false);
    setIgnoreReversals(true);
    if (hasMethodColumn) setMethod("tarjeta");
  }
  function presetDatafono() {
    setInclude("Comercia");
    setExclude("");
    setMode("dia");
    setOnlyPositive(false);
    if (hasMethodColumn) setMethod("tarjeta");
  }
  function presetTransferencias() {
    setInclude("");
    setExclude("Comercia");
    setMode("uno");
    // Entradas y cargos: los cargos casan con los gastos del libro.
    setOnlyPositive(false);
    setMethod("todas");
  }
  // Apuntes del banco ya registrados en la app desde esta pantalla: se
  // apartan, junto con los movimientos que se crearon a partir de ellos.
  const importedSet = new Set(importedRefs);
  const alreadyImported = filteredBank.filter((r) => importedSet.has(bankRef(r)));
  const alreadyRefs = alreadyImported.map(bankRef);
  const { kept: bankRows, cancelled } = ignoreReversals
    ? cancelReversals(filteredBank.filter((r) => !importedSet.has(bankRef(r))))
    : { kept: filteredBank.filter((r) => !importedSet.has(bankRef(r))), cancelled: [] as BankRow[] };

  const appRows = payments.filter(
    (p) =>
      !alreadyRefs.some((ref) => p.label.includes(ref)) &&
      inRange(p.date) &&
      // El datáfono solo trae cobros: los gastos no entran en ese cruce.
      (!(mode === "dia" || source === "tpv") || p.amount > 0) &&
      (method === "todas" || (method === "sin" ? p.method === null : p.method === method)),
  );

  const oneToOne = matchOneToOne(appRows, bankRows, tolerance);
  const daily = dailyTotals(appRows, bankRows, offset);

  const appTotal = appRows.reduce((a, p) => a + p.amount, 0);
  const bankTotal = bankRows.reduce((a, r) => a + r.amount, 0);
  const hasFile = rawRows.length > 0;

  function exportResult() {
    if (mode === "uno") {
      const rows: unknown[][] = [
        ...oneToOne.matches.map((m) => [
          "Cuadra",
          fmtDate(m.app.date),
          m.app.label,
          m.app.method ? METHOD_LABELS[m.app.method] : "",
          m.app.amount.toFixed(2),
          fmtDate(m.bank.date),
          m.bank.concept,
          m.bank.amount.toFixed(2),
          m.nameMatch ? "Sí" : "No",
        ]),
        ...oneToOne.onlyApp.map((p) => [
          "Solo en la app",
          fmtDate(p.date),
          p.label,
          p.method ? METHOD_LABELS[p.method] : "",
          p.amount.toFixed(2),
          "",
          "",
          "",
          "",
        ]),
        ...oneToOne.onlyBank.map((r) => [
          "Solo en el banco",
          "",
          "",
          "",
          "",
          fmtDate(r.date),
          r.concept,
          r.amount.toFixed(2),
          "",
        ]),
      ];
      download(
        `conciliacion-${rangeFrom}-${rangeTo}.csv`,
        toCsv(
          ["Resultado", "Fecha app", "Cobro app", "Forma de pago", "Importe app (€)", "Fecha banco", "Concepto banco", "Importe banco (€)", "Coincide nombre"],
          rows,
        ),
      );
    } else {
      download(
        `conciliacion-diaria-${rangeFrom}-${rangeTo}.csv`,
        toCsv(
          ["Día", "Cobrado en la app (€)", "Banco/datáfono (€)", "Diferencia (€)"],
          daily.map((d) => [fmtDate(d.date), d.app.toFixed(2), d.bank.toFixed(2), d.diff.toFixed(2)]),
        ),
      );
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="rounded-[18px] border border-border bg-card p-4">
        <p className="mb-3 text-xs font-bold uppercase tracking-wide text-muted">¿Qué vas a subir?</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(
            [
              ["banco", "Transferencias (banco)", "Descarga de movimientos de CaixaBank (.xls): altas, cuotas y gastos."],
              ["tpv", "Datáfono (TPV)", "Listado de operaciones de Comercia (.xls): cobros con tarjeta uno a uno."],
            ] as const
          ).map(([k, title, desc]) => (
            <button
              key={k}
              type="button"
              onClick={() => chooseKind(k)}
              className={`rounded-[18px] border-2 p-4 text-left transition-colors ${
                kind === k ? "border-accent bg-accent-soft" : "border-border hover:border-accent"
              }`}
            >
              <span className="block text-base font-bold text-foreground">{title}</span>
              <span className="mt-1 block text-xs text-muted">{desc}</span>
            </button>
          ))}
        </div>
        {kind && (
          <div className="mt-4">
            <input
              key={kind}
              type="file"
              accept=".xls,.xlsx,.csv,.txt,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => onFile(e.target.files?.[0])}
              className="block w-full text-sm text-foreground file:mr-3 file:rounded-xl file:border-0 file:bg-accent file:px-4 file:py-2 file:text-sm file:font-semibold file:text-accent-foreground"
            />
            <p className="mt-2 text-xs text-muted">Sube el fichero tal cual lo descargas (.xls), o un .xlsx o CSV.</p>
          </div>
        )}
        {fileError && <p className="mt-2 text-sm text-warning">{fileError}</p>}
        {mismatch && <p className="mt-2 text-sm text-warning">{mismatch}</p>}
        {fileName && (
          <p className="mt-2 text-xs text-muted">
            {fileName}: {parsed.rows.length} movimientos leídos
            {parsed.skipped > 0 && `, ${parsed.skipped} filas ignoradas (sin fecha o importe válidos)`}.
          </p>
        )}
      </section>

      {hasFile && (
        <details open={!columnsReady || undefined} className="rounded-[18px] border border-border bg-card p-4">
          <summary className="cursor-pointer text-xs font-bold uppercase tracking-wide text-muted">
            Opciones avanzadas (columnas, fechas y filtros)
          </summary>
          <div className="mt-4 flex flex-col gap-5">
      {hasFile && (
        <section className="rounded-[18px] border border-border bg-card p-4">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-muted">Columnas</p>
          <div className="flex flex-wrap gap-3">
            <label className="text-xs text-muted">
              Fila de cabecera
              <select
                className={`mt-1 block ${inputClass}`}
                value={headerRow}
                onChange={(e) => {
                  const h = Number(e.target.value);
                  setHeaderRow(h);
                  setCols(guessColumns(rawRows[h] ?? []));
                }}
              >
                {rawRows.slice(0, 20).map((r, i) => (
                  <option key={i} value={i}>
                    {i + 1}: {r.join(" | ").slice(0, 50)}
                  </option>
                ))}
              </select>
            </label>
            {(["date", "amount"] as const).map((key) => (
              <label key={key} className="text-xs text-muted">
                {key === "date" ? "Fecha" : "Importe"}
                <select
                  className={`mt-1 block ${inputClass}`}
                  value={cols[key]}
                  onChange={(e) => setCols({ ...cols, [key]: Number(e.target.value) })}
                >
                  <option value={-1}>—</option>
                  {headers.map((h, i) => (
                    <option key={i} value={i}>
                      {h || `Columna ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="mt-3 text-xs text-muted">
            Concepto (se juntan las columnas marcadas):
            <div className="mt-1 flex flex-wrap gap-3">
              {headers.map((h, i) =>
                i === cols.date || i === cols.amount ? null : (
                  <label key={i} className="flex items-center gap-1.5 text-sm text-foreground">
                    <input
                      type="checkbox"
                      checked={cols.concept.includes(i)}
                      onChange={(e) =>
                        setCols({
                          ...cols,
                          concept: e.target.checked
                            ? [...cols.concept, i].sort((a, b) => a - b)
                            : cols.concept.filter((c) => c !== i),
                        })
                      }
                    />
                    {h || `Columna ${i + 1}`}
                  </label>
                ),
              )}
            </div>
          </div>
          {!columnsReady && <p className="mt-2 text-sm text-warning">Elige al menos la columna de fecha y la de importe.</p>}
        </section>
      )}

      {hasFile && columnsReady && (
        <section className="rounded-[18px] border border-border bg-card p-4">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-muted">Qué comparar</p>
          <div className="mb-3 flex flex-wrap gap-2">
            <button type="button" onClick={presetTransferencias} className="rounded-full border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:border-accent hover:text-accent">
              Altas y cuotas (transferencias)
            </button>
            <button type="button" onClick={presetTpv} className="rounded-full border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:border-accent hover:text-accent">
              Datáfono: operación a operación (descarga del TPV)
            </button>
            <button type="button" onClick={presetDatafono} className="rounded-full border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:border-accent hover:text-accent">
              Datáfono: total por día (extracto del banco)
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs text-muted">
              Desde
              <input type="date" className={`mt-1 block ${inputClass}`} value={rangeFrom} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="text-xs text-muted">
              Hasta
              <input type="date" className={`mt-1 block ${inputClass}`} value={rangeTo} onChange={(e) => setTo(e.target.value)} />
            </label>
            {hasMethodColumn && (
              <label className="text-xs text-muted">
                Cobros de la app
                <select className={`mt-1 block ${inputClass}`} value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="todas">Todas las formas de pago</option>
                  {Object.entries(METHOD_LABELS).map(([v, l]) => (
                    <option key={v} value={v}>
                      Solo {l.toLowerCase()}
                    </option>
                  ))}
                  <option value="sin">Sin forma de pago indicada</option>
                </select>
              </label>
            )}
            <label className="text-xs text-muted">
              Modo
              <select className={`mt-1 block ${inputClass}`} value={mode} onChange={(e) => setMode(e.target.value as "uno" | "dia")}>
                <option value="uno">Cobro a cobro</option>
                <option value="dia">Total por día</option>
              </select>
            </label>
            {mode === "uno" ? (
              <label className="text-xs text-muted">
                Margen de días
                <input
                  type="number"
                  min={0}
                  max={10}
                  className={`mt-1 block w-20 ${inputClass}`}
                  value={tolerance}
                  onChange={(e) => setTolerance(Math.max(0, Number(e.target.value) || 0))}
                />
              </label>
            ) : (
              <label className="text-xs text-muted">
                El banco anota con retraso de (días)
                <input
                  type="number"
                  min={0}
                  max={10}
                  className={`mt-1 block w-20 ${inputClass}`}
                  value={offset}
                  onChange={(e) => setOffset(Math.max(0, Number(e.target.value) || 0))}
                />
              </label>
            )}
            <label className="text-xs text-muted">
              Concepto del banco contiene
              <input className={`mt-1 block w-36 ${inputClass}`} value={include} onChange={(e) => setInclude(e.target.value)} />
            </label>
            <label className="text-xs text-muted">
              No contiene
              <input className={`mt-1 block w-36 ${inputClass}`} value={exclude} onChange={(e) => setExclude(e.target.value)} />
            </label>
            <label className="flex items-center gap-2 pb-2 text-sm text-foreground">
              <input type="checkbox" checked={ignoreReversals} onChange={(e) => setIgnoreReversals(e.target.checked)} />
              Ignorar pruebas y devoluciones
            </label>
            <label className="flex items-center gap-2 pb-2 text-sm text-foreground">
              <input type="checkbox" checked={onlyPositive} onChange={(e) => setOnlyPositive(e.target.checked)} />
              Solo entradas de dinero
            </label>
          </div>
          {!hasMethodColumn && (
            <p className="mt-3 text-xs text-muted">
              La app todavía no guarda la forma de pago (efectivo/tarjeta/Bizum), así que se comparan todos los
              cobros. El efectivo nunca aparecerá en el banco.
            </p>
          )}
        </section>
      )}
          </div>
        </details>
      )}

      {hasFile && columnsReady && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label={`Cobrado en la app (${appRows.length})`} value={eur(appTotal)} />
            <Stat label={`Banco/datáfono (${bankRows.length})`} value={eur(bankTotal)} />
            <Stat
              label="Diferencia (banco − app)"
              value={eur(bankTotal - appTotal)}
              warn={Math.round((bankTotal - appTotal) * 100) !== 0}
            />
          </div>

          {(cancelled.length > 0 || alreadyImported.length > 0) && (
            <p className="text-xs text-muted">
              {cancelled.length > 0 &&
                `Apartados ${cancelled.length} apuntes que se anulan entre sí (cargo y devolución del mismo importe): ${cancelled
                  .map((r) => `${fmtDate(r.date)} ${eur(r.amount)}`)
                  .join(", ")}. `}
              {alreadyImported.length > 0 && `${alreadyImported.length} apuntes de este extracto ya se registraron en la app desde aquí.`}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={exportResult}
              className="rounded-xl border border-border px-4 py-2 text-sm font-semibold text-foreground hover:border-accent hover:text-accent"
            >
              Descargar resultado (CSV)
            </button>
          </div>

          {source === "banco" && (
            <MonthClosing
              bankRows={parsed.rows}
              payments={payments}
              closings={closings}
              appBalance={appBalance}
            />
          )}

          {mode === "uno" ? (
            <>
              <Table
                title={`No están en el banco (${oneToOne.onlyApp.length})`}
                hint="Cobros apuntados en la app que no aparecen en el extracto: efectivo, cobros mal apuntados o aún no liquidados."
                headers={["Fecha", "Cobro", "Forma de pago", "Importe"]}
                rows={oneToOne.onlyApp.map((p) => [
                  fmtDate(p.date),
                  p.label,
                  p.method ? METHOD_LABELS[p.method] : "—",
                  eur(p.amount),
                ])}
              />
              <Table
                title={`No están en la app (${oneToOne.onlyBank.length})`}
                hint="Entradas del banco/datáfono sin cobro equivalente en la app: cobros que nadie apuntó, o abonos agrupados (prueba el modo Total por día)."
                headers={["Fila", "Fecha", "Concepto", "Importe"]}
                rows={oneToOne.onlyBank.map((r) => [String(r.index), fmtDate(r.date), r.concept, eur(r.amount)])}
              />
              {source !== "tpv" && (
                <BankImport
                  key={oneToOne.onlyBank.map(bankRef).join("|")}
                  rows={oneToOne.onlyBank.filter((r) => !/comercia/i.test(r.concept))}
                  members={members}
                  pending={pendingPayments}
                />
              )}
              <Table
                title={`Cuadran (${oneToOne.matches.length})`}
                hint="Mismo importe y fecha dentro del margen. «Nombre» indica que el nombre del socio aparece en el concepto del banco; si no, revisa que sea el pago correcto."
                headers={["Fecha app", "Cobro", "Fecha banco", "Concepto banco", "Importe", "Nombre"]}
                rows={oneToOne.matches.map((m) => [
                  fmtDate(m.app.date),
                  m.app.label,
                  fmtDate(m.bank.date),
                  m.bank.concept,
                  eur(m.app.amount),
                  m.nameMatch ? "✓" : "—",
                ])}
              />
            </>
          ) : (
            <Table
              title="Totales por día"
              hint="Los abonos del datáfono se asignan al día de las ventas que indica su concepto (ON … DDMM); si no lo traen, a su fecha menos el retraso indicado. Una diferencia pequeña y constante puede ser la comisión."
              headers={["Día", "App", "Banco/datáfono", "Diferencia"]}
              rows={daily.map((d) => [fmtDate(d.date), eur(d.app), eur(d.bank), eur(d.diff)])}
              highlight={daily.map((d) => Math.round(d.diff * 100) !== 0)}
            />
          )}
        </>
      )}
    </div>
  );
}

type Member = { id: string; full_name: string };
export type OpenPending = { id: string; member_id: string; concept: string; amount: number; due_date: string };
type Kind = BankImportItem["kind"] | "nada";
// suggestedId: socio que propuso la app por el nombre del banco ("" si
// no encontró ninguno claro). Si el socio elegido no coincide, la línea
// se marca como dudosa y se pide confirmación antes de guardar.
type Draft = {
  kind: Kind;
  memberId: string;
  months: number;
  pendingId: string;
  suggestedId: string;
  expenseType: ExpenseType;
};
type ExpenseType = "compra_ordinaria" | "compra_evento" | "compra_grande" | "urgencia";
const EXPENSE_LABELS: Record<ExpenseType, string> = {
  compra_ordinaria: "Compra ordinaria",
  compra_evento: "Compra de evento",
  compra_grande: "Compra grande",
  urgencia: "Urgencia",
};
export type Closing = {
  month: string;
  app_net: number;
  bank_net: number | null;
  bank_balance: number | null;
  note: string | null;
  closed_at: string;
};

// Propuesta para registrar en la app lo que ha llegado por el banco y no
// está apuntado. Tesorería revisa cada línea (socio, tipo y meses) y
// confirma; nada se guarda hasta pulsar el botón.
function BankImport({ rows, members, pending }: { rows: BankRow[]; members: Member[]; pending: OpenPending[] }) {
  const router = useRouter();
  const [fee, setFee] = useState(25);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const memberName = (id: string) => members.find((m) => m.id === id)?.full_name ?? "Socio";
  const pendingLabel = (p: OpenPending) =>
    `${memberName(p.member_id)} · ${p.concept} · ${Number(p.amount).toFixed(2)} € (antes del ${fmtDate(p.due_date)})`;
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    const usedPending = new Set<string>();
    return rows.map((r) => {
      if (r.amount < 0) {
        return { kind: "gasto" as Kind, memberId: "", months: 1, pendingId: "", suggestedId: "", expenseType: "compra_ordinaria" as ExpenseType };
      }
      const member = suggestMember(r.concept, members);
      // Plazo de alta fraccionada del mismo socio y mismo importe: el más
      // antiguo sin asignar.
      const plazo = member
        ? pending.find(
            (p) =>
              p.member_id === member.id &&
              Math.round(p.amount * 100) === Math.round(r.amount * 100) &&
              !usedPending.has(p.id),
          )
        : undefined;
      if (plazo) {
        usedPending.add(plazo.id);
        return {
          kind: "plazo" as Kind,
          memberId: member!.id,
          months: 1,
          pendingId: plazo.id,
          suggestedId: member!.id,
          expenseType: "compra_ordinaria" as ExpenseType,
        };
      }
      const months = r.amount / 25;
      const isCuota = member !== null && Number.isInteger(months) && months >= 1 && months <= 12;
      return {
        kind: (isCuota ? "cuota" : "alta") as Kind,
        memberId: member?.id ?? "",
        months: isCuota ? months : 1,
        pendingId: "",
        suggestedId: member?.id ?? "",
        expenseType: "compra_ordinaria" as ExpenseType,
      };
    });
  });

  const [confirming, setConfirming] = useState(false);

  if (rows.length === 0) return null;

  const update = (i: number, patch: Partial<Draft>) => {
    setConfirming(false);
    setDrafts((d) => d.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  };
  const needsMember = (d: Draft) => d.kind === "cuota" || d.kind === "saldo" || d.kind === "plazo";
  const plazoMember = (d: Draft) => pending.find((p) => p.id === d.pendingId)?.member_id ?? "";
  // Dudosa: la app no reconoció el nombre del banco o se eligió otro socio.
  const isDoubtful = (d: Draft) => {
    if (d.kind === "nada" || d.kind === "alta" || d.kind === "gasto") return false;
    const chosen = d.kind === "plazo" ? plazoMember(d) : d.memberId;
    return !d.suggestedId || chosen !== d.suggestedId;
  };

  const selected = drafts.map((d, i) => ({ d, r: rows[i] })).filter(({ d }) => d.kind !== "nada");
  const missingMember = selected.some(({ d }) => (d.kind === "cuota" || d.kind === "saldo") && !d.memberId);
  const doubtful = selected.filter(({ d }) => needsMember(d) && isDoubtful(d));
  const missingPending = selected.some(({ d }) => d.kind === "plazo" && !d.pendingId);
  const pendingTwice =
    new Set(selected.filter(({ d }) => d.kind === "plazo").map(({ d }) => d.pendingId)).size !==
    selected.filter(({ d }) => d.kind === "plazo").length;

  async function submit() {
    setSaving(true);
    setMessage(null);
    const items: BankImportItem[] = selected.map(({ d, r }) => ({
      kind: d.kind as BankImportItem["kind"],
      expenseType: d.kind === "gasto" ? d.expenseType : null,
      memberId: d.memberId || null,
      amount: r.amount,
      date: r.date,
      months: d.months,
      pendingId: d.kind === "plazo" ? d.pendingId : null,
      label: r.concept,
      ref: bankRef(r),
    }));
    const result = await importBankPayments(items);
    setSaving(false);
    if (result.error) {
      setMessage(result.error);
      return;
    }
    setConfirming(false);
    setMessage(
      `Registrados ${result.created} movimientos.` +
        (result.skipped ? ` ${result.skipped} ya estaban apuntados y no se han duplicado.` : ""),
    );
    router.refresh();
  }

  return (
    <section className="rounded-[18px] border border-accent bg-card p-4">
      <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">Registrar en la app</p>
      <p className="mb-3 text-xs text-muted">
        Revisa cada línea y pulsa el botón para apuntarlas en Tesorería. Los cargos se apuntan como gasto. Una cuota de varios meses se reparte en
        una cuota por mes. Un alta se guarda como «Alta» en la cuenta de la asociación (no da saldo para consumiciones).
      </p>
      <label className="mb-3 block text-xs text-muted">
        Cuota mensual (€)
        <input
          type="number"
          min={1}
          step="0.01"
          className={`mt-1 block w-24 ${inputClass}`}
          value={fee}
          onChange={(e) => {
            const f = Number(e.target.value) || 0;
            setFee(f);
            setDrafts((d) =>
              d.map((x, i) =>
                x.kind === "cuota" && f > 0 && Number.isInteger(rows[i].amount / f)
                  ? { ...x, months: rows[i].amount / f }
                  : x,
              ),
            );
          }}
        />
      </label>
      <div className="flex flex-col gap-2">
        {rows.map((r, i) => {
          const d = drafts[i];
          return (
            <div key={i} className="flex flex-wrap items-center gap-2 border-b border-border pb-2 last:border-0">
              {isDoubtful(d) && (
                <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">Revisar</span>
              )}
              <span className="w-24 text-sm text-foreground">{fmtDate(r.date)}</span>
              <span className="min-w-40 flex-1 text-sm text-foreground">{r.concept}</span>
              <span className="w-24 text-right text-sm font-semibold text-foreground">{eur(r.amount)}</span>
              {r.amount < 0 ? (
                <>
                  <select className={inputClass} value={d.kind} onChange={(e) => update(i, { kind: e.target.value as Kind })}>
                    <option value="gasto">Gasto</option>
                    <option value="nada">No registrar</option>
                  </select>
                  {d.kind === "gasto" && (
                    <select
                      className={inputClass}
                      value={d.expenseType}
                      onChange={(e) => update(i, { expenseType: e.target.value as ExpenseType })}
                    >
                      {Object.entries(EXPENSE_LABELS).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  )}
                </>
              ) : (
                <select className={inputClass} value={d.kind} onChange={(e) => update(i, { kind: e.target.value as Kind })}>
                  <option value="cuota">Cuota</option>
                  <option value="alta">Alta</option>
                  <option value="saldo">Saldo consumiciones</option>
                  {pending.length > 0 && <option value="plazo">Plazo alta fraccionada</option>}
                  <option value="nada">No registrar</option>
                </select>
              )}
              {d.kind === "plazo" && (
                <select className={inputClass} value={d.pendingId} onChange={(e) => update(i, { pendingId: e.target.value })}>
                  <option value="">Elige plazo…</option>
                  {pending.map((p) => (
                    <option key={p.id} value={p.id}>
                      {pendingLabel(p)}
                    </option>
                  ))}
                </select>
              )}
              {(d.kind === "cuota" || d.kind === "saldo") && (
                <select className={inputClass} value={d.memberId} onChange={(e) => update(i, { memberId: e.target.value })}>
                  <option value="">Elige socio…</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.full_name}
                    </option>
                  ))}
                </select>
              )}
              {d.kind === "cuota" && (
                <label className="flex items-center gap-1 text-xs text-muted">
                  <input
                    type="number"
                    min={1}
                    max={24}
                    className={`w-16 ${inputClass}`}
                    value={d.months}
                    onChange={(e) => update(i, { months: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
                  />
                  meses
                </label>
              )}
            </div>
          );
        })}
      </div>
      {confirming && (
        <div className="mt-3 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm text-foreground">
          <p className="mb-1 font-semibold text-warning">Antes de guardar, comprueba estos pagos:</p>
          <p className="mb-2 text-xs text-muted">
            La app no ha reconocido el nombre del banco o has elegido otro socio. Si es correcto, pulsa
            «Confirmar y registrar»; si no, corrígelo arriba.
          </p>
          <ul className="flex flex-col gap-1">
            {doubtful.map(({ d, r }, k) => (
              <li key={k}>
                {fmtDate(r.date)} · {r.concept} · {eur(r.amount)} →{" "}
                <strong>
                  {d.kind === "plazo"
                    ? (pending.find((p) => p.id === d.pendingId) ? pendingLabel(pending.find((p) => p.id === d.pendingId)!) : "—")
                    : `${memberName(d.memberId)} (${d.kind === "cuota" ? `cuota, ${d.months} ${d.months === 1 ? "mes" : "meses"}` : "saldo"})`}
                </strong>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setConfirming(false)} className="mt-2 text-xs font-semibold text-muted hover:text-foreground">
            Volver a revisar
          </button>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={saving || selected.length === 0 || missingMember || missingPending || pendingTwice}
          onClick={() => (doubtful.length > 0 && !confirming ? setConfirming(true) : submit())}
          className="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-50"
        >
          {saving
            ? "Guardando..."
            : confirming
              ? `Confirmar y registrar ${selected.length}`
              : `Registrar ${selected.length} en Tesorería`}
        </button>
        {missingMember && <span className="text-xs text-warning">Falta elegir el socio en alguna cuota o ingreso.</span>}
        {missingPending && <span className="text-xs text-warning">Falta elegir el plazo en alguna línea.</span>}
        {pendingTwice && <span className="text-xs text-warning">Hay un mismo plazo elegido dos veces.</span>}
        {message && <span className="text-sm text-foreground">{message}</span>}
      </div>
    </section>
  );
}

const MONTH_NAMES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
function monthLabel(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

// Cierre de mes: compara lo que dice el banco con el libro de la app en
// ese mes y, cuando cuadra, un admin lo cierra (la base de datos impide
// tocar movimientos de un mes cerrado). Solo con el extracto del banco.
function MonthClosing({
  bankRows,
  payments,
  closings,
  appBalance,
}: {
  bankRows: BankRow[];
  payments: AppPayment[];
  closings: Closing[];
  appBalance: number;
}) {
  const router = useRouter();
  const months = [...new Set(bankRows.map((r) => r.date.slice(0, 7)))].sort().reverse();
  const [month, setMonth] = useState(months[0] ?? "");
  const [note, setNote] = useState("");
  const [confirmDiff, setConfirmDiff] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (!month) return null;
  const closing = closings.find((c) => c.month.startsWith(month));
  const bankMonth = bankRows.filter((r) => r.date.startsWith(month));
  const bankIn = bankMonth.filter((r) => r.amount > 0).reduce((a, r) => a + r.amount, 0);
  const bankOut = bankMonth.filter((r) => r.amount < 0).reduce((a, r) => a + r.amount, 0);
  const bankNet = bankIn + bankOut;
  // El efectivo nunca pasa por el banco: se deja fuera de la comparación.
  const appMonth = payments.filter((p) => p.date.startsWith(month) && p.method !== "efectivo");
  const appIn = appMonth.filter((p) => p.amount > 0).reduce((a, p) => a + p.amount, 0);
  const appOut = appMonth.filter((p) => p.amount < 0).reduce((a, p) => a + p.amount, 0);
  const appNet = appIn + appOut;
  const diff = Math.round((bankNet - appNet) * 100) / 100;
  const bankBalance = monthEndBalance(bankRows, month);
  // El mes del extracto puede no venir completo (p. ej. el mes en curso).
  const firstBankDay = bankMonth.reduce((m, r) => (r.date < m ? r.date : m), `${month}-31`);

  async function onClose() {
    if (diff !== 0 && !confirmDiff) {
      setConfirmDiff(true);
      return;
    }
    setSaving(true);
    setMessage(null);
    const r = await closeMonth({ month, bankNet, bankBalance, note });
    setSaving(false);
    setConfirmDiff(false);
    if (r.error) setMessage(r.error);
    else router.refresh();
  }

  async function onReopen() {
    setSaving(true);
    setMessage(null);
    const r = await reopenMonth(month);
    setSaving(false);
    if (r.error) setMessage(r.error);
    else router.refresh();
  }

  return (
    <section className="rounded-[18px] border border-border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-wide text-muted">Cierre de mes</p>
        <select className={inputClass} value={month} onChange={(e) => { setMonth(e.target.value); setConfirmDiff(false); }}>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label={`Banco en ${monthLabel(month)} (entradas ${eur(bankIn)} · cargos ${eur(bankOut)})`} value={eur(bankNet)} />
        <Stat label={`App en ${monthLabel(month)} sin efectivo (ingresos ${eur(appIn)} · gastos ${eur(appOut)})`} value={eur(appNet)} />
        <Stat label="Diferencia del mes (banco − app)" value={eur(diff)} warn={diff !== 0} />
      </div>
      <p className="mt-3 text-xs text-muted">
        Saldo del banco a fin de mes: <strong>{bankBalance === null ? "—" : eur(bankBalance)}</strong> · Saldo actual
        de la caja en la app (incluye efectivo): <strong>{eur(appBalance)}</strong>
        {firstBankDay > `${month}-01` && ` · Ojo: el extracto empieza el ${fmtDate(firstBankDay)}, puede que falten días del mes.`}
      </p>

      {closing ? (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-foreground">
          <span>
            Cerrado el {new Date(closing.closed_at).toLocaleDateString("es-ES")} (app {eur(Number(closing.app_net))}
            {closing.bank_net !== null && ` · banco ${eur(Number(closing.bank_net))}`}){closing.note ? ` · ${closing.note}` : ""}.
          </span>
          <button type="button" disabled={saving} onClick={onReopen} className="text-xs font-semibold text-muted hover:text-foreground disabled:opacity-50">
            Reabrir mes
          </button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-xs text-muted">
            Nota (opcional)
            <input className={`mt-1 block w-64 ${inputClass}`} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accent-foreground hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Guardando..." : confirmDiff ? "Cerrar igualmente" : `Cerrar ${monthLabel(month)}`}
          </button>
          {confirmDiff && (
            <span className="text-xs text-warning">
              Hay {eur(diff)} de diferencia. Si cierras, ese mes ya no se podrá tocar hasta reabrirlo.
            </span>
          )}
        </div>
      )}
      {message && <p className="mt-2 text-sm text-red-600">{message}</p>}
    </section>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-[18px] border border-border bg-card p-3.5">
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-1 text-base font-bold ${warn ? "text-warning" : "text-foreground"}`}>{value}</p>
    </div>
  );
}

function Table({
  title,
  hint,
  headers,
  rows,
  highlight,
}: {
  title: string;
  hint?: string;
  headers: string[];
  rows: string[][];
  highlight?: boolean[];
}) {
  return (
    <section>
      <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">{title}</p>
      {hint && <p className="mb-2 text-xs text-muted">{hint}</p>}
      <div className="overflow-x-auto rounded-[18px] border border-border bg-card">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted">
              {headers.map((h) => (
                <th key={h} className="px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className={`border-b border-border last:border-0 ${highlight?.[i] ? "text-warning" : "text-foreground"}`}>
                {r.map((c, j) => (
                  <td key={j} className="px-3 py-2">
                    {c}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={headers.length} className="px-3 py-4 text-center text-muted">
                  Nada.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
