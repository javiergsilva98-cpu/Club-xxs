-- Conciliación app vs datáfono/banco.
--
-- Hasta ahora un ingreso (cuota o "ingreso" para pagar consumiciones)
-- solo guardaba fecha e importe: no había forma de saber si se cobró en
-- efectivo, con tarjeta en el datáfono, por Bizum o por transferencia.
-- Sin ese dato no se puede cuadrar lo cobrado con tarjeta contra lo que
-- liquida el datáfono en el banco, porque el efectivo se mezcla.
--
-- Columna opcional (nullable): los movimientos antiguos quedan "sin
-- indicar" y la pantalla de conciliación los trata así.

alter table public.treasury_movements
  add column if not exists payment_method text
    check (payment_method in ('efectivo', 'tarjeta', 'bizum', 'transferencia'));

comment on column public.treasury_movements.payment_method is
  'Forma de pago de un ingreso: efectivo, tarjeta (datáfono), bizum o transferencia. NULL = sin indicar.';

create index if not exists treasury_movements_payment_method_idx
  on public.treasury_movements (payment_method);
