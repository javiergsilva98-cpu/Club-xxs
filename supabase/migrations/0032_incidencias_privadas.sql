-- Incidencias: solo los admin ven las de todo el mundo; cada socio ve
-- únicamente las que ha reportado él (para seguir su estado).
drop policy if exists "incidencias_select" on public.incidencias;
create policy "incidencias_select" on public.incidencias
  for select using (
    public.current_role() = 'admin'
    or reportado_por_member_id = (select member_id from public.profiles where id = auth.uid())
  );
