-- Plazos de alta fraccionada: el socio puede decir "Ya lo he pagado"
-- para quitar su aviso, pero el plazo NO cuenta como pagado hasta que
-- llega el ingreso (se concilia desde el Excel del banco) o lo confirma
-- un admin.

alter table public.pending_payments
  add column if not exists member_acknowledged_at timestamptz;

create or replace function public.mark_pending_payment_paid(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(public.current_role(), '') = 'admin' then
    -- Un admin confirma el pago: cuenta como pagado.
    update public.pending_payments
       set paid_at = now(), paid_by = auth.uid()
     where id = p_id and paid_at is null;
  else
    -- El socio solo oculta su aviso; sigue pendiente hasta el ingreso.
    update public.pending_payments
       set member_acknowledged_at = now()
     where id = p_id
       and paid_at is null
       and member_acknowledged_at is null
       and member_id = public.current_member_id();
  end if;
  if not found then
    raise exception 'No se puede marcar este pago.';
  end if;
end;
$$;

revoke execute on function public.mark_pending_payment_paid(uuid) from public, anon;
grant execute on function public.mark_pending_payment_paid(uuid) to authenticated;
