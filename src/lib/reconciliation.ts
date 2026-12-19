// Conciliación de los cobros registrados en la app con un extracto del
// banco o del datáfono. Todo se hace en el navegador: el fichero que sube
// tesorería no se guarda en ningún sitio.
//
// No sabemos todavía qué banco ni qué formato de extracto usa el club,
// así que aquí no se asume ninguno: se lee cualquier CSV (separador ";",
// "," o tabulador), se adivinan las columnas de fecha/importe/concepto
// por el nombre de la cabecera y el usuario puede corregirlas a mano.

export type AppPayment = {
  id: string;
  date: string; // yyyy-mm-dd
  amount: number;
  label: string;
  method: string | null;
};

export type BankRow = {
  index: number; // fila del fichero (1 = primera)
  date: string; // yyyy-mm-dd
  amount: number;
  concept: string;
};

// ---------------------------------------------------------------------
// Lectura del CSV
// ---------------------------------------------------------------------

function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 30).join("\n");
  const candidates = [";", ",", "\t"];
  let best = ";";
  let bestCount = -1;
  for (const d of candidates) {
    const count = sample.split(d).length - 1;
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(clean);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c !== ""));
}

// Muchos bancos ponen unas líneas de cabecera (titular, cuenta, fechas)
// antes de la tabla. Se toma como cabecera la primera fila que tiene
// tantas columnas como la mayoría de filas del fichero.
export function guessHeaderRow(rows: string[][]): number {
  const counts = new Map<number, number>();
  for (const r of rows) counts.set(r.length, (counts.get(r.length) ?? 0) + 1);
  let modal = 0;
  let modalCount = -1;
  for (const [len, n] of counts) {
    if (n > modalCount || (n === modalCount && len > modal)) {
      modal = len;
      modalCount = n;
    }
  }
  const idx = rows.findIndex((r) => r.length === modal);
  return idx === -1 ? 0 : idx;
}

export type ColumnGuess = { date: number; amount: number; concept: number };

export function guessColumns(headers: string[]): ColumnGuess {
  const norm = headers.map((h) =>
    h
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, ""),
  );
  const find = (re: RegExp) => norm.findIndex((h) => re.test(h));
  let date = find(/f\.?\s*operacion|fecha operacion|fecha/);
  if (date === -1) date = find(/date|f\.?\s*valor|dia/);
  let amount = find(/importe|amount|cantidad/);
  if (amount === -1) amount = find(/total|euros|eur/);
  const concept = find(/concepto|descripcion|detalle|movimiento|comercio|observ/);
  return { date, amount, concept };
}

// ---------------------------------------------------------------------
// Formatos españoles de importe y fecha
// ---------------------------------------------------------------------

export function parseAmount(raw: string): number | null {
  if (!raw) return null;
  let s = raw.replace(/[€\s\u00a0]|EUR/gi, "");
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1);
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma !== -1 && lastDot !== -1) {
    // El último separador es el decimal: 1.234,56 o 1,234.56
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (lastComma !== -1) {
    s = s.replace(/,/g, (m, offset) => (offset === lastComma ? "." : ""));
  } else if ((s.match(/\./g) ?? []).length > 1) {
    s = s.replace(/\./g, "");
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return negative ? -n : n;
}

export function parseDate(raw: string): string | null {
  if (!raw) return null;
  const s = raw.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return toIso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    return toIso(year, Number(m[2]), Number(m[1]));
  }
  return null;
}

function toIso(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function rowsToBankRows(
  rows: string[][],
  headerRow: number,
  cols: ColumnGuess,
): { rows: BankRow[]; skipped: number } {
  const out: BankRow[] = [];
  let skipped = 0;
  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    const date = parseDate(r[cols.date] ?? "");
    const amount = parseAmount(r[cols.amount] ?? "");
    if (!date || amount === null) {
      skipped++;
      continue;
    }
    out.push({
      index: i + 1,
      date,
      amount,
      concept: cols.concept >= 0 ? (r[cols.concept] ?? "") : "",
    });
  }
  return { rows: out, skipped };
}

// ---------------------------------------------------------------------
// Cruce
// ---------------------------------------------------------------------

const cents = (n: number) => Math.round(n * 100);

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export type Match = { app: AppPayment; bank: BankRow; daysApart: number };

// Cobro a cobro: mismo importe al céntimo y como mucho `toleranceDays`
// de diferencia entre fechas (el banco suele anotar los cobros con
// tarjeta uno o varios días después). Si hay varios candidatos se elige
// el más cercano en fecha.
export function matchOneToOne(app: AppPayment[], bank: BankRow[], toleranceDays: number) {
  const pairs: { a: number; b: number; diff: number }[] = [];
  app.forEach((p, a) => {
    bank.forEach((r, b) => {
      if (cents(p.amount) !== cents(r.amount)) return;
      const diff = Math.abs(dayDiff(r.date, p.date));
      if (diff <= toleranceDays) pairs.push({ a, b, diff });
    });
  });
  pairs.sort((x, y) => x.diff - y.diff || x.a - y.a || x.b - y.b);

  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const matches: Match[] = [];
  for (const { a, b, diff } of pairs) {
    if (usedA.has(a) || usedB.has(b)) continue;
    usedA.add(a);
    usedB.add(b);
    matches.push({ app: app[a], bank: bank[b], daysApart: diff });
  }
  return {
    matches: matches.sort((x, y) => x.app.date.localeCompare(y.app.date)),
    onlyApp: app.filter((_, i) => !usedA.has(i)),
    onlyBank: bank.filter((_, i) => !usedB.has(i)),
  };
}

export type DailyRow = { date: string; app: number; bank: number; diff: number };

// Por día: útil cuando el datáfono liquida en el banco un único abono
// con la suma de los cobros del día (y a veces con la comisión ya
// descontada). `bankOffsetDays` desplaza las fechas del banco hacia
// atrás para alinear el abono con el día en que se cobró.
export function dailyTotals(app: AppPayment[], bank: BankRow[], bankOffsetDays: number): DailyRow[] {
  const map = new Map<string, { app: number; bank: number }>();
  const get = (d: string) => {
    let v = map.get(d);
    if (!v) {
      v = { app: 0, bank: 0 };
      map.set(d, v);
    }
    return v;
  };
  for (const p of app) get(p.date).app += cents(p.amount);
  for (const r of bank) get(shiftDate(r.date, -bankOffsetDays)).bank += cents(r.amount);
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({ date, app: v.app / 100, bank: v.bank / 100, diff: (v.bank - v.app) / 100 }));
}
