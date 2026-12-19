-- Libro único de tesorería y cierre de mes.
--
-- 1. Cada entrada de inventario con coste genera automáticamente un gasto
--    ("compra_ordinaria") en tesorería, enlazado a la entrada. Así el
--    libro de la app recoge todas las compras sin apuntarlas dos veces, y
--    al subir el extracto del banco el cargo de esa compra casa con él.
--    Las entradas anteriores a esta migración no se tocan.
-- 2. Cierre de mes: un admin cierra un mes cuando la app y el banco
--    cuadran. Desde ese momento no se puede crear, cambiar ni borrar
--    ningún movimiento con fecha de ese mes (lo impide la base de datos).
--    Para corregir algo hay que reabrirlo (queda en auditoría).

-- ---------------------------------------------------------------------
-- 1. Gasto automático por entrada de inventario
-- ---------------------------------------------------------------------
alter table public.treasury_movements
  add column if not exists restock_id uuid unique references public.inventory_restocks (id) on delete set null;

create or replace function public.restock_to_treasury()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if new.cost is null or new.cost <= 0 then
    return new;
  end if;
  select name into v_name from public.inventory_items where id = new.inventory_item_id;
  insert into public.treasury_movements (movement_type, amount, movement_date, description, restock_id, created_by)
  values (
    'compra_ordinaria',
    new.cost,
    coalesce(new.restocked_at, current_date),
    'Compra inventario: ' || coalesce(v_name, 'artículo') || ' (' || trim(to_char(new.quantity, 'FM999990.##')) || ' ud)',
    new.id,
    auth.uid()
  );
  return new;
end;
$$;

revoke execute on function public.restock_to_treasury() from public, anon, authenticated;

drop trigger if exists restock_to_treasury on public.inventory_restocks;
create trigger restock_to_treasury
  after insert on public.inventory_restocks
  for each row execute function public.restock_to_treasury();

-- ---------------------------------------------------------------------
-- 2. Cierres de mes
-- ---------------------------------------------------------------------
create table public.treasury_closings (
  month date primary key check (extract(day from month) = 1),
  app_net numeric(12, 2) not null,
  bank_net numeric(12, 2),
  bank_balance numeric(12, 2),
  note text,
  closed_by uuid references public.profiles (id) on delete set null default auth.uid(),
  closed_at timestamptz not null default now()
);

alter table public.treasury_closings enable row level security;

create policy "treasury_closings_select" on public.treasury_closings
  for select using (auth.uid() is not null);

create policy "treasury_closings_admin_write" on public.treasury_closings
  for all using (coalesce(public.current_role(), '') = 'admin')
  with check (coalesce(public.current_role(), '') = 'admin');

create trigger treasury_closings_audit
  after insert or update or delete on public.treasury_closings
  for each row execute function public.record_audit_entry();

create or replace function public.is_month_closed(p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.treasury_closings where month = date_trunc('month', p_date)::date);
$$;

create or replace function public.block_closed_month()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and public.is_month_closed(old.movement_date) then
    raise exception 'El mes de % está cerrado. Reábrelo en Tesorería para cambiarlo.', to_char(old.movement_date, 'MM/YYYY');
  end if;
  if tg_op in ('INSERT', 'UPDATE') and public.is_month_closed(new.movement_date) then
    raise exception 'El mes de % está cerrado. Reábrelo en Tesorería o usa una fecha de un mes abierto.', to_char(new.movement_date, 'MM/YYYY');
  end if;
  return coalesce(new, old);
end;
$$;

revoke execute on function public.block_closed_month() from public, anon, authenticated;

drop trigger if exists block_closed_month on public.treasury_movements;
create trigger block_closed_month
  before insert or update or delete on public.treasury_movements
  for each row execute function public.block_closed_month();
