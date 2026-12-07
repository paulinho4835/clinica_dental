-- Cumpleaños permite seleccionar contactos manualmente sin registrar permisos
-- persona por persona dentro del módulo. Los chats siguen abriéndose uno a uno
-- en WhatsApp y el mensaje preparado incluye la forma de rechazar futuros envíos.
-- Se conservan los registros anteriores por historial, pero ya no se exponen
-- mediante la Data API ni se usan como filtro de contacto.
revoke all on public.birthday_whatsapp_consents from anon, authenticated;
drop policy if exists birthday_whatsapp_consents_select on public.birthday_whatsapp_consents;
drop policy if exists birthday_whatsapp_consents_insert on public.birthday_whatsapp_consents;
drop policy if exists birthday_whatsapp_consents_update on public.birthday_whatsapp_consents;

-- Los envíos de cumpleaños solo pueden registrar pacientes de la misma clínica,
-- del mes elegido y con teléfono capturado. La acción de servidor valida además
-- el teléfono que WhatsApp puede usar antes de guardar el avance.
drop policy if exists campaign_sends_insert on public.campaign_sends;
create policy campaign_sends_insert on public.campaign_sends
  for insert to authenticated
  with check (
    (select public.auth_role()) in ('admin', 'recepcionista', 'colega')
    and exists (
      select 1
      from public.campaigns c
      join public.patients p
        on p.id = campaign_sends.patient_id
       and p.clinic_id = c.clinic_id
      where c.id = campaign_sends.campaign_id
        and c.clinic_id = (select public.auth_clinic_id())
        and (
          c.birthday_month is null
          or (
            extract(month from p.dob)::int = c.birthday_month
            and p.phone is not null
            and length(btrim(p.phone)) > 0
          )
        )
    )
  );

notify pgrst, 'reload schema';
