-- Campañas mensuales de cumpleaños. Una campaña por clínica, mes y año
-- mantiene el avance de WhatsApp manual sin duplicar envíos al volver a entrar.

alter table public.campaigns
  add column if not exists birthday_month smallint,
  add column if not exists birthday_year smallint;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'campaigns_birthday_period_check'
      and conrelid = 'public.campaigns'::regclass
  ) then
    alter table public.campaigns
      add constraint campaigns_birthday_period_check
      check (
        (birthday_month is null and birthday_year is null)
        or (
          birthday_month is not null
          and birthday_year is not null
          and birthday_month between 1 and 12
          and birthday_year between 2000 and 2100
        )
      );
  end if;
end
$$;

create unique index if not exists campaigns_one_birthday_per_period_idx
  on public.campaigns (clinic_id, birthday_year, birthday_month)
  where birthday_month is not null and birthday_year is not null;

create table if not exists public.campaign_redemptions (
  id          uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  patient_id  uuid not null references public.patients(id) on delete cascade,
  redeemed_by uuid references public.profiles(id) on delete set null,
  redeemed_at timestamptz not null default now(),
  unique (campaign_id, patient_id),
  foreign key (campaign_id, patient_id)
    references public.campaign_sends(campaign_id, patient_id) on delete cascade
);

create index if not exists campaign_redemptions_campaign_idx
  on public.campaign_redemptions (campaign_id);

alter table public.campaign_redemptions enable row level security;

drop policy if exists campaign_redemptions_select on public.campaign_redemptions;
create policy campaign_redemptions_select on public.campaign_redemptions
  for select
  using (
    exists (
      select 1 from public.campaigns c
      where c.id = campaign_redemptions.campaign_id
        and c.clinic_id = (select public.auth_clinic_id())
    )
    and (select public.auth_role()) in ('admin', 'recepcionista', 'colega')
  );

drop policy if exists campaign_redemptions_insert on public.campaign_redemptions;
create policy campaign_redemptions_insert on public.campaign_redemptions
  for insert
  with check (
    (select public.auth_role()) in ('admin', 'recepcionista', 'colega')
    and exists (
      select 1
      from public.campaigns c
      join public.patients p
        on p.id = campaign_redemptions.patient_id
       and p.clinic_id = c.clinic_id
      join public.campaign_sends s
        on s.campaign_id = c.id
       and s.patient_id = p.id
       and s.sent_at is not null
      where c.id = campaign_redemptions.campaign_id
        and c.clinic_id = (select public.auth_clinic_id())
        and c.birthday_month is not null
        and extract(month from p.dob)::int = c.birthday_month
    )
  );

drop policy if exists campaign_redemptions_delete on public.campaign_redemptions;
create policy campaign_redemptions_delete on public.campaign_redemptions
  for delete
  using (
    exists (
      select 1 from public.campaigns c
      where c.id = campaign_redemptions.campaign_id
        and c.clinic_id = (select public.auth_clinic_id())
    )
    and (select public.auth_role()) in ('admin', 'recepcionista', 'colega')
  );

-- Los cumpleaños se filtran en Postgres por mes; la agenda/módulo nunca necesita
-- descargar y recorrer todos los pacientes para encontrar los del mes elegido.
alter table public.patients
  add column if not exists birth_month smallint
  generated always as (extract(month from dob)::smallint) stored;

create index if not exists patients_clinic_birth_month_idx
  on public.patients (clinic_id, birth_month)
  where dob is not null;

-- Mensaje global reutilizable por clínica. Cada periodo conserva una copia del
-- texto al crearse para que editar la plantilla no cambie contactos en curso.
create table if not exists public.birthday_campaign_settings (
  clinic_id uuid primary key references public.clinics(id) on delete cascade,
  message text not null check (length(trim(message)) between 1 and 2000),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.birthday_campaign_settings enable row level security;
drop policy if exists birthday_campaign_settings_select on public.birthday_campaign_settings;
create policy birthday_campaign_settings_select on public.birthday_campaign_settings
  for select to authenticated
  using (
    clinic_id = (select public.auth_clinic_id())
    and (select public.auth_role()) in ('admin', 'recepcionista', 'colega')
  );

drop policy if exists birthday_campaign_settings_insert on public.birthday_campaign_settings;
create policy birthday_campaign_settings_insert on public.birthday_campaign_settings
  for insert to authenticated
  with check (
    clinic_id = (select public.auth_clinic_id())
    and (select public.auth_role()) = 'admin'
  );

drop policy if exists birthday_campaign_settings_update on public.birthday_campaign_settings;
create policy birthday_campaign_settings_update on public.birthday_campaign_settings
  for update to authenticated
  using (
    clinic_id = (select public.auth_clinic_id())
    and (select public.auth_role()) = 'admin'
  )
  with check (
    clinic_id = (select public.auth_clinic_id())
    and (select public.auth_role()) = 'admin'
  );

-- La lista puede incluir teléfonos, pero solo se habilita el enlace de contacto
-- después de registrar autorización expresa para recibir promociones por WhatsApp.
create table if not exists public.birthday_whatsapp_consents (
  patient_id uuid primary key references public.patients(id) on delete cascade,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  allowed boolean not null default false,
  consented_at timestamptz,
  consented_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  check (not allowed or consented_at is not null)
);

create index if not exists birthday_whatsapp_consents_clinic_idx
  on public.birthday_whatsapp_consents (clinic_id, allowed, patient_id);

alter table public.birthday_whatsapp_consents enable row level security;
drop policy if exists birthday_whatsapp_consents_select on public.birthday_whatsapp_consents;
create policy birthday_whatsapp_consents_select on public.birthday_whatsapp_consents
  for select to authenticated
  using (
    clinic_id = (select public.auth_clinic_id())
    and (select public.auth_role()) in ('admin', 'recepcionista', 'colega')
    and exists (
      select 1 from public.patients p
      where p.id = birthday_whatsapp_consents.patient_id
        and p.clinic_id = birthday_whatsapp_consents.clinic_id
    )
  );

drop policy if exists birthday_whatsapp_consents_insert on public.birthday_whatsapp_consents;
create policy birthday_whatsapp_consents_insert on public.birthday_whatsapp_consents
  for insert to authenticated
  with check (
    clinic_id = (select public.auth_clinic_id())
    and allowed
    and (select public.auth_role()) in ('admin', 'recepcionista')
    and exists (
      select 1 from public.patients p
      where p.id = birthday_whatsapp_consents.patient_id
        and p.clinic_id = birthday_whatsapp_consents.clinic_id
    )
  );

drop policy if exists birthday_whatsapp_consents_update on public.birthday_whatsapp_consents;
create policy birthday_whatsapp_consents_update on public.birthday_whatsapp_consents
  for update to authenticated
  using (
    clinic_id = (select public.auth_clinic_id())
    and (select public.auth_role()) in ('admin', 'recepcionista')
  )
  with check (
    clinic_id = (select public.auth_clinic_id())
    and (select public.auth_role()) in ('admin', 'recepcionista')
    and exists (
      select 1 from public.patients p
      where p.id = birthday_whatsapp_consents.patient_id
        and p.clinic_id = birthday_whatsapp_consents.clinic_id
    )
  );

-- Un paciente debe pertenecer a la misma clínica que la campaña. Para listas
-- de cumpleaños, además debe coincidir el mes y tener autorización vigente.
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
            and exists (
              select 1 from public.birthday_whatsapp_consents consent
              where consent.patient_id = p.id
                and consent.clinic_id = p.clinic_id
                and consent.allowed
            )
          )
        )
    )
  );

-- Los grants habilitan el acceso a la Data API; RLS sigue limitando filas y roles.
revoke all on public.campaign_redemptions from anon, authenticated;
grant select, insert, delete on public.campaign_redemptions to authenticated;
grant all on public.campaign_redemptions to service_role;

revoke all on public.birthday_campaign_settings from anon, authenticated;
grant select, insert, update on public.birthday_campaign_settings to authenticated;
grant all on public.birthday_campaign_settings to service_role;

revoke all on public.birthday_whatsapp_consents from anon, authenticated;
grant select, insert, update on public.birthday_whatsapp_consents to authenticated;
grant all on public.birthday_whatsapp_consents to service_role;

-- Solo el superadmin puede encender/apagar el nuevo addon Cumpleaños.
-- La acción del panel de superadmin usa service_role y queda permitida.
create or replace function public.guard_premium_features()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (
    coalesce(new.features ->> 'cobro_qr', '') is distinct from coalesce(old.features ->> 'cobro_qr', '')
    or coalesce(new.features ->> 'cumpleanos', '') is distinct from coalesce(old.features ->> 'cumpleanos', '')
  )
  and coalesce(auth.role(), '') <> 'service_role'
  and not exists (select 1 from public.platform_admins where user_id = auth.uid()) then
    raise exception 'Solo el superadmin puede activar o desactivar los módulos protegidos.';
  end if;
  return new;
end; $$;

notify pgrst, 'reload schema';
