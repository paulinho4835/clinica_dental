-- Configuración de promoción y aplicación atómica junto con el cobro.

alter table public.birthday_campaign_settings
  add column discount_mode text not null default 'percent',
  add column discount_value numeric(12,2) not null default 10;

alter table public.birthday_campaign_settings
  add constraint birthday_campaign_discount_settings_check
  check (
    discount_value >= 0
    and (
      (discount_mode = 'percent' and discount_value <= 100)
      or discount_mode = 'amount'
    )
  );

alter table public.birthday_promo_redemptions
  drop constraint if exists birthday_promo_redemptions_discount_percent_check,
  drop constraint if exists birthday_promo_discount_math_check,
  alter column discount_percent drop default,
  alter column discount_percent drop not null,
  add column discount_mode text not null default 'percent',
  add column configured_discount numeric(12,2) not null default 10;

alter table public.birthday_promo_redemptions
  add constraint birthday_promo_redemption_discount_mode_check
    check (discount_mode in ('percent', 'amount')),
  add constraint birthday_promo_redemption_configured_discount_check
    check (
      configured_discount > 0
      and (discount_mode <> 'percent' or configured_discount <= 100)
    ),
  add constraint birthday_promo_redemption_percent_check
    check (discount_percent is null or discount_percent between 0 and 100),
  add constraint birthday_promo_discount_math_check
    check (
      discount_amount > 0
      and discount_amount < original_price
      and discounted_price = original_price - discount_amount
    );

-- Migra la frase anterior para que las campañas existentes reflejen la nueva
-- regla configurable sin afirmar que todas ofrecen un 10%.
update public.birthday_campaign_settings
   set message = replace(message, 'tienes un 10% de descuento', 'tienes {descuento}')
 where message like '%tienes un 10% de descuento%';

update public.campaigns
   set message = replace(message, 'tienes un 10% de descuento', 'tienes {descuento}')
 where birthday_month is not null
   and message like '%tienes un 10% de descuento%';

-- Deja de ofrecer un canje separado que modificaba el precio antes del cobro.
revoke all on function public.redeem_birthday_cleaning_discount(uuid, uuid)
  from public, anon, authenticated;
drop function if exists public.redeem_birthday_cleaning_discount(uuid, uuid);
revoke all on function private.redeem_birthday_cleaning_discount_impl(uuid, uuid)
  from public, anon, authenticated;
drop function if exists private.redeem_birthday_cleaning_discount_impl(uuid, uuid);

create or replace function private.create_patient_payment_with_birthday_promo_impl(
  p_patient_id uuid,
  p_amount numeric,
  p_method public.payment_method,
  p_received_at timestamptz,
  p_doctor_id uuid,
  p_commission_pct numeric,
  p_note text,
  p_collected_by_id uuid,
  p_treatment_item_id uuid,
  p_idempotency_key text,
  p_request_hash text,
  p_apply_birthday_promo boolean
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
  v_existing_payment public.clinic_operation_idempotency%rowtype;
  v_existing public.birthday_promo_redemptions%rowtype;
  v_settings record;
  v_period_date date := (now() at time zone 'America/La_Paz')::date;
  v_birth_month smallint;
  v_birth_year smallint;
  v_discount_mode text := 'percent';
  v_configured_discount numeric(12,2) := 10;
  v_discount numeric(12,2);
  v_discounted_price numeric(12,2);
  v_effective_percent numeric(5,2);
  v_paid numeric(12,2);
begin
  if not coalesce(p_apply_birthday_promo, false) then
    return public.create_patient_payment_atomic(
      p_patient_id, p_amount, p_method, p_received_at, p_doctor_id,
      p_commission_pct, p_note, p_collected_by_id, p_treatment_item_id,
      p_idempotency_key, p_request_hash
    );
  end if;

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

  if p_idempotency_key is null or char_length(trim(p_idempotency_key)) = 0
     or char_length(p_idempotency_key) > 120 or p_request_hash is null
     or char_length(p_request_hash) = 0 then
    raise exception 'idempotency_invalid' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_clinic::text || ':' || p_idempotency_key));
  select * into v_existing_payment
    from public.clinic_operation_idempotency
   where clinic_id = v_clinic and key = p_idempotency_key
   for update;
  if found then
    if v_existing_payment.request_hash is distinct from p_request_hash
       or v_existing_payment.operation <> 'create_patient_payment' then
      raise exception 'idempotency_key_reused' using errcode = '22023';
    end if;
    return v_existing_payment.response_body;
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

  select r.*
    into v_existing
    from public.birthday_promo_redemptions r
   where r.clinic_id = v_clinic
     and r.patient_id = p_patient_id
     and r.birthday_year = extract(year from v_period_date)::smallint
   for update;
  if found then
    if v_existing.treatment_item_id is distinct from p_treatment_item_id then
      raise exception 'birthday_promo_already_redeemed' using errcode = '22023';
    end if;
    select coalesce(sum(pay.amount), 0)
      into v_paid
      from public.payments pay
     where pay.clinic_id = v_clinic
       and pay.patient_id = p_patient_id
       and pay.treatment_item_id = p_treatment_item_id;
    if p_amount is null or p_amount <= 0 or p_amount > v_item.price - v_paid then
      raise exception 'birthday_promo_payment_exceeds_balance' using errcode = '22023';
    end if;
    return public.create_patient_payment_atomic(
      p_patient_id, p_amount, p_method, p_received_at, p_doctor_id,
      p_commission_pct, p_note, p_collected_by_id, p_treatment_item_id,
      p_idempotency_key, p_request_hash
    );
  end if;

  v_birth_month := extract(month from v_period_date)::smallint;
  v_birth_year := extract(year from v_period_date)::smallint;
  if v_patient.dob is null
     or extract(month from v_patient.dob)::smallint <> v_birth_month then
    raise exception 'birthday_promo_outside_birthday_month' using errcode = '22023';
  end if;
  if v_item.status in ('done', 'cancelled') then
    raise exception 'birthday_promo_treatment_unavailable' using errcode = '22023';
  end if;
  if lower(v_item.treatment_name) not like '%limpieza%' then
    raise exception 'birthday_promo_requires_cleaning' using errcode = '22023';
  end if;
  if exists (
    select 1
      from public.invoice_items ii
      join public.invoices inv on inv.id = ii.invoice_id
     where ii.clinic_id = v_clinic
       and ii.treatment_item_id = p_treatment_item_id
  ) then
    raise exception 'birthday_promo_treatment_invoiced' using errcode = '22023';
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

  select s.discount_mode, s.discount_value
    into v_settings
    from public.birthday_campaign_settings s
   where s.clinic_id = v_clinic;
  if found then
    v_discount_mode := v_settings.discount_mode;
    v_configured_discount := v_settings.discount_value;
  end if;
  if v_configured_discount <= 0 then
    raise exception 'birthday_promo_disabled' using errcode = '22023';
  end if;

  if v_discount_mode = 'percent' then
    v_discount := round(v_item.price * v_configured_discount / 100, 2);
  elsif v_discount_mode = 'amount' then
    v_discount := v_configured_discount;
  else
    raise exception 'birthday_promo_configuration_invalid' using errcode = '22023';
  end if;
  v_discounted_price := round(v_item.price - v_discount, 2);
  if v_discount <= 0 or v_discount >= v_item.price or v_discounted_price <= 0 then
    raise exception 'birthday_promo_discount_exceeds_price' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > v_discounted_price then
    raise exception 'birthday_promo_payment_exceeds_balance' using errcode = '22023';
  end if;

  update public.treatment_items
     set price = v_discounted_price
   where id = p_treatment_item_id and clinic_id = v_clinic;

  v_effective_percent := round(v_discount * 100 / v_item.price, 2);
  insert into public.birthday_promo_redemptions (
    clinic_id, patient_id, treatment_item_id, treatment_name,
    birthday_month, birthday_year, discount_percent, discount_mode,
    configured_discount, original_price, discount_amount,
    discounted_price, redeemed_by
  ) values (
    v_clinic, p_patient_id, p_treatment_item_id, v_item.treatment_name,
    v_birth_month, v_birth_year, v_effective_percent, v_discount_mode,
    v_configured_discount, v_item.price, v_discount,
    v_discounted_price, v_actor
  );

  -- La promoción y el pago viven en una sola transacción: un error al crear
  -- el pago revierte también el precio y el registro del canje.
  return public.create_patient_payment_atomic(
    p_patient_id, p_amount, p_method, p_received_at, p_doctor_id,
    p_commission_pct, p_note, p_collected_by_id, p_treatment_item_id,
    p_idempotency_key, p_request_hash
  );
end;
$$;

revoke all on function private.create_patient_payment_with_birthday_promo_impl(
  uuid, numeric, public.payment_method, timestamptz, uuid, numeric,
  text, uuid, uuid, text, text, boolean
) from public, anon, authenticated;
grant execute on function private.create_patient_payment_with_birthday_promo_impl(
  uuid, numeric, public.payment_method, timestamptz, uuid, numeric,
  text, uuid, uuid, text, text, boolean
) to authenticated;

create or replace function public.create_patient_payment_with_birthday_promo_atomic(
  p_patient_id uuid,
  p_amount numeric,
  p_method public.payment_method,
  p_received_at timestamptz,
  p_doctor_id uuid,
  p_commission_pct numeric,
  p_note text,
  p_collected_by_id uuid,
  p_treatment_item_id uuid,
  p_idempotency_key text,
  p_request_hash text,
  p_apply_birthday_promo boolean
) returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.create_patient_payment_with_birthday_promo_impl(
    p_patient_id, p_amount, p_method, p_received_at, p_doctor_id,
    p_commission_pct, p_note, p_collected_by_id, p_treatment_item_id,
    p_idempotency_key, p_request_hash, p_apply_birthday_promo
  );
$$;

revoke all on function public.create_patient_payment_with_birthday_promo_atomic(
  uuid, numeric, public.payment_method, timestamptz, uuid, numeric,
  text, uuid, uuid, text, text, boolean
) from public, anon;
grant execute on function public.create_patient_payment_with_birthday_promo_atomic(
  uuid, numeric, public.payment_method, timestamptz, uuid, numeric,
  text, uuid, uuid, text, text, boolean
) to authenticated;

notify pgrst, 'reload schema';
