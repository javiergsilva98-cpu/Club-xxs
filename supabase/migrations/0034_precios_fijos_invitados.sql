-- Precios fijos, entrada de inventario y pedidos de invitados (2026-12-19).
--
--   1. Se acaba el margen automático: el precio de venta (socio e
--      invitado) lo fija a mano un admin y ya no cambia al reponer. Al dar
--      entrada a productos se sigue guardando lo que costaron (coste
--      unitario) para llevar las cuentas.
--   2. create_inventory_item pide el precio de venta y pone como
--      responsable la ficha de quien da la entrada.
--   3. Pedidos de invitados en la tablet sin socio: nombre del invitado y
--      precio de invitado, que lo pone siempre la base de datos.
--
-- Se puede ejecutar más de una vez sin romper nada.

-- ---------------------------------------------------------------------
-- 1. Sin margen automático
-- ---------------------------------------------------------------------
drop trigger if exists on_club_settings_margin_change on public.club_settings;

-- Al reponer solo se actualiza el coste que ve la carta; el precio no se
-- toca. Misma firma que antes para que el trigger de reposiciones siga
-- funcionando sin cambios.
create or replace function public.recalculate_menu_prices_for_inventory_item(
  p_inventory_item_id uuid,
  p_new_cost numeric,
  p_receipt_photo_url text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.menu_items
  set current_cost = p_new_cost, needs_price_review = false
  where inventory_item_id = p_inventory_item_id;
end;
$$;
revoke execute on function public.recalculate_menu_prices_for_inventory_item(uuid, numeric, text) from public, anon, authenticated;

update public.menu_items set needs_price_review = false where needs_price_review;

-- ---------------------------------------------------------------------
-- 2. Alta de artículo con precio fijo
-- ---------------------------------------------------------------------
drop function if exists public.create_inventory_item(text, text, text, text, numeric, numeric, integer, uuid);
drop function if exists public.create_inventory_item(text, text, text, text, numeric, numeric, integer, uuid, text);
drop function if exists public.create_inventory_item(text, text, text, text, numeric, numeric, numeric, integer, uuid);

create or replace function public.create_inventory_item(
  p_name text,
  p_category text,
  p_quantity numeric,
  p_cost numeric,
  p_price numeric,
  p_guest_price numeric default null,
  p_receipt_photo_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item_id uuid;
  v_menu_item_id uuid;
  v_unit_cost numeric;
  v_guest_price numeric;
  v_member_id uuid;
begin
  if coalesce(public.current_role(), '') not in ('admin', 'bodeguero') then
    raise exception 'No tienes permiso para dar de alta artículos.';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Indica el nombre del artículo.';
  end if;
  if exists (select 1 from public.inventory_items where lower(name) = lower(trim(p_name))) then
    raise exception 'Ya existe un artículo con ese nombre. Elígelo de la lista.';
  end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Indica cuántas unidades entran.';
  end if;
  if p_cost is null or p_cost < 0 then
    raise exception 'Indica lo que ha costado.';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'Indica el precio de venta para socios.';
  end if;

  v_guest_price := coalesce(nullif(p_guest_price, 0), p_price);
  v_unit_cost := round(p_cost / p_quantity, 2);
  select member_id into v_member_id from public.profiles where id = auth.uid();

  insert into public.inventory_items (name, unit, low_stock_threshold)
  values (trim(p_name), 'ud', 5)
  returning id into v_item_id;

  -- El trigger de reposiciones suma el stock y guarda el coste unitario.
  insert into public.inventory_restocks (inventory_item_id, quantity, cost, responsible_member_id, receipt_photo_url)
  values (v_item_id, p_quantity, p_cost, v_member_id, p_receipt_photo_url);

  insert into public.menu_items
    (name, category, price, guest_price, inventory_item_id, stock_mode, current_cost, needs_price_review)
  values (trim(p_name), coalesce(p_category, 'bebida'), p_price, v_guest_price, v_item_id, 'unit', v_unit_cost, false)
  returning id into v_menu_item_id;

  insert into public.menu_item_price_history
    (menu_item_id, old_cost, new_cost, old_price, new_price, old_guest_price, new_guest_price, needs_review, receipt_photo_url)
  values (v_menu_item_id, null, v_unit_cost, null, p_price, null, v_guest_price, false, p_receipt_photo_url);

  return v_item_id;
end;
$$;

revoke execute on function public.create_inventory_item(text, text, numeric, numeric, numeric, numeric, text) from public, anon;
grant execute on function public.create_inventory_item(text, text, numeric, numeric, numeric, numeric, text) to authenticated;

-- Las reposiciones normales: el responsable es siempre quien la apunta.
create or replace function public.set_restock_responsible()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  -- Con sesión: la ficha de quien apunta. Sin sesión (scripts) se respeta.
  if public.current_member_id() is not null then
    new.responsible_member_id := public.current_member_id();
  end if;
  return new;
end;
$$;

drop trigger if exists set_restock_responsible on public.inventory_restocks;
create trigger set_restock_responsible
  before insert on public.inventory_restocks
  for each row execute function public.set_restock_responsible();
revoke execute on function public.set_restock_responsible() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Pedidos de invitados desde la tablet
-- ---------------------------------------------------------------------
create table if not exists public.guest_consumptions (
  id uuid primary key default gen_random_uuid(),
  guest_name text not null check (length(trim(guest_name)) between 1 and 80),
  menu_item_id uuid not null references public.menu_items (id),
  unit_price numeric(6, 2) not null,
  consumed_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null
);

create index if not exists guest_consumptions_consumed_at_idx on public.guest_consumptions (consumed_at desc);

alter table public.guest_consumptions enable row level security;
drop policy if exists "guest_consumptions_select" on public.guest_consumptions;
create policy "guest_consumptions_select" on public.guest_consumptions
  for select using (public.current_role() = 'admin');
drop policy if exists "guest_consumptions_delete" on public.guest_consumptions;
create policy "guest_consumptions_delete" on public.guest_consumptions
  for delete using (public.current_role() = 'admin');
-- Sin política de insert: solo entra por tablet_guest_order.
revoke all on public.guest_consumptions from anon;
grant select, delete on public.guest_consumptions to authenticated;

-- Devuelve null si va bien o el texto del error.
create or replace function public.tablet_guest_order(p_guest_name text, p_menu_item_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_price numeric;
  v_guest_price numeric;
  v_active boolean;
  v_stock_mode text;
  v_inventory_item_id uuid;
  v_name text := trim(coalesce(p_guest_name, ''));
begin
  -- Misma comprobación que el resto de funciones de la tablet: solo la
  -- cuenta de la tablet (sin ficha de socio) o un admin.
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and (role = 'admin' or member_id is null)
  ) then
    return 'Solo se puede pedir como invitado desde la tablet del club.';
  end if;
  if length(v_name) = 0 then
    return 'Escribe tu nombre.';
  end if;
  if length(v_name) > 80 then
    return 'El nombre es demasiado largo.';
  end if;

  select price, guest_price, active, stock_mode, inventory_item_id
    into v_price, v_guest_price, v_active, v_stock_mode, v_inventory_item_id
    from public.menu_items where id = p_menu_item_id;
  if v_price is null or v_active is not true then
    return 'Artículo no disponible.';
  end if;
  if v_stock_mode = 'shared' then
    return 'Los artículos para compartir no se pueden pedir desde la tablet.';
  end if;

  insert into public.guest_consumptions (guest_name, menu_item_id, unit_price, created_by)
  values (v_name, p_menu_item_id, coalesce(nullif(v_guest_price, 0), v_price), auth.uid());

  if v_inventory_item_id is not null then
    update public.inventory_items set current_stock = current_stock - 1 where id = v_inventory_item_id;
  end if;
  return null;
end;
$$;

revoke execute on function public.tablet_guest_order(text, uuid) from public, anon;
grant execute on function public.tablet_guest_order(text, uuid) to authenticated;
