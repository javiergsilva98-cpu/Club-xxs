// "2026-01-25" -> "25/01/2026", sin pasar por Date (evita desfases de zona horaria).
export function fmtDay(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}
