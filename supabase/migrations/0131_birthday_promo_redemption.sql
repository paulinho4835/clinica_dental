-- Canje de la promoción de cumpleaños en una limpieza dental.
-- El RPC reduce el precio del tratamiento y registra el canje en una sola
-- transacción; la restricción única impide repetirlo para el mismo paciente
-- durante el año.

create table if not exists public.birthday_promo_redemptions (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  treatment_item_id uuid references public.treatment_items(id) on delete set null,
  treatment_name text not null,
  birthday_month smallint not null check (birthday_month between 1 and 12),
  birthday_year smallint not null check (birthday_year between 2000 and 2100),
  discount_percent numeric(5,2) not null default 10 check (discount_percent = 10),
  original_price numeric(12,2) not null check (original_price > 0),
  discount_amount numeric(12,2) not null check (discount_amount > 0),
  discounted_price numeric(12,2) not null check (discounted_price >= 0),
  redeemed_by uuid references public.profiles(id) on delete set null,
  redeemed_at timestamptz not null default now(),
  constraint birthday_promo_discount_math_check
    check (discount_amount <= original_price and discounted_price = original_price - discount_amount),
  constraint birthday_promo_one_per_patient_year unique (clinic_id, patient_id, birthday_year),
  constraint birthday_promo_one_per_treatment unique (clinic_id, treatment_item_id)
);

create index if not exists birthday_promo_period_idx
  on public.birthday_promo_redemptions (clinic_id, birthday_month, birthday_year);

alter table public.birthday_promo_redemptions enable row level security;
revoke all on table public.birthday_promo_redemptions from public, anon, authenticated;
grant select on table public.birthday_promo_redemptions to authenticated;

drop policy if exists birthday_promo_redemptions_select on public.birthday_promo_redemptions;
create policy birthday_promo_redemptions_select
  on public.birthday_promo_redemptions
  for select to authenticated
  using (
    clinic_id = (select public.auth_clinic_id())
    and (select public.auth_role()) in ('admin', 'recepcionista', 'colega')
  );

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

-- No se permite alterar el precio después de que el sistema registró el
-- descuento; así el precio neto y el rastro del canje no pueden desalinearse.
create or replace function private.prevent_redeemed_birthday_price_change_impl()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.price is distinct from new.price and exists (
    select 1
    from public.birthday_promo_redemptions r
    where r.clinic_id = old.clinic_id
      and r.treatment_item_id = old.id
  ) then
    raise exception 'birthday_promo_price_locked' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function private.prevent_redeemed_birthday_price_change_impl() from public, anon, authenticated;
drop trigger if exists trg_prevent_redeemed_birthday_price_change on public.treatment_items;
create trigger trg_prevent_redeemed_birthday_price_change
  before update of price on public.treatment_items
  for each row
  execute function private.prevent_redeemed_birthday_price_change_impl();

-- La implementación privilegiada vive en un esquema no expuesto por la API.
create or replace function private.redeem_birthday_cleaning_discount_impl(
  p_patient_id uuid,
  p_treatment_item_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_clinic uuid := public.auth_clinic_id();
  v_profile record;
  v_patient record;
  v_item record;
  v_period_date date := (now() at time zone 'America/La_Paz')::date;
  v_birth_month smallint;
  v_birth_year smallint;
  v_discount numeric(12,2);
  v_discounted_price numeric(12,2);
  v_redemption public.birthday_promo_redemptions%rowtype;
begin
  if v_actor is null or v_clinic is null then
    raise exception 'operation_forbidden' using errcode = '42501';
  end if;

  select p.role, p.active as profile_active, c.active as clinic_active
    into v_profile
    from public.profiles p
    join public.clinics c on c.id = p.clinic_id
   where p.id = v_actor and p.clinic_id = v_clinic;
  if not found
     or not coalesce(v_profile.profile_active, false)
     or not coalesce(v_profile.clinic_active, false)
     or v_profile.role not in ('admin', 'recepcionista', 'colega') then
    raise exception 'operation_forbidden' using errcode = '42501';
  end if;

  select p.dob, c.features
    into v_patient
    from public.patients p
    join public.clinics c on c.id = p.clinic_id
   where p.id = p_patient_id and p.clinic_id = v_clinic
   for update of p;
  if not found then
    raise exception 'patient_invalid' using errcode = '22023';
  end if;
  if not (coalesce(v_patient.features, '{}'::jsonb) @> '{"cumpleanos": true}'::jsonb) then
    raise exception 'birthday_promo_not_enabled' using errcode = '22023';
  end if;

  v_birth_month := extract(month from v_period_date)::smallint;
  v_birth_year := extract(year from v_period_date)::smallint;
  if v_patient.dob is null
     or extract(month from v_patient.dob)::smallint <> v_birth_month then
    raise exception 'birthday_promo_outside_birthday_month' using errcode = '22023';
  end if;

  select r.*
    into v_redemption
    from public.birthday_promo_redemptions r
   where r.clinic_id = v_clinic
     and r.patient_id = p_patient_id
     and r.birthday_year = v_birth_year;
  if found then
    if v_redemption.treatment_item_id = p_treatment_item_id then
      return jsonb_build_object(
        'redemptionId', v_redemption.id,
        'discountAmount', v_redemption.discount_amount,
        'originalPrice', v_redemption.original_price,
        'discountedPrice', v_redemption.discounted_price,
        'alreadyApplied', true
      );
    end if;
    raise exception 'birthday_promo_already_redeemed' using errcode = '22023';
  end if;

  select ti.id, ti.price, ti.status,
         coalesce(pc.name, ti.custom_name, '—') as treatment_name
    into v_item
    from public.treatment_items ti
    join public.treatment_phases ph on ph.id = ti.phase_id
    join public.treatment_plans tp on tp.id = ph.plan_id
    left join public.procedure_catalog pc on pc.id = ti.procedure_id
   where ti.id = p_treatment_item_id
     and ti.clinic_id = v_clinic
     and ph.clinic_id = v_clinic
     and tp.clinic_id = v_clinic
     and tp.patient_id = p_patient_id
   for update of ti;
  if not found then
    raise exception 'treatment_invalid' using errcode = '22023';
  end if;
  if v_item.status in ('done', 'cancelled') then
    raise exception 'birthday_promo_treatment_unavailable' using errcode = '22023';
  end if;
  if lower(v_item.treatment_name) not like '%limpieza%' then
    raise exception 'birthday_promo_requires_cleaning' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.payments pay
     where pay.clinic_id = v_clinic
       and pay.patient_id = p_patient_id
       and pay.treatment_item_id = p_treatment_item_id
  ) then
    raise exception 'birthday_promo_treatment_has_payments' using errcode = '22023';
  end if;
  if v_item.price <= 0 then
    raise exception 'birthday_promo_invalid_price' using errcode = '22023';
  end if;

  v_discount := round(v_item.price * 10 / 100, 2);
  v_discounted_price := v_item.price - v_discount;
  if v_discount <= 0 then
    raise exception 'birthday_promo_invalid_price' using errcode = '22023';
  end if;

  update public.treatment_items
     set price = v_discounted_price
   where id = p_treatment_item_id and clinic_id = v_clinic;

  insert into public.birthday_promo_redemptions (
    clinic_id, patient_id, treatment_item_id, treatment_name,
    birthday_month, birthday_year, discount_percent, original_price,
    discount_amount, discounted_price, redeemed_by
  ) values (
    v_clinic, p_patient_id, p_treatment_item_id, v_item.treatment_name,
    v_birth_month, v_birth_year, 10, v_item.price, v_discount,
    v_discounted_price, v_actor
  ) returning * into v_redemption;

  return jsonb_build_object(
    'redemptionId', v_redemption.id,
    'discountAmount', v_discount,
    'originalPrice', v_item.price,
    'discountedPrice', v_discounted_price,
    'alreadyApplied', false
  );
end;
$$;

revoke all on function private.redeem_birthday_cleaning_discount_impl(uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.redeem_birthday_cleaning_discount_impl(uuid, uuid)
  to authenticated;

-- La API publica solo expone un wrapper SECURITY INVOKER; la validación y
-- escritura privilegiadas se hacen dentro del esquema privado.
create or replace function public.redeem_birthday_cleaning_discount(
  p_patient_id uuid,
  p_treatment_item_id uuid
) returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.redeem_birthday_cleaning_discount_impl(
    p_patient_id,
    p_treatment_item_id
  );
$$;

revoke all on function public.redeem_birthday_cleaning_discount(uuid, uuid) from public, anon;
grant execute on function public.redeem_birthday_cleaning_discount(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
