// Tipos de movimiento de tesorería y cuentas (ver migración 0040).

export type Account = "asociacion" | "bodega";

// Suman al saldo del club. "traspaso" no suma ni resta en total: pasa
// dinero de la asociación a la bodega.
export const INCOME_TYPES = ["cuota", "alta", "ingreso"];
export const EXPENSE_TYPES = ["compra_ordinaria", "compra_evento", "compra_grande", "urgencia"];

export const TYPE_LABELS: Record<string, string> = {
  cuota: "Cuota",
  alta: "Alta",
  ingreso: "Ingreso",
  traspaso: "Traspaso a bodega",
  compra_ordinaria: "Compra",
  compra_evento: "Compra evento",
  compra_grande: "Compra grande",
  urgencia: "Urgencia",
};

export const ACCOUNT_LABELS: Record<Account, string> = {
  asociacion: "Asociación",
  bodega: "Bodega",
};

// Cuenta por defecto de cada tipo (la base de datos aplica la misma regla
// si no se indica; cuota/alta y traspaso no se pueden cambiar).
export function defaultAccount(type: string): Account {
  return ["cuota", "alta", "compra_grande", "urgencia"].includes(type) ? "asociacion" : "bodega";
}

// Signo del movimiento en el saldo total del club.
export function clubSign(type: string): 1 | 0 | -1 {
  if (INCOME_TYPES.includes(type)) return 1;
  if (type === "traspaso") return 0;
  return -1;
}
