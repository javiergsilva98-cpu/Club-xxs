// Lector mínimo de ficheros Excel 97-2003 (.xls, formato BIFF8) para la
// conciliación bancaria. La descarga gratuita de movimientos del banco
// del club viene en este formato.
//
// Se escribe a mano en vez de añadir una dependencia porque el paquete
// "xlsx" de npm está abandonado en una versión con vulnerabilidades
// conocidas, y aquí solo hace falta leer el texto y los números de la
// primera hoja (sin formatos, fórmulas complejas ni varias hojas).
//
// Devuelve la primera hoja como filas de texto. Los números se devuelven
// tal cual (p. ej. "-1.2"); las fechas de Excel llegan como número de
// serie (p. ej. "46375") y las interpreta parseDate().

const END_OF_CHAIN = 0xfffffffe;
const FREE_SECT = 0xffffffff;

function readCfbStream(buf: ArrayBuffer, names: string[]): Uint8Array {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (bytes.length < 512 || sig.some((b, i) => bytes[i] !== b)) {
    throw new Error("No es un fichero Excel .xls válido.");
  }

  const sectorSize = 1 << view.getUint16(0x1e, true);
  const miniSectorSize = 1 << view.getUint16(0x20, true);
  const firstDirSector = view.getUint32(0x30, true);
  const miniCutoff = view.getUint32(0x38, true);
  const firstMiniFat = view.getUint32(0x3c, true);
  let difatSector = view.getUint32(0x44, true);
  const numDifat = view.getUint32(0x48, true);

  const sectorOffset = (n: number) => (n + 1) * sectorSize;

  // Lista de sectores que forman la FAT (DIFAT).
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = view.getUint32(0x4c + i * 4, true);
    if (s !== FREE_SECT && s !== END_OF_CHAIN) fatSectors.push(s);
  }
  for (let d = 0; d < numDifat && difatSector !== END_OF_CHAIN; d++) {
    const off = sectorOffset(difatSector);
    const perSector = sectorSize / 4 - 1;
    for (let i = 0; i < perSector; i++) {
      const s = view.getUint32(off + i * 4, true);
      if (s !== FREE_SECT && s !== END_OF_CHAIN) fatSectors.push(s);
    }
    difatSector = view.getUint32(off + perSector * 4, true);
  }

  const fat: number[] = [];
  for (const s of fatSectors) {
    const off = sectorOffset(s);
    for (let i = 0; i < sectorSize / 4 && off + i * 4 + 4 <= bytes.length; i++) {
      fat.push(view.getUint32(off + i * 4, true));
    }
  }

  const chain = (start: number, table: number[]) => {
    const out: number[] = [];
    let s = start;
    while (s !== END_OF_CHAIN && s < table.length && out.length <= table.length) {
      out.push(s);
      s = table[s];
    }
    return out;
  };

  const readChain = (start: number) => {
    const sectors = chain(start, fat);
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((s, i) => out.set(bytes.subarray(sectorOffset(s), sectorOffset(s) + sectorSize), i * sectorSize));
    return out;
  };

  const dir = readChain(firstDirSector);
  const dirView = new DataView(dir.buffer);
  type Entry = { name: string; type: number; start: number; size: number };
  const entries: Entry[] = [];
  for (let off = 0; off + 128 <= dir.length; off += 128) {
    const nameLen = dirView.getUint16(off + 0x40, true);
    let name = "";
    for (let i = 0; i < Math.max(0, nameLen / 2 - 1); i++) {
      name += String.fromCharCode(dirView.getUint16(off + i * 2, true));
    }
    entries.push({
      name,
      type: dir[off + 0x42],
      start: dirView.getUint32(off + 0x74, true),
      size: dirView.getUint32(off + 0x78, true),
    });
  }

  const entry = entries.find((e) => e.type === 2 && names.includes(e.name));
  if (!entry) throw new Error("El fichero no contiene una hoja de Excel.");

  if (entry.size >= miniCutoff) {
    return readChain(entry.start).subarray(0, entry.size);
  }

  // Flujos pequeños: van en el "mini stream" del directorio raíz.
  const root = entries[0];
  const miniStream = readChain(root.start);
  const miniFatBytes = readChain(firstMiniFat);
  const miniFatView = new DataView(miniFatBytes.buffer);
  const miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat.push(miniFatView.getUint32(i, true));
  const sectors = chain(entry.start, miniFat);
  const out = new Uint8Array(sectors.length * miniSectorSize);
  sectors.forEach((s, i) =>
    out.set(miniStream.subarray(s * miniSectorSize, (s + 1) * miniSectorSize), i * miniSectorSize),
  );
  return out.subarray(0, entry.size);
}

function decodeRk(rk: number): number {
  let v: number;
  if (rk & 0x02) {
    v = rk >> 2;
  } else {
    const b = new DataView(new ArrayBuffer(8));
    b.setUint32(4, rk & 0xfffffffc, true);
    v = b.getFloat64(0, true);
  }
  return rk & 0x01 ? v / 100 : v;
}

function readChars(data: Uint8Array, pos: number, count: number, wide: boolean): string {
  let s = "";
  for (let i = 0; i < count; i++) {
    s += String.fromCharCode(wide ? data[pos + i * 2] | (data[pos + i * 2 + 1] << 8) : data[pos + i]);
  }
  return s;
}

// La tabla de textos compartidos (SST) puede partirse en varios registros
// CONTINUE; si un texto queda cortado, el trozo siguiente empieza con un
// byte que indica si los caracteres son de 1 o 2 bytes.
function parseSst(segments: Uint8Array[]): string[] {
  let seg = 0;
  let pos = 8; // total + únicos
  const strings: string[] = [];
  const unique = segments.length ? new DataView(segments[0].buffer, segments[0].byteOffset).getUint32(4, true) : 0;

  const ensure = () => {
    while (seg < segments.length && pos >= segments[seg].length) {
      seg++;
      pos = 0;
    }
    return seg < segments.length;
  };
  const u8 = () => (ensure() ? segments[seg][pos++] : 0);
  const u16 = () => u8() | (u8() << 8);
  const u32 = () => (u16() | (u16() << 16)) >>> 0;
  const skip = (n: number) => {
    for (let i = 0; i < n; i++) u8();
  };

  for (let k = 0; k < unique && ensure(); k++) {
    const cch = u16();
    const flags = u8();
    let wide = (flags & 0x01) !== 0;
    const runs = flags & 0x08 ? u16() : 0;
    const ext = flags & 0x04 ? u32() : 0;
    let s = "";
    let left = cch;
    while (left > 0) {
      if (!ensure()) break;
      if (pos === 0 && s.length > 0) {
        wide = (segments[seg][pos++] & 0x01) !== 0;
      }
      const avail = Math.floor((segments[seg].length - pos) / (wide ? 2 : 1));
      const n = Math.min(left, avail);
      if (n <= 0) {
        seg++;
        pos = 0;
        continue;
      }
      s += readChars(segments[seg], pos, n, wide);
      pos += n * (wide ? 2 : 1);
      left -= n;
      if (left > 0 && pos >= segments[seg].length) {
        seg++;
        pos = 0;
        if (seg < segments.length) wide = (segments[seg][pos++] & 0x01) !== 0;
      }
    }
    skip(runs * 4 + ext);
    strings.push(s);
  }
  return strings;
}

export function readXls(buf: ArrayBuffer): string[][] {
  let wb: Uint8Array;
  try {
    wb = readCfbStream(buf, ["Workbook", "Book"]);
  } catch (e) {
    throw e instanceof Error ? e : new Error("No se pudo leer el fichero.");
  }
  const view = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);

  let sst: string[] = [];
  const sstSegments: Uint8Array[] = [];
  let inSst = false;
  let bofCount = 0;
  let pendingFormula: { r: number; c: number } | null = null;
  const cells = new Map<number, Map<number, string>>();
  const put = (r: number, c: number, v: string) => {
    let row = cells.get(r);
    if (!row) {
      row = new Map();
      cells.set(r, row);
    }
    row.set(c, v);
  };

  let p = 0;
  while (p + 4 <= wb.length) {
    const type = view.getUint16(p, true);
    const len = view.getUint16(p + 2, true);
    const d = p + 4;
    const data = wb.subarray(d, d + len);
    p = d + len;

    if (type === 0x003c && inSst) {
      sstSegments.push(data);
      continue;
    }
    if (inSst) {
      sst = parseSst(sstSegments);
      inSst = false;
    }

    if (type === 0x0809) {
      bofCount++;
      if (bofCount > 2) break; // solo la primera hoja
      continue;
    }
    if (type === 0x000a && bofCount === 2) break; // EOF de la primera hoja
    if (type === 0x00fc) {
      sstSegments.length = 0;
      sstSegments.push(data);
      inSst = true;
      continue;
    }
    if (bofCount !== 2 || len < 6) continue;

    const r = view.getUint16(d, true);
    const c = view.getUint16(d + 2, true);
    switch (type) {
      case 0x00fd: // LABELSST
        put(r, c, sst[view.getUint32(d + 6, true)] ?? "");
        break;
      case 0x0203: // NUMBER
        put(r, c, String(view.getFloat64(d + 6, true)));
        break;
      case 0x027e: // RK
        put(r, c, String(decodeRk(view.getUint32(d + 6, true))));
        break;
      case 0x00bd: {
        // MULRK
        const last = view.getUint16(d + len - 2, true);
        for (let col = c, off = d + 4; col <= last; col++, off += 6) {
          put(r, col, String(decodeRk(view.getUint32(off + 2, true))));
        }
        break;
      }
      case 0x0204: {
        // LABEL
        const cch = view.getUint16(d + 6, true);
        const wide = (wb[d + 8] & 0x01) !== 0;
        put(r, c, readChars(wb, d + 9, cch, wide));
        break;
      }
      case 0x0006: {
        // FORMULA: resultado numérico, o texto en el registro STRING siguiente
        if (view.getUint16(d + 12, true) === 0xffff) {
          if (wb[d + 6] === 0) pendingFormula = { r, c };
        } else {
          put(r, c, String(view.getFloat64(d + 6, true)));
        }
        break;
      }
    }
    if (type === 0x0207 && pendingFormula) {
      // STRING (no lleva fila/columna; se gestiona aquí por comodidad)
      const cch = view.getUint16(d, true);
      const wide = (wb[d + 2] & 0x01) !== 0;
      put(pendingFormula.r, pendingFormula.c, readChars(wb, d + 3, cch, wide));
      pendingFormula = null;
    }
  }

  const rowIdx = [...cells.keys()].sort((a, b) => a - b);
  const maxCol = Math.max(0, ...[...cells.values()].flatMap((m) => [...m.keys()]));
  return rowIdx
    .map((r) => {
      const m = cells.get(r)!;
      return Array.from({ length: maxCol + 1 }, (_, c) => (m.get(c) ?? "").trim());
    })
    .filter((row) => row.some((v) => v !== ""));
}
