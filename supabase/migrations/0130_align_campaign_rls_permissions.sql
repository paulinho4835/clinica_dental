-- Alinear los permisos de campañas con las acciones del servidor:
-- solo administradores pueden crear o borrar campañas.
drop policy if exists campaigns_insert on public.campaigns;
create policy campaigns_insert on public.campaigns
  for insert
  with check (
    clinic_id = (select public.auth_clinic_id())
    and (select public.auth_role()) = 'admin'
  );

drop policy if exists campaigns_delete on public.campaigns;
create policy campaigns_delete on public.campaigns
  for delete
  using (
    clinic_id = (select public.auth_clinic_id())
    and (select public.auth_role()) = 'admin'
  );

notify pgrst, 'reload schema';
