-- Dos cuentas dentro de Tesorería:
--   asociacion: altas y cuotas de socio (y los gastos generales que se
--               le asignen).
--   bodega:     consumiciones, invitados, datáfono y compras de
--               inventario. Arranca con una hucha traspasada desde las
--               altas y luego se financia con su margen.
-- Nuevos tipos:
--   alta:     pago de alta (o plazo de alta fraccionada). Ingreso de la
--             asociación; no da saldo de consumiciones al socio.
--   traspaso: dinero que pasa de la asociación a la bodega (la hucha).
--             No cambia el saldo total del club.

alter table public.treasury_movements
  drop constraint treasury_movements_movement_type_check;
alter table public.treasury_movements
  add constraint treasury_movements_movement_type_check
  check (movement_type = any (array[
    'cuota', 'alta', 'ingreso', 'traspaso',
    'compra_ordinaria', 'compra_evento', 'compra_grande', 'urgencia'
  ]));

alter table public.treasury_movements add column account text;

-- Cuenta por defecto según el tipo. Cuotas y altas siempre a la
-- asociación; el traspaso siempre entra en la bodega; el resto, la que
-- se indique o, si no se indica, la de su tipo.
create or replace function public.set_movement_account()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.movement_type in ('cuota', 'alta') then
    new.account := 'asociacion';
  elsif new.movement_type = 'traspaso' then
    new.account := 'bodega';
  elsif new.account is null then
    new.account := case
      when new.movement_type in ('compra_grande', 'urgencia') then 'asociacion'
      else 'bodega'
    end;
  end if;
  return new;
end;
$$;

create trigger set_movement_account
  before insert or update of movement_type, account on public.treasury_movements
  for each row execute function public.set_movement_account();

update public.treasury_movements set account = null where account is null;

alter table public.treasury_movements
  alter column account set not null,
  add constraint treasury_movements_account_check check (account in ('asociacion', 'bodega'));

-- Saldo total del club: el traspaso no cuenta (sale de una cuenta y
-- entra en la otra).
create or replace function public.club_balance()
returns numeric
language sql
stable security definer
set search_path = public
as $$
  select coalesce(sum(
    case
      when movement_type in ('cuota', 'alta', 'ingreso') then amount
      when movement_type = 'traspaso' then 0
      else -amount
    end), 0)
  from public.treasury_movements;
$$;

-- Saldo de cada cuenta. El traspaso resta en la asociación y suma en
-- la bodega.
create or replace function public.account_balances()
returns table (account text, balance numeric)
language sql
stable security definer
set search_path = public
as $$
  select a.account, coalesce(sum(
    case
      when m.movement_type = 'traspaso' then case when a.account = 'bodega' then m.amount else -m.amount end
      when m.account <> a.account then 0
      when m.movement_type in ('cuota', 'alta', 'ingreso') then m.amount
      else -m.amount
    end), 0)
  from (values ('asociacion'), ('bodega')) as a(account)
  left join public.treasury_movements m on true
  group by a.account;
$$;

revoke execute on function public.account_balances() from public, anon;
grant execute on function public.account_balances() to authenticated;
