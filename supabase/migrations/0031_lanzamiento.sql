-- Lanzamiento: simplificación de la app.
--
--   1. Solo quedan tres roles: admin, bodeguero y socio.
--      presidente / vicepresidente / tesorero pasan a admin y secretario
--      a socio. Todas las políticas RLS y funciones que mencionaban a
--      esos roles ya incluían a 'admin', así que no hay que reescribirlas.
--   2. El fichaje queda en pausa: pedir consumiciones ya no exige estar
--      fichado en el local.
--   3. PIN de 4 dígitos por socio para pedir desde la tablet del club.
--   4. Nueva categoría de incidencia "app" (fallo o duda de la app).
--
-- Se puede ejecutar más de una vez sin romper nada.

-- ---------------------------------------------------------------------
-- 1. Roles
-- ---------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.members drop constraint if exists members_club_role_check;

update public.profiles set role = 'admin' where role in ('presidente', 'vicepresidente', 'tesorero');
update public.profiles set role = 'socio' where role = 'secretario';
update public.members set club_role = 'admin' where club_role in ('presidente', 'vicepresidente', 'tesorero');
update public.members set club_role = 'socio' where club_role = 'secretario';

alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'bodeguero', 'socio'));
alter table public.members add constraint members_club_role_check
  check (club_role in ('admin', 'bodeguero', 'socio'));

-- ---------------------------------------------------------------------
-- 2. Pedir sin fichaje (deshace la exigencia de 0026)
-- ---------------------------------------------------------------------
drop policy if exists "consumptions_insert" on public.consumptions;
create policy "consumptions_insert" on public.consumptions
  for insert with check (
    (
      public.current_role() = 'admin'
      or member_id = (select member_id from public.profiles where id = auth.uid())
    )
    and exists (
      select 1 from public.menu_items mi where mi.id = menu_item_id and mi.active = true
    )
  );

create or replace function public.record_shared_consumption(
  p_menu_item_id uuid,
  p_member_ids uuid[],
  p_consumed_at timestamptz default now(),
  p_is_guest boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_price numeric(6, 2);
  v_guest_price numeric(6, 2);
  v_active boolean;
  v_stock_mode text;
  v_inventory_item_id uuid;
  v_count integer;
  v_unit_price numeric(6, 2);
begin
  select price, guest_price, active, stock_mode, inventory_item_id
    into v_price, v_guest_price, v_active, v_stock_mode, v_inventory_item_id
    from public.menu_items where id = p_menu_item_id;

  if v_price is null or v_active is not true then
    raise exception 'Artículo no disponible.';
  end if;
  if v_stock_mode <> 'shared' then
    raise exception 'Este artículo no admite consumo compartido.';
  end if;

  v_count := coalesce(array_length(p_member_ids, 1), 0);
  if v_count < 2 then
    raise exception 'Selecciona al menos dos socios para repartir.';
  end if;

  if auth.uid() is not null
     and public.current_role() not in ('admin', 'bodeguero')
     and not exists (
       select 1 from public.profiles
       where id = auth.uid() and member_id = any(p_member_ids)
     )
  then
    raise exception 'Solo puedes repartir un consumo compartido si formas parte de él.';
  end if;

  v_unit_price := round((case when p_is_guest then coalesce(v_guest_price, v_price) else v_price end) / v_count, 2);

  insert into public.consumptions (member_id, menu_item_id, quantity, unit_price, consumed_at, is_guest)
  select m, p_menu_item_id, 1, v_unit_price, p_consumed_at, coalesce(p_is_guest, false)
  from unnest(p_member_ids) as m;

  if v_inventory_item_id is not null then
    update public.inventory_items
    set current_stock = current_stock - 1
    where id = v_inventory_item_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. PIN de la tablet
-- ---------------------------------------------------------------------
-- El PIN se guarda con hash (bcrypt de pgcrypto), nunca en claro, en una
-- tabla aparte con RLS activado y SIN políticas: desde la app nadie
-- puede leerla directamente, solo a través de las funciones de abajo.
-- Tras 5 intentos fallidos seguidos, ese socio queda bloqueado 5 minutos.
create table if not exists public.member_pins (
  member_id uuid primary key references public.members(id) on delete cascade,
  pin_hash text not null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.member_pins enable row level security;
revoke all on public.member_pins from anon, authenticated;

-- Fijar o cambiar el PIN: el propio socio, o un admin para cualquiera.
create or replace function public.set_member_pin(p_member_id uuid, p_pin text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    raise exception 'El PIN tiene que ser de 4 números.';
  end if;
  if p_member_id is distinct from public.current_member_id()
     and coalesce(public.current_role(), '') <> 'admin' then
    raise exception 'Solo puedes cambiar tu propio PIN.';
  end if;
  if not exists (select 1 from public.members where id = p_member_id) then
    raise exception 'No se encontró la ficha de socio.';
  end if;
  insert into public.member_pins (member_id, pin_hash)
  values (p_member_id, extensions.crypt(p_pin, extensions.gen_salt('bf')))
  on conflict (member_id) do update
    set pin_hash = excluded.pin_hash,
        failed_attempts = 0,
        locked_until = null,
        updated_at = now();
end;
$$;

-- ¿Tiene ya PIN esta ficha? (para Mi perfil y para Socios)
create or replace function public.member_has_pin(p_member_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.member_pins where member_id = p_member_id)
  where p_member_id = public.current_member_id() or public.current_role() = 'admin';
$$;

-- Lista de socios activos para la tablet (solo nombre y si tienen PIN).
create or replace function public.tablet_members()
returns table (id uuid, full_name text, has_pin boolean)
language sql
stable
security definer
set search_path = public
as $$
  select m.id, m.full_name, exists (select 1 from public.member_pins p where p.member_id = m.id)
  from public.members m
  where m.status = 'activo' and auth.uid() is not null
  order by m.full_name;
$$;

-- Comprueba el PIN. Devuelve null si es correcto o el motivo si no.
-- No lanza excepción a propósito: así el contador de intentos fallidos
-- se guarda (una excepción desharía la actualización).
create or replace function public.tablet_check_pin(p_member_id uuid, p_pin text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_pin public.member_pins%rowtype;
begin
  if auth.uid() is null then
    return 'La tablet no tiene la sesión iniciada.';
  end if;
  if not exists (select 1 from public.members where id = p_member_id and status = 'activo') then
    return 'Socio no encontrado.';
  end if;
  select * into v_pin from public.member_pins where member_id = p_member_id;
  if not found then
    return 'Todavía no tienes PIN. Créalo en Mi perfil desde el móvil o pídeselo a un admin.';
  end if;
  if v_pin.locked_until is not null and v_pin.locked_until > now() then
    return 'Demasiados intentos. Espera unos minutos y vuelve a probar.';
  end if;
  if extensions.crypt(coalesce(p_pin, ''), v_pin.pin_hash) <> v_pin.pin_hash then
    update public.member_pins
    set failed_attempts = v_pin.failed_attempts + 1,
        locked_until = case when v_pin.failed_attempts + 1 >= 5 then now() + interval '5 minutes' else null end
    where member_id = p_member_id;
    return 'PIN incorrecto.';
  end if;
  update public.member_pins set failed_attempts = 0, locked_until = null where member_id = p_member_id;
  return null;
end;
$$;

-- Paso "entrar" de la tablet: null si el PIN es correcto, o el motivo.
create or replace function public.tablet_login(p_member_id uuid, p_pin text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.tablet_check_pin(p_member_id, p_pin);
end;
$$;

-- Pedido desde la tablet: vuelve a comprobar el PIN (la tablet no guarda
-- ninguna "sesión" del socio) y apunta la consumición a su cuenta.
-- Devuelve null si se ha apuntado o el motivo si no.
create or replace function public.tablet_order(
  p_member_id uuid,
  p_pin text,
  p_menu_item_id uuid,
  p_is_guest boolean default false
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_error text;
  v_price numeric(6, 2);
  v_guest_price numeric(6, 2);
  v_active boolean;
  v_stock_mode text;
begin
  v_error := public.tablet_check_pin(p_member_id, p_pin);
  if v_error is not null then
    return v_error;
  end if;

  select price, guest_price, active, stock_mode
    into v_price, v_guest_price, v_active, v_stock_mode
    from public.menu_items where id = p_menu_item_id;
  if v_price is null or v_active is not true then
    return 'Artículo no disponible.';
  end if;
  if v_stock_mode = 'shared' then
    return 'Los artículos para compartir se apuntan desde el móvil.';
  end if;

  -- El descuento de bodega lo hace el trigger de consumptions, igual que
  -- en un pedido normal.
  insert into public.consumptions (member_id, menu_item_id, quantity, unit_price, is_guest)
  values (
    p_member_id,
    p_menu_item_id,
    1,
    case when coalesce(p_is_guest, false) then coalesce(nullif(v_guest_price, 0), v_price) else v_price end,
    coalesce(p_is_guest, false)
  );
  return null;
end;
$$;

-- Últimos pedidos de un socio en la tablet (solo con su PIN correcto).
create or replace function public.tablet_recent_orders(p_member_id uuid, p_pin text)
returns table (item_name text, unit_price numeric, is_guest boolean, consumed_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.tablet_check_pin(p_member_id, p_pin) is not null then
    return;
  end if;
  return query
    select mi.name, c.unit_price, c.is_guest, c.consumed_at
    from public.consumptions c
    join public.menu_items mi on mi.id = c.menu_item_id
    where c.member_id = p_member_id
    order by c.consumed_at desc
    limit 5;
end;
$$;

revoke all on function public.tablet_check_pin(uuid, text) from public, anon, authenticated;
revoke all on function public.set_member_pin(uuid, text) from public, anon;
revoke all on function public.member_has_pin(uuid) from public, anon;
revoke all on function public.tablet_members() from public, anon;
revoke all on function public.tablet_login(uuid, text) from public, anon;
revoke all on function public.tablet_order(uuid, text, uuid, boolean) from public, anon;
revoke all on function public.tablet_recent_orders(uuid, text) from public, anon;
grant execute on function public.set_member_pin(uuid, text) to authenticated;
grant execute on function public.member_has_pin(uuid) to authenticated;
grant execute on function public.tablet_members() to authenticated;
grant execute on function public.tablet_login(uuid, text) to authenticated;
grant execute on function public.tablet_order(uuid, text, uuid, boolean) to authenticated;
grant execute on function public.tablet_recent_orders(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Incidencias: categoría "app"
-- ---------------------------------------------------------------------
alter table public.incidencias drop constraint if exists incidencias_categoria_check;
alter table public.incidencias add constraint incidencias_categoria_check
  check (categoria in ('rotura', 'falta_material', 'convivencia', 'consumicion_incorrecta', 'producto', 'fichaje', 'app', 'otro'));
