-- Los cierres de mes guardan el saldo y el neto del banco: solo los ven
-- los admins (antes cualquier socio con sesión). Solo los usa la pantalla
-- de conciliación, que ya es de admin.
drop policy if exists "treasury_closings_select" on public.treasury_closings;
create policy "treasury_closings_select" on public.treasury_closings
  for select using (coalesce(public.current_role(), '') = 'admin');

-- Sin sesión no se ejecuta (el trigger de bloqueo la usa igual, como
-- propietario).
revoke execute on function public.is_month_closed(date) from public, anon;
grant execute on function public.is_month_closed(date) to authenticated;
