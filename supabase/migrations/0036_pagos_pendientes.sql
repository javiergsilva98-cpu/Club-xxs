-- Pagos pendientes con aviso (p. ej. alta fraccionada).
--
-- Un admin marca a un socio como "alta fraccionada" y la app crea los
-- plazos que faltan (por defecto 47 € el mes siguiente y 46 € el otro),
-- con vencimiento el día 25 y aviso desde el día 15 de ese mes. El
-- socio ve el aviso en el Panel y puede marcarlo como pagado; los admins
-- ven todos los avisos activos y pueden marcarlos o borrarlos.

create table public.pending_payments (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id) on delete cascade,
  concept text not null,
  amount numeric(10, 2) not null check (amount > 0),
  due_date date not null,
  remind_from date not null,
  paid_at timestamptz,
  paid_by uuid references public.profiles (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  check (remind_from <= due_date)
);

create index pending_payments_member_idx on public.pending_payments (member_id);
create index pending_payments_open_idx on public.pending_payments (remind_from) where paid_at is null;

alter table public.pending_payments enable row level security;

create policy "pending_payments_select" on public.pending_payments
  for select using (
    member_id = public.current_member_id()
    or coalesce(public.current_role(), '') = 'admin'
  );

create policy "pending_payments_admin_write" on public.pending_payments
  for all using (coalesce(public.current_role(), '') = 'admin')
  with check (coalesce(public.current_role(), '') = 'admin');

create trigger pending_payments_audit
  after insert or update or delete on public.pending_payments
  for each row execute function public.record_audit_entry();

-- El socio solo puede marcar como pagado un pago suyo (no cambiar el
-- importe ni la fecha): por eso no tiene permiso de UPDATE directo y lo
-- hace con esta función. Un admin puede marcar cualquiera.
create function public.mark_pending_payment_paid(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.pending_payments
     set paid_at = now(), paid_by = auth.uid()
   where id = p_id
     and paid_at is null
     and (member_id = public.current_member_id() or coalesce(public.current_role(), '') = 'admin');
  if not found then
    raise exception 'No se puede marcar este pago.';
  end if;
end;
$$;

revoke execute on function public.mark_pending_payment_paid(uuid) from public, anon;
grant execute on function public.mark_pending_payment_paid(uuid) to authenticated;
