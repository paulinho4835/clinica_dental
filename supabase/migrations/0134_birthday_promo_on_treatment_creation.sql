-- El descuento se aplica al agregar la limpieza al plan, no al cobrarla.
-- Así el precio del tratamiento y el canje quedan ligados desde el alta.

create or replace function private.add_treatment_with_birthday_promo_impl(
  p_patient_id uuid,
  p_description text,
  p_price numeric,
  p_doctor_id uuid,
  p_procedure_id uuid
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
  v_procedure_name text;
  v_settings record;
  v_plan_id uuid;
  v_phase_id uuid;
  v_item_id uuid;
  v_treatment_name text;
  v_period_date date := (now() at time zone 'America/La_Paz')::date;
  v_birth_month smallint;
  v_birth_year smallint;
  v_discount_mode text := 'percent';
  v_configured_discount numeric(12,2) := 10;
  v_original_price numeric(12,2);
  v_discount numeric(12,2);
  v_discounted_price numeric(12,2);
  v_effective_percent numeric(5,2);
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

  if p_patient_id is null or p_description is null
     or char_length(trim(p_description)) = 0
     or char_length(p_description) > 2000
     or p_price is null or p_price <= 0 or p_price > 1000000000 then
    raise exception 'birthday_promo_work_invalid' using errcode = '22023';
  end if;
  v_original_price := round(p_price, 2);
  if v_original_price <= 0 then
    raise exception 'birthday_promo_work_invalid' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext(v_clinic::text || ':' || p_patient_id::text));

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

  if p_procedure_id is not null then
    select pc.name
      into v_procedure_name
      from public.procedure_catalog pc
     where pc.id = p_procedure_id
       and pc.clinic_id = v_clinic
       and pc.active;
    if not found then
      raise exception 'procedure_invalid' using errcode = '22023';
    end if;
  end if;
  v_treatment_name := coalesce(v_procedure_name, trim(p_description));
  if lower(v_treatment_name) not like '%limpieza%' then
    raise exception 'birthday_promo_requires_cleaning' using errcode = '22023';
  end if;

  if exists (
    select 1
      from public.birthday_promo_redemptions r
     where r.clinic_id = v_clinic
       and r.patient_id = p_patient_id
       and r.birthday_year = v_birth_year
  ) then
    raise exception 'birthday_promo_already_redeemed' using errcode = '22023';
  end if;

  if p_doctor_id is not null then
    perform 1
      from public.profiles pr
     where pr.id = p_doctor_id
       and pr.clinic_id = v_clinic
       and pr.active
       and pr.role in ('colega', 'odontologo_general', 'especialista', 'admin');
    if not found or (v_profile.role = 'colega' and p_doctor_id <> v_actor) then
      raise exception 'doctor_invalid' using errcode = '22023';
    end if;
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
    v_discount := round(v_original_price * v_configured_discount / 100, 2);
  elsif v_discount_mode = 'amount' then
    v_discount := v_configured_discount;
  else
    raise exception 'birthday_promo_configuration_invalid' using errcode = '22023';
  end if;
  v_discounted_price := round(v_original_price - v_discount, 2);
  if v_discount <= 0 or v_discount >= v_original_price or v_discounted_price <= 0 then
    raise exception 'birthday_promo_discount_exceeds_price' using errcode = '22023';
  end if;

  select tp.id
    into v_plan_id
    from public.treatment_plans tp
   where tp.clinic_id = v_clinic and tp.patient_id = p_patient_id
   order by tp.created_at desc, tp.id desc
   limit 1
   for update;
  if v_plan_id is null then
    insert into public.treatment_plans (clinic_id, patient_id, status, created_by)
    values (v_clinic, p_patient_id, 'active', v_actor)
    returning id into v_plan_id;
  end if;

  select ph.id
    into v_phase_id
    from public.treatment_phases ph
   where ph.clinic_id = v_clinic and ph.plan_id = v_plan_id
   order by ph.phase_no asc, ph.id asc
   limit 1
   for update;
  if v_phase_id is null then
    insert into public.treatment_phases (clinic_id, plan_id, phase_no, title)
    values (v_clinic, v_plan_id, 1, 'General')
    returning id into v_phase_id;
  end if;

  insert into public.treatment_items (
    clinic_id, phase_id, procedure_id, custom_name,
    price, status, doctor_id
  ) values (
    v_clinic, v_phase_id, p_procedure_id, trim(p_description),
    v_discounted_price, 'proposed', p_doctor_id
  ) returning id into v_item_id;

  v_effective_percent := round(v_discount * 100 / v_original_price, 2);
  insert into public.birthday_promo_redemptions (
    clinic_id, patient_id, treatment_item_id, treatment_name,
    birthday_month, birthday_year, discount_percent, discount_mode,
    configured_discount, original_price, discount_amount,
    discounted_price, redeemed_by
  ) values (
    v_clinic, p_patient_id, v_item_id, v_treatment_name,
    v_birth_month, v_birth_year, v_effective_percent, v_discount_mode,
    v_configured_discount, v_original_price, v_discount,
    v_discounted_price, v_actor
  );

  return jsonb_build_object(
    'treatmentItemId', v_item_id,
    'originalPrice', v_original_price,
    'discountAmount', v_discount,
    'discountedPrice', v_discounted_price,
    'promotionApplied', true
  );
end;
$$;

revoke all on function private.add_treatment_with_birthday_promo_impl(
  uuid, text, numeric, uuid, uuid
) from public, anon, authenticated;
grant execute on function private.add_treatment_with_birthday_promo_impl(
  uuid, text, numeric, uuid, uuid
) to authenticated;

create or replace function public.add_treatment_with_birthday_promo_atomic(
  p_patient_id uuid,
  p_description text,
  p_price numeric,
  p_doctor_id uuid,
  p_procedure_id uuid
) returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.add_treatment_with_birthday_promo_impl(
    p_patient_id, p_description, p_price, p_doctor_id, p_procedure_id
  );
$$;

revoke all on function public.add_treatment_with_birthday_promo_atomic(
  uuid, text, numeric, uuid, uuid
) from public, anon;
grant execute on function public.add_treatment_with_birthday_promo_atomic(
  uuid, text, numeric, uuid, uuid
) to authenticated;

-- Desde aquí el RPC del pago solo registra cobros. La promoción ya se guardó
-- al crear el tratamiento, así que no se admite volver a aplicarla al cobrar.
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
begin
  if coalesce(p_apply_birthday_promo, false) then
    raise exception 'birthday_promo_must_apply_when_adding_work' using errcode = '22023';
  end if;
  return public.create_patient_payment_atomic(
    p_patient_id, p_amount, p_method, p_received_at, p_doctor_id,
    p_commission_pct, p_note, p_collected_by_id, p_treatment_item_id,
    p_idempotency_key, p_request_hash
  );
end;
$$;

notify pgrst, 'reload schema';
