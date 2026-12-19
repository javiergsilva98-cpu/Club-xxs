-- Ajustes de seguridad tras la revisión de la 0037:
-- - is_month_closed() no debe poder llamarse sin sesión.
-- - Los cierres (con el saldo del banco) solo los ven los admins.

revoke execute on function public.is_month_closed(date) from public, anon;
grant execute on function public.is_month_closed(date) to authenticated;

drop policy if exists "treasury_closings_select" on public.treasury_closings;
create policy "treasury_closings_select" on public.treasury_closings
  for select using (coalesce(public.current_role(), '') = 'admin');
