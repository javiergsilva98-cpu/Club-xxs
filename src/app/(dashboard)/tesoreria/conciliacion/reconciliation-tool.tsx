"use client";

import { useMemo, useState } from "react";
import { toCsv } from "@/lib/csv";
import {
  type AppPayment,
  type ColumnGuess,
  dailyTotals,
  guessColumns,
  guessHeaderRow,
  matchOneToOne,
  parseCsv,
  rowsToBankRows,
} from "@/lib/reconciliation";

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
}: {
  payments: AppPayment[];
  hasMethodColumn: boolean;
}) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [rawRows, setRawRows] = useState<string[][]>([]);
  const [headerRow, setHeaderRow] = useState(0);
  const [cols, setCols] = useState<ColumnGuess>({ date: -1, amount: -1, concept: -1 });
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
    let text = new TextDecoder("utf-8").decode(buf);
    if (text.includes("\uFFFD")) text = new TextDecoder("windows-1252").decode(buf);
    const rows = parseCsv(text);
    const h = guessHeaderRow(rows);
    setFileName(file.name);
    setRawRows(rows);
    setHeaderRow(h);
    setCols(guessColumns(rows[h] ?? []));
    setFrom("");
    setTo("");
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

  const bankRows = parsed.rows.filter((r) => inRange(r.date) && (!onlyPositive || r.amount > 0));
  const appRows = payments.filter(
    (p) =>
      inRange(p.date) &&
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
        ]),
      ];
      download(
        `conciliacion-${rangeFrom}-${rangeTo}.csv`,
        toCsv(
          ["Resultado", "Fecha app", "Cobro app", "Forma de pago", "Importe app (€)", "Fecha banco", "Concepto banco", "Importe banco (€)"],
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
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">1. Fichero del banco o datáfono</p>
        <input
          type="file"
          accept=".csv,.txt,text/csv"
          onChange={(e) => onFile(e.target.files?.[0])}
          className="block w-full text-sm text-foreground file:mr-3 file:rounded-xl file:border-0 file:bg-accent file:px-4 file:py-2 file:text-sm file:font-semibold file:text-accent-foreground"
        />
        <p className="mt-2 text-xs text-muted">
          Formato CSV. Si el banco solo da Excel (.xls/.xlsx), ábrelo y usa &quot;Guardar como → CSV&quot;.
        </p>
        {fileName && (
          <p className="mt-2 text-xs text-muted">
            {fileName}: {parsed.rows.length} movimientos leídos
            {parsed.skipped > 0 && `, ${parsed.skipped} filas ignoradas (sin fecha o importe válidos)`}.
          </p>
        )}
      </section>

      {hasFile && (
        <section className="rounded-[18px] border border-border bg-card p-4">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-muted">2. Columnas (revisa que sean correctas)</p>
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
            {(["date", "amount", "concept"] as const).map((key) => (
              <label key={key} className="text-xs text-muted">
                {key === "date" ? "Fecha" : key === "amount" ? "Importe" : "Concepto (opcional)"}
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
          {!columnsReady && <p className="mt-2 text-sm text-warning">Elige al menos la columna de fecha y la de importe.</p>}
        </section>
      )}

      {hasFile && columnsReady && (
        <section className="rounded-[18px] border border-border bg-card p-4">
          <p className="mb-3 text-xs font-bold uppercase tracking-wide text-muted">3. Qué comparar</p>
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

          <div className="flex justify-end">
            <button
              type="button"
              onClick={exportResult}
              className="rounded-xl border border-border px-4 py-2 text-sm font-semibold text-foreground hover:border-accent hover:text-accent"
            >
              Descargar resultado (CSV)
            </button>
          </div>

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
              <Table
                title={`Cuadran (${oneToOne.matches.length})`}
                headers={["Fecha app", "Cobro", "Fecha banco", "Concepto banco", "Importe"]}
                rows={oneToOne.matches.map((m) => [
                  fmtDate(m.app.date),
                  m.app.label,
                  fmtDate(m.bank.date),
                  m.bank.concept,
                  eur(m.app.amount),
                ])}
              />
            </>
          ) : (
            <Table
              title="Totales por día"
              hint="Si el datáfono descuenta comisión, la diferencia diaria será esa comisión."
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
