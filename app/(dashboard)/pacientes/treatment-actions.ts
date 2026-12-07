"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { can, canEditPlanItemName } from "@/lib/rbac";

export type ActionState = { error?: string; ok?: boolean; discountAmount?: number };

// Crea un plan de tratamiento con una fase inicial "General".
export async function createPlan(patientId: string): Promise<ActionState> {
  const profile = await getProfile();
  if (!profile) return { error: "Sesión expirada." };
  if (!can(profile.role, "clinical:write"))
    return { error: "Sin permiso clínico." };

  const supabase = await createClient();
  const { data: plan, error } = await supabase
    .from("treatment_plans")
    .insert({ clinic_id: profile.clinicId, patient_id: patientId, created_by: profile.userId })
    .select("id")
    .single();
  if (error || !plan) return { error: error?.message ?? "No se pudo crear el plan." };

  const { error: phErr } = await supabase.from("treatment_phases").insert({
    clinic_id: profile.clinicId,
    plan_id: plan.id,
    phase_no: 1,
    title: "General",
  });
  if (phErr) return { error: phErr.message };

  revalidatePath(`/pacientes/${patientId}`);
  return { ok: true };
}

const ItemSchema = z
  .object({
    patient_id: z.string().uuid(),
    phase_id: z.string().uuid("Fase requerida"),
    procedure_id: z.string().uuid().optional().nullable(),
    custom_name: z.string().trim().min(1).optional().nullable(),
    tooth_fdi: z.string().optional().nullable(),
    price: z.coerce.number().min(0, "Precio inválido"),
    dentist_id: z.string().uuid().optional().nullable(),
  })
  .refine((d) => d.procedure_id || d.custom_name, {
    message: "Elige un procedimiento o escribe su nombre",
  });

export async function addPlanItem(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const profile = await getProfile();
  if (!profile) return { error: "Sesión expirada." };
  if (!can(profile.role, "clinical:write"))
    return { error: "Sin permiso clínico." };

  const parsed = ItemSchema.safeParse({
    patient_id: formData.get("patient_id"),
    phase_id: formData.get("phase_id"),
    procedure_id: formData.get("procedure_id") || null,
    custom_name: formData.get("custom_name") || null,
    tooth_fdi: formData.get("tooth_fdi") || null,
    price: formData.get("price"),
    dentist_id: formData.get("dentist_id") || null,
  });
  if (!parsed.success)
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };

  const supabase = await createClient();
  const { error } = await supabase.from("treatment_items").insert({
    clinic_id: profile.clinicId,
    phase_id: parsed.data.phase_id,
    procedure_id: parsed.data.procedure_id,
    custom_name: parsed.data.custom_name,
    tooth_fdi: parsed.data.tooth_fdi,
    price: parsed.data.price,
    dentist_id: parsed.data.dentist_id,
  });
  if (error) return { error: error.message };

  revalidatePath(`/pacientes/${parsed.data.patient_id}`);
  return { ok: true };
}

// --- Flujo simplificado: un solo campo (descripción) + precio ---------------
const WorkSchema = z.object({
  patient_id: z.string().uuid(),
  description: z.string().trim().min(1, "Escribe el trabajo a realizar"),
  price: z.coerce.number().min(0, "Precio inválido"),
  doctor_id: z.string().uuid().optional().nullable(),
  // Vínculo opcional al catálogo de la clínica (cuando se eligió de la lista).
  procedure_id: z.string().uuid().optional().nullable(),
});

// Agrega un trabajo al plan. Crea plan + fase automáticamente si no existen.
// La fecha/hora queda en treatment_items.created_at (default now()).
export async function addPlanWork(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const profile = await getProfile();
  if (!profile) return { error: "Sesión expirada." };
  if (!can(profile.role, "clinical:write")) return { error: "Sin permiso clínico." };

  const parsed = WorkSchema.safeParse({
    patient_id: formData.get("patient_id"),
    description: formData.get("description"),
    price: formData.get("price"),
    doctor_id: formData.get("doctor_id") || null,
    procedure_id: formData.get("procedure_id") || null,
  });
  if (!parsed.success)
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };

  const supabase = await createClient();

  // Plan más reciente del paciente, o crea uno.
  let planId: string | undefined;
  const { data: plan } = await supabase
    .from("treatment_plans")
    .select("id")
    .eq("patient_id", parsed.data.patient_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  planId = plan?.id;

  if (!planId) {
    const { data: newPlan, error: planErr } = await supabase
      .from("treatment_plans")
      .insert({
        clinic_id: profile.clinicId,
        patient_id: parsed.data.patient_id,
        status: "active",
        created_by: profile.userId,
      })
      .select("id")
      .single();
    if (planErr || !newPlan) return { error: planErr?.message ?? "No se pudo crear el plan." };
    planId = newPlan.id;
  }

  // Primera fase del plan, o créala.
  let phaseId: string | undefined;
  const { data: phase } = await supabase
    .from("treatment_phases")
    .select("id")
    .eq("plan_id", planId)
    .order("phase_no", { ascending: true })
    .limit(1)
    .maybeSingle();
  phaseId = phase?.id;

  if (!phaseId) {
    const { data: newPhase, error: phErr } = await supabase
      .from("treatment_phases")
      .insert({ clinic_id: profile.clinicId, plan_id: planId, phase_no: 1, title: "General" })
      .select("id")
      .single();
    if (phErr || !newPhase) return { error: phErr?.message ?? "No se pudo crear la fase." };
    phaseId = newPhase.id;
  }

  const { error } = await supabase.from("treatment_items").insert({
    clinic_id: profile.clinicId,
    phase_id: phaseId,
    procedure_id: parsed.data.procedure_id ?? null,
    custom_name: parsed.data.description,
    price: parsed.data.price,
    status: "proposed",
    doctor_id: parsed.data.doctor_id ?? null,
  });
  if (error) return { error: error.message };

  revalidatePath(`/pacientes/${parsed.data.patient_id}`);
  return { ok: true };
}

// Marca un trabajo como realizado (✓) o pendiente (✗).
export async function setWorkDone(
  itemId: string,
  done: boolean,
  patientId: string,
): Promise<ActionState> {
  const profile = await getProfile();
  if (!profile) return { error: "Sesión expirada." };
  if (!can(profile.role, "clinical:write")) return { error: "Sin permiso clínico." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("treatment_items")
    .update({
      status: done ? "done" : "proposed",
      done_at: done ? new Date().toISOString() : null,
    })
    .eq("id", itemId);
  if (error) return { error: error.message };

  revalidatePath(`/pacientes/${patientId}`);
  return { ok: true };
}

// Renombra el "Trabajo a realizar" de un ítem ya agregado al plan. Admin,
// doctores y colega pueden usarlo — recepcionista/asistente no. El precio
// NO se toca acá: si el ítem estaba vinculado al catálogo, se desvincula
// (procedure_id -> null) para que el nuevo texto libre se muestre tal cual.
const RenameSchema = z.object({
  item_id: z.string().uuid(),
  patient_id: z.string().uuid(),
  name: z.string().trim().min(1, "Escribe el trabajo a realizar"),
});

export async function updatePlanItemName(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const profile = await getProfile();
  if (!profile) return { error: "Sesión expirada." };
  if (!canEditPlanItemName(profile.role))
    return { error: "Sin permiso para editar el plan." };

  const parsed = RenameSchema.safeParse({
    item_id: formData.get("item_id"),
    patient_id: formData.get("patient_id"),
    name: formData.get("name"),
  });
  if (!parsed.success)
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("treatment_items")
    .update({ custom_name: parsed.data.name, procedure_id: null })
    .eq("id", parsed.data.item_id)
    .eq("clinic_id", profile.clinicId);
  if (error) return { error: error.message };

  revalidatePath(`/pacientes/${parsed.data.patient_id}`);
  return { ok: true };
}

// Corrige el precio de un ítem ya agregado al plan. SOLO el admin — doctores,
// colega y especialista pueden corregir el texto (updatePlanItemName) pero no
// el monto, para que un error de tipeo en el nombre no se use para tocar montos.
const PriceSchema = z.object({
  item_id: z.string().uuid(),
  patient_id: z.string().uuid(),
  price: z.coerce.number().min(0, "Precio inválido"),
});

export async function updatePlanItemPrice(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const profile = await getProfile();
  if (!profile) return { error: "Sesión expirada." };
  if (profile.role !== "admin")
    return { error: "Solo el administrador puede editar el precio." };

  const parsed = PriceSchema.safeParse({
    item_id: formData.get("item_id"),
    patient_id: formData.get("patient_id"),
    price: formData.get("price"),
  });
  if (!parsed.success)
    return { error: parsed.error.issues[0]?.message ?? "Datos inválidos." };

  const supabase = await createClient();
  const { data: birthdayPromo, error: birthdayPromoError } = await supabase
    .from("birthday_promo_redemptions")
    .select("id")
    .eq("clinic_id", profile.clinicId)
    .eq("treatment_item_id", parsed.data.item_id)
    .maybeSingle();
  if (birthdayPromoError) return { error: birthdayPromoError.message };
  if (birthdayPromo) {
    return { error: "Este precio ya incluye una promoción de cumpleaños y está protegido." };
  }

  const { error } = await supabase
    .from("treatment_items")
    .update({ price: parsed.data.price })
    .eq("id", parsed.data.item_id)
    .eq("clinic_id", profile.clinicId);
  if (error?.message.includes("birthday_promo_price_locked")) {
    return { error: "Este precio ya incluye una promoción de cumpleaños y está protegido." };
  }
  if (error) return { error: error.message };

  revalidatePath(`/pacientes/${parsed.data.patient_id}`);
  return { ok: true };
}

const BirthdayPromoSchema = z.object({
  patientId: z.string().uuid(),
  treatmentItemId: z.string().uuid(),
});

// Aplica el descuento desde la BD, donde se validan el mes, el flag de la
// clínica, el tratamiento seleccionado y el canje único por paciente/año.
export async function applyBirthdayPromotion(
  patientId: string,
  treatmentItemId: string,
): Promise<ActionState> {
  const profile = await getProfile();
  if (!profile) return { error: "Sesión expirada." };
  if (!can(profile.role, "billing:write"))
    return { error: "Sin permiso para aplicar promociones." };

  const parsed = BirthdayPromoSchema.safeParse({ patientId, treatmentItemId });
  if (!parsed.success) return { error: "Paciente o tratamiento inválido." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("redeem_birthday_cleaning_discount", {
    p_patient_id: parsed.data.patientId,
    p_treatment_item_id: parsed.data.treatmentItemId,
  });
  if (error) {
    const code = error.message;
    const friendly: Record<string, string> = {
      birthday_promo_not_enabled: "El módulo Cumpleaños está desactivado para esta clínica.",
      birthday_promo_outside_birthday_month: "La promoción solo se puede aplicar durante el mes de cumpleaños registrado.",
      birthday_promo_already_redeemed: "La promoción de este año ya fue aplicada a una limpieza.",
      birthday_promo_requires_cleaning: "La promoción solo aplica a un tratamiento de limpieza dental.",
      birthday_promo_treatment_has_payments: "No se puede aplicar: este tratamiento ya tiene pagos registrados.",
      birthday_promo_treatment_unavailable: "La promoción solo aplica antes de marcar la limpieza como realizada.",
      birthday_promo_invalid_price: "El precio de la limpieza no permite calcular el descuento.",
      treatment_invalid: "El tratamiento no pertenece a la ficha de este paciente.",
      patient_invalid: "No se encontró al paciente en esta clínica.",
      operation_forbidden: "Tu sesión no tiene permiso para aplicar esta promoción.",
    };
    return { error: friendly[code] ?? "No se pudo aplicar la promoción de cumpleaños." };
  }

  const result = data as { discountAmount?: number } | null;
  revalidatePath(`/pacientes/${parsed.data.patientId}`);
  revalidatePath("/cuentas");
  return { ok: true, discountAmount: Number(result?.discountAmount ?? 0) };
}

// Elimina un trabajo del plan. Una vez agregado, SOLO el admin puede borrarlo
// (ni doctores ni recepcionistas pueden modificar el plan).
export async function deleteWork(itemId: string, patientId: string): Promise<ActionState> {
  const profile = await getProfile();
  if (!profile) return { error: "Sesión expirada." };
  if (profile.role !== "admin")
    return { error: "Solo el administrador puede eliminar trabajos del plan." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_treatment_item_with_pending_works", {
    p_item_id: itemId,
    p_patient_id: patientId,
    p_clinic_id: profile.clinicId,
  });
  if (error) return { error: error.message };

  revalidatePath(`/pacientes/${patientId}`);
  return { ok: true };
}

const STATUSES = ["proposed", "approved", "in_progress", "done", "cancelled"] as const;

// Cambiar estado de un item. Pasar a 'done' dispara el trigger que genera
// la comisión del odontólogo y descuenta inventario.
export async function setItemStatus(
  itemId: string,
  status: string,
  patientId: string,
): Promise<ActionState> {
  const profile = await getProfile();
  if (!profile) return { error: "Sesión expirada." };
  if (!can(profile.role, "clinical:write")) return { error: "Sin permiso." };
  if (!STATUSES.includes(status as (typeof STATUSES)[number]))
    return { error: "Estado inválido." };

  const supabase = await createClient();
  const patch: Record<string, unknown> = { status };
  if (status === "done") patch.done_at = new Date().toISOString();

  const { error } = await supabase.from("treatment_items").update(patch).eq("id", itemId);
  if (error) return { error: error.message };

  revalidatePath(`/pacientes/${patientId}`);
  return { ok: true };
}
