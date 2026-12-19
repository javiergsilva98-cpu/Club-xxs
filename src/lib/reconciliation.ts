// Conciliación de los cobros registrados en la app con un extracto del
// banco o del datáfono. Todo se hace en el navegador: el fichero que sube
// tesorería no se guarda en ningún sitio.
//
// Se lee cualquier CSV (separador ";", "," o tabulador) o la descarga
// .xls del banco (ver lib/xls.ts), se adivinan las columnas de
// fecha/importe/concepto por el nombre de la cabecera y el usuario puede
// corregirlas a mano. Probado con la descarga gratuita de movimientos de
// CaixaBank (columnas Fecha, Fecha valor, Movimiento, Más datos,
// Importe, Saldo), donde el datáfono (Comercia Global Payments) aparece
// como un abono diario "ON <nº comercio> <DDMM>".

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
  balance: number | null; // columna "Saldo" del banco, si la hay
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
// antes de la tabla. Se toma como cabecera la primera fila en la que se
// reconocen las columnas de fecha e importe; si ninguna, la primera con
// tantas celdas rellenas como la mayoría de filas del fichero.
export function guessHeaderRow(rows: string[][]): number {
  const byName = rows.slice(0, 30).findIndex((r) => {
    const g = guessColumns(r);
    return g.date >= 0 && g.amount >= 0;
  });
  if (byName !== -1) return byName;

  const filled = rows.map((r) => r.filter((c) => c !== "").length);
  const counts = new Map<number, number>();
  for (const n of filled) counts.set(n, (counts.get(n) ?? 0) + 1);
  let modal = 0;
  let modalCount = -1;
  for (const [n, k] of counts) {
    if (k > modalCount || (k === modalCount && n > modal)) {
      modal = n;
      modalCount = k;
    }
  }
  const idx = filled.findIndex((n) => n >= modal);
  return idx === -1 ? 0 : idx;
}

// Qué descarga es, por sus cabeceras:
// - "tpv": listado de operaciones del datáfono (una fila por cobro, con
//   hora, tipo Venta/Devolución y los 4 últimos dígitos de la tarjeta).
// - "banco": movimientos de la cuenta (el datáfono aparece como un
//   abono diario y las transferencias traen el nombre de quien paga).
export function detectSource(headers: string[]): "tpv" | "banco" | "otro" {
  const h = headers.join(" ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/tarjeta/.test(h) && /tipo operacion|terminal/.test(h)) return "tpv";
  if (/saldo|mas datos|fecha valor/.test(h)) return "banco";
  return "otro";
}

export type ColumnGuess = { date: number; amount: number; concept: number[]; balance?: number };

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
  const balance = find(/^saldo/);
  const concept = norm
    .map((h, i) => (/concepto|descripcion|detalle|movimiento|mas datos|comercio|observ|ordenante|beneficiario|tipo operacion|tarjeta|estado/.test(h) ? i : -1))
    .filter((i) => i >= 0 && i !== date && i !== amount && i !== balance);
  return { date, amount, concept, balance };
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
  // Número de serie de Excel (días desde el 30/12/1899): así llegan las
  // fechas al leer un .xls. Se acotan a 1954-2119 para no confundir un
  // importe con una fecha.
  if (/^\d{5}$/.test(s)) {
    const serial = Number(s);
    if (serial >= 20000 && serial <= 80000) {
      const d = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
      return d.toISOString().slice(0, 10);
    }
  }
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
      concept: cols.concept
        .map((c) => r[c] ?? "")
        .filter(Boolean)
        .join(" · "),
      balance: cols.balance !== undefined && cols.balance >= 0 ? parseAmount(r[cols.balance] ?? "") : null,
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

export type Match = { app: AppPayment; bank: BankRow; daysApart: number; nameMatch: boolean };

function words(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3),
  );
}

// Palabras del nombre (de 3 letras o más) que aparecen a la vez en el
// cobro de la app y en el concepto del banco.
function nameScore(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
}

// Cobro a cobro: mismo importe al céntimo y como mucho `toleranceDays`
// de diferencia entre fechas. Si hay varios candidatos (p. ej. varias
// altas de 140 € el mismo día) se prefiere el que comparte el nombre del
// socio con el concepto del banco (las transferencias traen el nombre de
// quien paga) y, después, el más cercano en fecha.
export function matchOneToOne(app: AppPayment[], bank: BankRow[], toleranceDays: number) {
  const appWords = app.map((p) => words(p.label));
  const bankWords = bank.map((r) => words(r.concept));
  const pairs: { a: number; b: number; diff: number; score: number }[] = [];
  app.forEach((p, a) => {
    bank.forEach((r, b) => {
      if (cents(p.amount) !== cents(r.amount)) return;
      const diff = Math.abs(dayDiff(r.date, p.date));
      if (diff <= toleranceDays) pairs.push({ a, b, diff, score: nameScore(appWords[a], bankWords[b]) });
    });
  });
  pairs.sort((x, y) => y.score - x.score || x.diff - y.diff || x.a - y.a || x.b - y.b);

  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const matches: Match[] = [];
  for (const { a, b, diff, score } of pairs) {
    if (usedA.has(a) || usedB.has(b)) continue;
    usedA.add(a);
    usedB.add(b);
    matches.push({ app: app[a], bank: bank[b], daysApart: diff, nameMatch: score > 0 });
  }
  return {
    matches: matches.sort((x, y) => x.app.date.localeCompare(y.app.date)),
    onlyApp: app.filter((_, i) => !usedA.has(i)),
    onlyBank: bank.filter((_, i) => !usedB.has(i)),
  };
}

export type DailyRow = { date: string; app: number; bank: number; diff: number };

// El abono del datáfono de CaixaBank (Comercia Global Payments) lleva en
// el concepto "ON <nº comercio> <DDMM>". En el extracto real del club
// ese DDMM es el día anterior al de la fecha del abono, así que se toma
// como el día de las ventas. Si el concepto no tiene ese formato se
// devuelve null y se usa el desfase de días configurado.
export function saleDateFromConcept(row: BankRow): string | null {
  const m = row.concept.match(/\bON\s+\d+\s+(\d{2})(\d{2})\b/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  const bankYear = Number(row.date.slice(0, 4));
  const bankMonth = Number(row.date.slice(5, 7));
  // Ventas de diciembre abonadas en enero: año anterior.
  const year = month > bankMonth ? bankYear - 1 : bankYear;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Por día: útil cuando el datáfono liquida en el banco un único abono
// con la suma de los cobros del día (y a veces con la comisión ya
// descontada). Cada abono se asigna al día de las ventas: el que indica
// el concepto si lo trae (saleDateFromConcept) o, si no, su fecha menos
// `bankOffsetDays`.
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
  for (const r of bank) get(saleDateFromConcept(r) ?? shiftDate(r.date, -bankOffsetDays)).bank += cents(r.amount);
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({ date, app: v.app / 100, bank: v.bank / 100, diff: (v.bank - v.app) / 100 }));
}

// ---------------------------------------------------------------------
// Pruebas y devoluciones
// ---------------------------------------------------------------------

// Quita parejas de un cargo y un abono del mismo importe y mismo
// concepto base (p. ej. una prueba del datáfono de 1,20 € y su
// devolución) separadas como mucho `maxDays` días.
export function cancelReversals(rows: BankRow[], maxDays = 7): { kept: BankRow[]; cancelled: BankRow[] } {
  const base = (r: BankRow) =>
    r.concept
      .toLowerCase()
      .replace(/venta|devoluci[oó]n|anulaci[oó]n/g, "")
      .replace(/\s+\d{4}\b/g, "")
      .replace(/\s+/g, " ");
  const used = new Set<number>();
  rows.forEach((a, i) => {
    if (used.has(i) || a.amount <= 0) return;
    const j = rows.findIndex(
      (b, k) =>
        !used.has(k) &&
        k !== i &&
        cents(b.amount) === -cents(a.amount) &&
        base(b) === base(a) &&
        Math.abs(dayDiff(a.date, b.date)) <= maxDays,
    );
    if (j !== -1) {
      used.add(i);
      used.add(j);
    }
  });
  return { kept: rows.filter((_, i) => !used.has(i)), cancelled: rows.filter((_, i) => used.has(i)) };
}

// ---------------------------------------------------------------------
// Registrar en la app lo que llega por el banco
// ---------------------------------------------------------------------

// Referencia que se guarda en la descripción del movimiento creado desde
// el extracto, para no proponer dos veces el mismo apunte del banco si
// se vuelve a subir el fichero (sobre todo cuando una cuota anual se
// reparte en varios movimientos mensuales y ya no casa por importe).
// Incluye el saldo tras el apunte cuando el extracto lo trae: así dos
// apuntes idénticos del mismo día (mismo importe y concepto) siguen
// teniendo referencias distintas, y el mismo apunte en dos ficheros que
// se solapan en fechas tiene siempre la misma.
export function bankRef(r: BankRow): string {
  const saldo = r.balance !== null && r.balance !== undefined ? ` s${r.balance.toFixed(2)}` : "";
  return `[banco ${r.date} ${r.amount.toFixed(2)} ${r.concept}${saldo}]`;
}

// Socio cuyo nombre comparte más palabras con el concepto del banco
// (las transferencias traen el nombre de quien paga). Null si ninguno
// comparte al menos dos palabras o si hay empate.
export function suggestMember<T extends { id: string; full_name: string }>(concept: string, members: T[]): T | null {
  const cw = words(concept);
  let best: T | null = null;
  let bestScore = 0;
  let tie = false;
  for (const m of members) {
    const score = nameScore(words(m.full_name), cw);
    if (score > bestScore) {
      best = m;
      bestScore = score;
      tie = false;
    } else if (score === bestScore && score > 0) {
      tie = true;
    }
  }
  return bestScore >= 2 && !tie ? best : null;
}

// ---------------------------------------------------------------------
// Cierre de mes
// ---------------------------------------------------------------------

// Saldo del banco al final del mes según la columna "Saldo" del
// extracto: el del último apunte del mes. Los bancos listan del más
// nuevo al más antiguo (o al revés); dentro del mismo día se usa el
// orden del fichero para saber cuál fue el último.
export function monthEndBalance(rows: BankRow[], month: string): number | null {
  const inMonth = rows.filter((r) => r.date.startsWith(month) && r.balance !== null);
  if (inMonth.length === 0) return null;
  const descending = rows.length > 1 && rows[0].date >= rows[rows.length - 1].date;
  const maxDate = inMonth.reduce((m, r) => (r.date > m ? r.date : m), inMonth[0].date);
  const lastDay = inMonth.filter((r) => r.date === maxDate);
  const last = descending
    ? lastDay.reduce((a, b) => (a.index < b.index ? a : b))
    : lastDay.reduce((a, b) => (a.index > b.index ? a : b));
  return last.balance;
}
