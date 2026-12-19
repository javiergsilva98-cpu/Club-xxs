// Lector mínimo de Excel moderno (.xlsx) sin dependencias: un .xlsx es un
// ZIP con XML dentro. Se lee la primera hoja y se devuelve como filas de
// texto, igual que readXls() para el formato antiguo. Usa
// DecompressionStream (navegadores actuales y Node 18+).

type ZipEntry = { name: string; method: number; compSize: number; offset: number };

function listZip(buf: ArrayBuffer): ZipEntry[] {
  const v = new DataView(buf);
  // Fin del directorio central: firma 0x06054b50 en los últimos ~64 KB.
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("El fichero .xlsx está dañado (no es un ZIP válido).");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder("utf-8");
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const compSize = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const offset = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    out.push({ name, method, compSize, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function readEntry(buf: ArrayBuffer, e: ZipEntry): Promise<string> {
  const v = new DataView(buf);
  const nameLen = v.getUint16(e.offset + 26, true);
  const extraLen = v.getUint16(e.offset + 28, true);
  const start = e.offset + 30 + nameLen + extraLen;
  const data = new Uint8Array(buf.slice(start, start + e.compSize));
  if (e.method === 0) return new TextDecoder("utf-8").decode(data);
  if (e.method !== 8) throw new Error("El .xlsx usa una compresión no soportada.");
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

function unescapeXml(s: string): string {
  return s.replace(/&(lt|gt|amp|quot|apos|#x[0-9a-fA-F]+|#\d+);/g, (_, ent: string) => {
    switch (ent) {
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "amp":
        return "&";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default:
        return String.fromCodePoint(ent[1] === "x" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10));
    }
  });
}

// Texto de un <si> o <is>: junta todos los <t> (texto con formato).
function textOf(xml: string): string {
  let out = "";
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1];
  return unescapeXml(out);
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export async function readXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const entries = listZip(buf);
  const byName = new Map(entries.map((e) => [e.name.replace(/^\//, ""), e]));
  const get = async (name: string) => {
    const e = byName.get(name);
    return e ? readEntry(buf, e) : null;
  };

  // Primera hoja según workbook.xml y sus relaciones.
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wb = await get("xl/workbook.xml");
  const rels = await get("xl/_rels/workbook.xml.rels");
  const rid = wb?.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
  if (rid && rels) {
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${rid}"`));
    const target = rel?.match(/Target="([^"]+)"/)?.[1];
    if (target) sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  }
  const sheet = await get(sheetPath);
  if (!sheet) throw new Error("No se encuentra ninguna hoja en el .xlsx.");

  const sstXml = await get("xl/sharedStrings.xml");
  const sst = sstXml ? [...sstXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1])) : [];

  const rows: string[][] = [];
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(rm[1].match(/\br="(\d+)"/)?.[1] ?? rows.length + 1) - 1;
    const row: string[] = [];
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const body = cm[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const c = ref ? colIndex(ref) : row.length;
      const t = attrs.match(/\bt="([^"]+)"/)?.[1];
      const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let val = "";
      if (t === "s") val = raw !== undefined ? (sst[Number(raw)] ?? "") : "";
      else if (t === "inlineStr") val = textOf(body);
      else if (raw !== undefined) val = t === "b" ? (raw === "1" ? "TRUE" : "FALSE") : unescapeXml(raw);
      while (row.length < c) row.push("");
      row[c] = val;
    }
    while (rows.length < r) rows.push([]);
    rows[r] = row;
  }
  // Google Sheets guarda cientos de filas vacías al final: fuera.
  while (rows.length > 0 && (rows[rows.length - 1] ?? []).every((v) => v.trim() === "")) rows.pop();
  // Mismo ancho en todas las filas, como readXls().
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  return rows.map((r) => {
    const out = r.slice();
    while (out.length < width) out.push("");
    return out;
  });
}
