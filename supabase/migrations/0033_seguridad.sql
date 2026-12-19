-- Revisión de seguridad (2026-12-19).
--
--   1. Nadie sin sesión (rol "anon", es decir, cualquiera con la clave
--      pública de la web) puede ejecutar funciones de la base de datos.
--      Antes podía, por ejemplo, cambiar precios de la carta o dar de alta
--      artículos sin iniciar sesión.
--   2. Las funciones internas de precios y las de triggers no se pueden
--      llamar directamente desde la app.
--   3. set_menu_item_price_from_cost y log_audit_event comprueban el rol.
--   4. Un socio que apunta su consumición directamente contra la API no
--      puede elegir el precio, la fecha ni marcarla como corregida: el
--      precio sale siempre de la carta.
--   5. Una incidencia nueva de un socio entra siempre como "pendiente".
--   6. Tablet: el PIN solo se puede probar desde la cuenta de la tablet
--      (cuenta sin ficha de socio) o desde un admin, no desde el móvil de
--      cualquier socio; el bloqueo crece con los fallos; y no se aceptan
--      PIN triviales (1111, 1234...).
--
-- Se puede ejecutar más de una vez sin romper nada.

-- ---------------------------------------------------------------------
-- 1. Sin sesión no se ejecuta ninguna función
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
-- Con sesión siguen igual que antes (algunas solo tenían permiso a través
-- de PUBLIC); las internas se quitan abajo.
grant execute on all functions in schema public to authenticated, service_role;

-- Las políticas RLS llaman a estas dos; sin ellas, una consulta sin
-- sesión (como la del keepalive de GitHub Actions) daría error en vez de
-- devolver cero filas. Para "anon" devuelven null, no exponen nada.
grant execute on function public.current_role() to anon;
grant execute on function public.current_member_id() to anon;

-- Las funciones que se creen a partir de ahora tampoco serán ejecutables
-- por "anon" salvo que se conceda a mano.
alter default privileges in schema public revoke execute on functions from public, anon;

-- ---------------------------------------------------------------------
-- 2. Funciones internas: ni siquiera con sesión
-- ---------------------------------------------------------------------
-- Las de triggers se ejecutan igual al saltar el trigger (Postgres no
-- comprueba EXECUTE en ese momento).
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke execute on function %s from authenticated', r.sig);
  end loop;
end;
$$;

-- Solo se usan desde otras funciones SECURITY DEFINER (que se ejecutan
-- como el propietario), nunca directamente desde la app.
do $$
begin
  if to_regprocedure('public.apply_menu_item_pricing(uuid, numeric, text)') is not null then
    revoke execute on function public.apply_menu_item_pricing(uuid, numeric, text) from authenticated;
  end if;
  if to_regprocedure('public.recalculate_menu_prices_for_inventory_item(uuid, numeric, text)') is not null then
    revoke execute on function public.recalculate_menu_prices_for_inventory_item(uuid, numeric, text) from authenticated;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Comprobación de rol en funciones que la app sí llama
-- ---------------------------------------------------------------------
create or replace function public.set_menu_item_price_from_cost(p_menu_item_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inventory_item_id uuid;
  v_cost numeric;
begin
  if coalesce(public.current_role(), '') not in ('admin', 'bodeguero') then
    raise exception 'No tienes permiso para cambiar precios.';
  end if;
  select inventory_item_id into v_inventory_item_id from public.menu_items where id = p_menu_item_id;
  if v_inventory_item_id is null then
    raise exception 'El artículo debe estar vinculado a un artículo de bodega para calcular su precio.';
  end if;
  select current_cost into v_cost from public.inventory_items where id = v_inventory_item_id;
  perform public.apply_menu_item_pricing(p_menu_item_id, coalesce(v_cost, 0));
end;
$$;

-- Solo la llaman acciones de admin (cuentas y altas de socios).
create or replace function public.log_audit_event(
  p_table_name text,
  p_row_id uuid,
  p_action text,
  p_new_data jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_email text;
begin
  if coalesce(public.current_role(), '') <> 'admin' then
    raise exception 'No tienes permiso para escribir en la auditoría.';
  end if;
  select email into v_actor_email from public.profiles where id = auth.uid();

  insert into public.audit_log (table_name, row_id, action, actor_id, actor_email, new_data)
  values (p_table_name, p_row_id, p_action, auth.uid(), v_actor_email, p_new_data);
end;
$$;

revoke execute on function public.set_menu_item_price_from_cost(uuid) from public, anon;
revoke execute on function public.log_audit_event(text, uuid, text, jsonb) from public, anon;
grant execute on function public.set_menu_item_price_from_cost(uuid) to authenticated;
grant execute on function public.log_audit_event(text, uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Consumiciones: el precio lo pone la carta, no quien inserta
-- ---------------------------------------------------------------------
-- SECURITY INVOKER a propósito: current_user es entonces quien hace el
-- insert. Si es la API ("authenticated") se aplican las reglas; si es una
-- función SECURITY DEFINER (tablet_order, record_shared_consumption, que
-- ya calculan el precio ellas mismas) current_user es el propietario y no
-- se toca nada.
create or replace function public.enforce_consumption_fields()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_price numeric;
  v_guest_price numeric;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if coalesce(public.current_role(), '') = 'admin' then
    return new;
  end if;

  select price, guest_price into v_price, v_guest_price
    from public.menu_items where id = new.menu_item_id;
  if v_price is null then
    raise exception 'Artículo no disponible.';
  end if;

  new.is_guest := coalesce(new.is_guest, false);
  new.unit_price := case when new.is_guest then coalesce(nullif(v_guest_price, 0), v_price) else v_price end;
  new.consumed_at := now();
  new.corrected := false;
  new.original_unit_price := null;
  new.corrected_by_incidencia_id := null;
  return new;
end;
$$;

drop trigger if exists enforce_consumption_fields on public.consumptions;
create trigger enforce_consumption_fields
  before insert on public.consumptions
  for each row execute function public.enforce_consumption_fields();

revoke execute on function public.enforce_consumption_fields() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Incidencias nuevas siempre "pendiente" (salvo admin/bodeguero)
-- ---------------------------------------------------------------------
create or replace function public.enforce_incidencia_insert()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if coalesce(public.current_role(), '') in ('admin', 'bodeguero') then
    return new;
  end if;
  new.estado := 'pendiente';
  new.decision := null;
  new.resolucion_notas := null;
  new.resuelta_por_member_id := null;
  new.resuelta_at := null;
  return new;
end;
$$;

drop trigger if exists enforce_incidencia_insert on public.incidencias;
create trigger enforce_incidencia_insert
  before insert on public.incidencias
  for each row execute function public.enforce_incidencia_insert();

revoke execute on function public.enforce_incidencia_insert() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. Tablet
-- ---------------------------------------------------------------------
-- ¿Puede esta sesión usar las funciones de la tablet? Solo la cuenta de
-- la tablet (rol socio sin ficha vinculada) o un admin. Así un socio no
-- puede ir probando PIN de otros desde su móvil.
create or replace function public.is_tablet_session()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and (role = 'admin' or member_id is null)
  );
$$;

revoke execute on function public.is_tablet_session() from public, anon;
grant execute on function public.is_tablet_session() to authenticated;

create or replace function public.tablet_members()
returns table (id uuid, full_name text, has_pin boolean)
language sql
stable
security definer
set search_path = public
as $$
  select m.id, m.full_name, exists (select 1 from public.member_pins p where p.member_id = m.id)
  from public.members m
  where m.status = 'activo' and public.is_tablet_session()
  order by m.full_name;
$$;

-- Bloqueo progresivo: 5 fallos seguidos -> 5 minutos; 10 -> 1 hora;
-- 15 o más -> 24 horas. Un acierto o un PIN nuevo (set_member_pin)
-- ponen el contador a cero.
create or replace function public.tablet_check_pin(p_member_id uuid, p_pin text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_pin public.member_pins%rowtype;
  v_fails integer;
begin
  if auth.uid() is null then
    return 'La tablet no tiene la sesión iniciada.';
  end if;
  if not public.is_tablet_session() then
    return 'Los pedidos con PIN solo se hacen desde la tablet del club.';
  end if;
  if not exists (select 1 from public.members where id = p_member_id and status = 'activo') then
    return 'Socio no encontrado.';
  end if;
  select * into v_pin from public.member_pins where member_id = p_member_id;
  if not found then
    return 'Todavía no tienes PIN. Créalo en Mi perfil desde el móvil o pídeselo a un admin.';
  end if;
  if v_pin.locked_until is not null and v_pin.locked_until > now() then
    return 'Demasiados intentos. Espera y vuelve a probar, o pide a un admin que te ponga un PIN nuevo.';
  end if;
  if extensions.crypt(coalesce(p_pin, ''), v_pin.pin_hash) <> v_pin.pin_hash then
    v_fails := v_pin.failed_attempts + 1;
    update public.member_pins
    set failed_attempts = v_fails,
        locked_until = case
          when v_fails >= 15 then now() + interval '24 hours'
          when v_fails >= 10 then now() + interval '1 hour'
          when v_fails >= 5 then now() + interval '5 minutes'
          else null
        end
    where member_id = p_member_id;
    return 'PIN incorrecto.';
  end if;
  update public.member_pins set failed_attempts = 0, locked_until = null where member_id = p_member_id;
  return null;
end;
$$;

revoke all on function public.tablet_check_pin(uuid, text) from public, anon, authenticated;
revoke all on function public.tablet_members() from public, anon;
grant execute on function public.tablet_members() to authenticated;

-- PIN nuevo: sin PIN triviales (todos iguales o 4 seguidos).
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
  if p_pin ~ '^(.)\1{3}$'
     or position(p_pin in '0123456789') > 0
     or position(p_pin in '9876543210') > 0 then
    raise exception 'Ese PIN es demasiado fácil de adivinar. Elige otro.';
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

revoke all on function public.set_member_pin(uuid, text) from public, anon;
grant execute on function public.set_member_pin(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Avatares: solo fotos (no SVG ni HTML) y como mucho 5 MB
-- ---------------------------------------------------------------------
-- (la app ya limita a 4 MB e image/*; esto lo aplica también en Storage)
update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
where id = 'avatars';
