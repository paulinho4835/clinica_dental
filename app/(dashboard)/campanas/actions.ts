"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getProfile, type CurrentProfile } from "@/lib/auth";
import { getClinicFeatures } from "@/lib/superadmin";
import { normalizePhone } from "@/lib/phone-utils";
import { birthdayCampaignName, DEFAULT_BIRTHDAY_MESSAGE } from "@/lib/birthday-campaign";

export type CampaignListItem = {
  id: string;
  name: string;
  message: string;
  createdAt: string;
  sentCount: number;
  totalPatients: number;
  birthdayMonth: number | null;
  birthdayYear: number | null;
};

export type CreateCampaignState =
  | { ok: true; id: string }
  | { ok: false; error: string };

export type CampaignDetail = {
  id: string;
  name: string;
  message: string;
  birthdayMonth: number | null;
  birthdayYear: number | null;
} | null;

export type CampaignPatientRow = {
  id: string;
  fullName: string;
  phone: string | null;
  dob: string | null;
  sentAt: string | null;
  redeemedAt: string | null;
  marketingConsent: boolean;
};
export type CampaignPatientsResult = {
  patients: CampaignPatientRow[];
  error: string | null;
};

export type SendState = { ok: true } | { ok: false; error: string };
export type BirthdayOverview = {
  birthdayCount: number;
  withWhatsApp: number;
  eligibleCount: number;
  error?: string;
};
export type BirthdayMessageTemplate = { message: string; error?: string };
export type BirthdayCampaign = {
  id: string;
  name: string;
  message: string;
  sentCount: number;
  redeemedCount: number;
};
export type CreateBirthdayCampaignState =
  | { ok: true; id: string; alreadyExists: boolean }
  | { ok: false; error: string };

function birthMonth(dob: string | null): number | null {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const month = Number(dob.slice(5, 7));
  return month >= 1 && month <= 12 ? month : null;
}

function validBirthdayPeriod(month: number, year: number): boolean {
  return Number.isInteger(month) && month >= 1 && month <= 12 &&
    Number.isInteger(year) && year >= 2000 && year <= 2100;
}

async function listClinicPatients(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clinicId: string,
  birthdayMonth?: number,
): Promise<{ patients: { id: string; full_name: string; phone: string | null; dob: string | null }[]; error: string | null }> {
  const patients: {
    id: string;
    full_name: string;
    phone: string | null;
    dob: string | null;
  }[] = [];

  // La API limita cada respuesta a 1000 filas; pagina para incluir a toda la clínica.
  for (let from = 0; ; from += 1000) {
    let query = supabase
      .from("patients")
      .select("id, full_name, phone, dob")
      .eq("clinic_id", clinicId);
    if (birthdayMonth != null) query = query.eq("birth_month", birthdayMonth);

    const { data, error } = await query
      .order(birthdayMonth == null ? "full_name" : "dob", { ascending: true })
      .order("full_name", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + 999);

    if (error || !data) {
      console.error("No se pudo cargar la lista de pacientes para campañas.", error);
      return { patients: [], error: "No se pudo cargar la lista de pacientes. Inténtalo de nuevo." };
    }
    patients.push(...data);
    if (data.length < 1000) break;
  }

  return { patients, error: null };
}

async function consentedPatientIds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clinicId: string,
  patientIds: string[],
): Promise<{ ids: Set<string>; error: string | null }> {
  const ids = new Set<string>();
  for (let offset = 0; offset < patientIds.length; offset += 200) {
    const chunk = patientIds.slice(offset, offset + 200);
    const { data, error } = await supabase
      .from("birthday_whatsapp_consents")
      .select("patient_id")
      .eq("clinic_id", clinicId)
      .eq("allowed", true)
      .in("patient_id", chunk);
    if (error) {
      console.error("No se pudo cargar el consentimiento de cumpleaños.", error);
      return { ids: new Set(), error: "No se pudo cargar el permiso de contacto. Inténtalo de nuevo." };
    }
    for (const row of data ?? []) ids.add(row.patient_id);
  }
  return { ids, error: null };
}

async function listBirthdayPhones(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clinicId: string,
  month: number,
): Promise<{ patients: { id: string; phone: string | null }[]; count: number; error: string | null }> {
  const patients: { id: string; phone: string | null }[] = [];
  let birthdayCount = 0;
  for (let from = 0; ; from += 1000) {
    const { data, count, error } = await supabase
      .from("patients")
      .select("id, phone", { count: from === 0 ? "exact" : undefined })
      .eq("clinic_id", clinicId)
      .eq("birth_month", month)
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error || !data) {
      console.error("No se pudo contar cumpleaños.", error);
      return { patients: [], count: 0, error: "No se pudo consultar los cumpleaños. Inténtalo de nuevo." };
    }
    if (from === 0) birthdayCount = count ?? data.length;
    patients.push(...data);
    if (data.length < 1000) break;
  }
  return { patients, count: birthdayCount, error: null };
}

// Roles que pueden ver/enviar campañas (mismo criterio que wa_masivo).
const CAMPAIGN_ROLES = new Set(["admin", "recepcionista", "colega"]);
// Solo el admin puede crear campañas; el resto solo las ve y envía mensajes.
const CAMPAIGN_CREATE_ROLES = new Set(["admin"]);

async function requireCampaignAccess(): Promise<
  { error: string } | { profile: CurrentProfile }
> {
  const [profile, features] = await Promise.all([getProfile(), getClinicFeatures()]);
  if (!profile) return { error: "Sesión expirada." };
  if (!features.campanas) return { error: "Módulo de campañas no habilitado." };
  if (!CAMPAIGN_ROLES.has(profile.role)) return { error: "Sin permiso para campañas." };
  return { profile };
}

async function requireBirthdayAccess(): Promise<
  { error: string } | { profile: CurrentProfile }
> {
  const [profile, features] = await Promise.all([getProfile(), getClinicFeatures()]);
  if (!profile) return { error: "Sesión expirada." };
  if (!features.cumpleanos) return { error: "El módulo Cumpleaños no está habilitado." };
  if (!CAMPAIGN_ROLES.has(profile.role)) return { error: "Sin permiso para Cumpleaños." };
  return { profile };
}

async function requireCampaignRecordAccess(campaignId: string): Promise<
  | { error: string }
  | {
      profile: CurrentProfile;
      campaign: {
        id: string;
        name: string;
        message: string;
        birthday_month: number | null;
        birthday_year: number | null;
      };
      supabase: Awaited<ReturnType<typeof createClient>>;
    }
> {
  const profile = await getProfile();
  if (!profile) return { error: "Sesión expirada." };
  if (!CAMPAIGN_ROLES.has(profile.role)) return { error: "Sin permiso para campañas." };

  const supabase = await createClient();
  const { data: campaign } = await supabase
    .from("campaigns")
    .select("id, name, message, birthday_month, birthday_year")
    .eq("id", campaignId)
    .eq("clinic_id", profile.clinicId)
    .maybeSingle();
  if (!campaign) return { error: "No se encontró el mensaje." };

  const features = await getClinicFeatures();
  if (campaign.birthday_month != null ? !features.cumpleanos : !features.campanas) {
    return {
      error: campaign.birthday_month != null
        ? "El módulo Cumpleaños no está habilitado."
        : "Módulo de campañas no habilitado.",
    };
  }
  return { profile, campaign, supabase };
}

function revalidateCampaignPages(campaignId: string, isBirthday: boolean) {
  revalidatePath(isBirthday ? `/cumpleanos/${campaignId}` : `/campanas/${campaignId}`);
  revalidatePath(isBirthday ? "/cumpleanos" : "/campanas");
}

// Cuenta cuántos pacientes de la clínica tienen teléfono registrado — el
// universo total contra el que se calcula el progreso de una campaña.
async function countPatientsWithPhone(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clinicId: string,
): Promise<number> {
  const { count } = await supabase
    .from("patients")
    .select("id", { count: "exact", head: true })
    .eq("clinic_id", clinicId)
    .not("phone", "is", null)
    .neq("phone", "");
  return count ?? 0;
}

export async function listCampaigns(): Promise<CampaignListItem[]> {
  const access = await requireCampaignAccess();
  if ("error" in access) return [];
  const { profile } = access;

  const supabase = await createClient();
  const { data: campaigns } = await supabase
    .from("campaigns")
    .select("id, name, message, created_at, birthday_month, birthday_year")
    .eq("clinic_id", profile.clinicId)
    .is("birthday_month", null)
    .order("created_at", { ascending: false });

  if (!campaigns || campaigns.length === 0) return [];

  const totalPatients = await countPatientsWithPhone(supabase, profile.clinicId);

  const results: CampaignListItem[] = [];
  for (const c of campaigns) {
    const { count } = await supabase
      .from("campaign_sends")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", c.id);
    results.push({
      id: c.id,
      name: c.name,
      message: c.message,
      createdAt: c.created_at,
      sentCount: count ?? 0,
      totalPatients,
      birthdayMonth: c.birthday_month ?? null,
      birthdayYear: c.birthday_year ?? null,
    });
  }
  return results;
}

export async function createCampaign(
  name: string,
  message: string,
): Promise<CreateCampaignState> {
  const access = await requireCampaignAccess();
  if ("error" in access) return { ok: false, error: access.error };
  const { profile } = access;
  if (!CAMPAIGN_CREATE_ROLES.has(profile.role)) {
    return { ok: false, error: "Solo el administrador puede crear campañas." };
  }

  const trimmedName = name.trim();
  const trimmedMessage = message.trim();
  if (!trimmedName) return { ok: false, error: "El nombre de la campaña es requerido." };
  if (!trimmedMessage) return { ok: false, error: "El mensaje es requerido." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("campaigns")
    .insert({
      clinic_id: profile.clinicId,
      name: trimmedName,
      message: trimmedMessage,
      created_by: profile.userId,
    })
    .select("id")
    .single();

  if (error || !data) return { ok: false, error: error?.message ?? "No se pudo crear la campaña." };

  revalidatePath("/campanas");
  return { ok: true, id: data.id };
}

export async function getBirthdayOverview(month: number): Promise<BirthdayOverview> {
  const access = await requireBirthdayAccess();
  if ("error" in access) return { birthdayCount: 0, withWhatsApp: 0, eligibleCount: 0, error: access.error };
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    return { birthdayCount: 0, withWhatsApp: 0, eligibleCount: 0, error: "Selecciona un mes válido." };
  }

  const supabase = await createClient();
  const result = await listBirthdayPhones(supabase, access.profile.clinicId, month);
  if (result.error) return { birthdayCount: 0, withWhatsApp: 0, eligibleCount: 0, error: result.error };
  const withWhatsApp = result.patients.filter((patient) => normalizePhone(patient.phone));
  const consent = await consentedPatientIds(
    supabase,
    access.profile.clinicId,
    withWhatsApp.map((patient) => patient.id),
  );
  if (consent.error) {
    return { birthdayCount: 0, withWhatsApp: 0, eligibleCount: 0, error: consent.error };
  }
  return {
    birthdayCount: result.count,
    withWhatsApp: withWhatsApp.length,
    eligibleCount: withWhatsApp.filter((patient) => consent.ids.has(patient.id)).length,
  };
}

export async function getBirthdayMessageTemplate(): Promise<BirthdayMessageTemplate> {
  const access = await requireBirthdayAccess();
  if ("error" in access) return { message: DEFAULT_BIRTHDAY_MESSAGE, error: access.error };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("birthday_campaign_settings")
    .select("message")
    .eq("clinic_id", access.profile.clinicId)
    .maybeSingle();
  if (error) {
    console.error("No se pudo cargar el mensaje de cumpleaños.", error);
    return { message: DEFAULT_BIRTHDAY_MESSAGE, error: "No se pudo cargar el mensaje guardado." };
  }
  return { message: data?.message ?? DEFAULT_BIRTHDAY_MESSAGE };
}

async function persistBirthdayMessageTemplate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  clinicId: string,
  userId: string,
  message: string,
): Promise<string | null> {
  const { error } = await supabase.from("birthday_campaign_settings").upsert(
    { clinic_id: clinicId, message, updated_by: userId, updated_at: new Date().toISOString() },
    { onConflict: "clinic_id" },
  );
  if (error) {
    console.error("No se pudo guardar el mensaje de cumpleaños.", error);
    return "No se pudo guardar el mensaje. Inténtalo de nuevo.";
  }
  return null;
}

export async function saveBirthdayMessageTemplate(message: string): Promise<SendState> {
  const access = await requireBirthdayAccess();
  if ("error" in access) return { ok: false, error: access.error };
  if (!CAMPAIGN_CREATE_ROLES.has(access.profile.role)) {
    return { ok: false, error: "Solo el administrador puede guardar este mensaje." };
  }
  const trimmedMessage = message.trim();
  if (!trimmedMessage || trimmedMessage.length > 2000) {
    return { ok: false, error: "El mensaje debe tener entre 1 y 2000 caracteres." };
  }
  const supabase = await createClient();
  const error = await persistBirthdayMessageTemplate(
    supabase,
    access.profile.clinicId,
    access.profile.userId,
    trimmedMessage,
  );
  if (error) return { ok: false, error };
  revalidatePath("/cumpleanos");
  return { ok: true };
}

export async function getBirthdayCampaign(
  month: number,
  year: number,
): Promise<BirthdayCampaign | null> {
  const access = await requireBirthdayAccess();
  if ("error" in access || !validBirthdayPeriod(month, year)) return null;

  const supabase = await createClient();
  const { data: campaign } = await supabase
    .from("campaigns")
    .select("id, name, message")
    .eq("clinic_id", access.profile.clinicId)
    .eq("birthday_month", month)
    .eq("birthday_year", year)
    .maybeSingle();

  if (!campaign) return null;

  const { count } = await supabase
    .from("campaign_sends")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaign.id);

  const { count: redeemedCount } = await supabase
    .from("campaign_redemptions")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaign.id);

  return { ...campaign, sentCount: count ?? 0, redeemedCount: redeemedCount ?? 0 };
}

export async function createBirthdayCampaign(
  month: number,
  year: number,
  message: string,
): Promise<CreateBirthdayCampaignState> {
  const access = await requireBirthdayAccess();
  if ("error" in access) return { ok: false, error: access.error };
  if (!CAMPAIGN_CREATE_ROLES.has(access.profile.role)) {
    return { ok: false, error: "Solo el administrador puede preparar la lista de cumpleaños." };
  }
  if (!validBirthdayPeriod(month, year)) {
    return { ok: false, error: "Selecciona un mes y año válidos." };
  }

  const trimmedMessage = message.trim();
  if (!trimmedMessage || trimmedMessage.length > 2000) {
    return { ok: false, error: "El mensaje debe tener entre 1 y 2000 caracteres." };
  }

  const supabase = await createClient();
  const templateError = await persistBirthdayMessageTemplate(
    supabase,
    access.profile.clinicId,
    access.profile.userId,
    trimmedMessage,
  );
  if (templateError) return { ok: false, error: templateError };

  const { data: existing } = await supabase
    .from("campaigns")
    .select("id")
    .eq("clinic_id", access.profile.clinicId)
    .eq("birthday_month", month)
    .eq("birthday_year", year)
    .maybeSingle();

  if (existing) return { ok: true, id: existing.id, alreadyExists: true };

  const name = birthdayCampaignName(month, year);
  const { data, error } = await supabase
    .from("campaigns")
    .insert({
      clinic_id: access.profile.clinicId,
      name,
      message: trimmedMessage,
      birthday_month: month,
      birthday_year: year,
      created_by: access.profile.userId,
    })
    .select("id")
    .single();

  if (error || !data) {
    // Si otra pestaña inicia el mismo periodo al mismo tiempo, continuar con su lista.
    if (error?.code === "23505") {
      const { data: concurrent } = await supabase
        .from("campaigns")
        .select("id")
        .eq("clinic_id", access.profile.clinicId)
        .eq("birthday_month", month)
        .eq("birthday_year", year)
        .maybeSingle();
      if (concurrent) return { ok: true, id: concurrent.id, alreadyExists: true };
    }
    return { ok: false, error: error?.message ?? "No se pudo preparar la lista de cumpleaños." };
  }

  revalidatePath("/cumpleanos");
  return { ok: true, id: data.id, alreadyExists: false };
}

export async function getCampaign(campaignId: string): Promise<CampaignDetail> {
  const access = await requireCampaignRecordAccess(campaignId);
  if ("error" in access) return null;
  const { campaign } = access;
  return {
    id: campaign.id,
    name: campaign.name,
    message: campaign.message,
    birthdayMonth: campaign.birthday_month ?? null,
    birthdayYear: campaign.birthday_year ?? null,
  };
}

// Para cumpleaños el filtro por mes corre en Postgres con birth_month y su
// índice; las campañas generales conservan la lista completa de la clínica.
export async function listPatientsForCampaign(
  campaignId: string,
): Promise<CampaignPatientsResult> {
  const access = await requireCampaignRecordAccess(campaignId);
  if ("error" in access) return { patients: [], error: access.error };
  const { profile, campaign, supabase } = access;
  const result = await listClinicPatients(
    supabase,
    profile.clinicId,
    campaign.birthday_month ?? undefined,
  );
  if (result.error) return { patients: [], error: result.error };
  let patients = result.patients;
  if (campaign.birthday_month != null) {
    patients = patients
      .filter((patient) => birthMonth(patient.dob) === campaign.birthday_month)
      .sort((a, b) => {
        const dayA = a.dob?.slice(8, 10) ?? "99";
        const dayB = b.dob?.slice(8, 10) ?? "99";
        return dayA.localeCompare(dayB) || a.full_name.localeCompare(b.full_name);
      });
  }

  if (patients.length === 0) return { patients: [], error: null };

  const { data: sends, error: sendsError } = await supabase
    .from("campaign_sends")
    .select("patient_id, sent_at")
    .eq("campaign_id", campaignId);
  if (sendsError) {
    console.error("No se pudo cargar el avance de la campaña.", sendsError);
    return { patients: [], error: "No se pudo cargar el avance de la campaña. Inténtalo de nuevo." };
  }

  let redemptions: { patient_id: string; redeemed_at: string }[] = [];
  let consents = new Set<string>();
  if (campaign.birthday_month != null) {
    const redemptionResult = await supabase
      .from("campaign_redemptions")
      .select("patient_id, redeemed_at")
      .eq("campaign_id", campaignId);
    if (redemptionResult.error) {
      console.error("No se pudo cargar el avance de canjes.", redemptionResult.error);
      return { patients: [], error: "No se pudo cargar el avance de canjes. Inténtalo de nuevo." };
    }
    redemptions = redemptionResult.data ?? [];

    const consentResult = await consentedPatientIds(
      supabase,
      profile.clinicId,
      patients.map((patient) => patient.id),
    );
    if (consentResult.error) return { patients: [], error: consentResult.error };
    consents = consentResult.ids;
  }

  const sendsByPatient = new Map((sends ?? []).map((s) => [s.patient_id, s.sent_at]));
  const redemptionsByPatient = new Map(redemptions.map((r) => [r.patient_id, r.redeemed_at]));

  return {
    patients: patients.map((p) => ({
      id: p.id,
      fullName: p.full_name,
      phone: p.phone,
      dob: p.dob,
      sentAt: sendsByPatient.get(p.id) ?? null,
      redeemedAt: redemptionsByPatient.get(p.id) ?? null,
      marketingConsent: consents.has(p.id),
    })),
    error: null,
  };
}

export async function markSent(campaignId: string, patientId: string): Promise<SendState> {
  const access = await requireCampaignRecordAccess(campaignId);
  if ("error" in access) return { ok: false, error: access.error };
  const { profile, campaign, supabase } = access;

  // Confirmar que el paciente pertenece a la clínica (defensa en profundidad).
  const { data: patient } = await supabase
    .from("patients")
    .select("id, dob, phone")
    .eq("id", patientId)
    .eq("clinic_id", profile.clinicId)
    .maybeSingle();
  if (!patient) return { ok: false, error: "Paciente no encontrado." };
  if (
    campaign.birthday_month != null &&
    birthMonth(patient.dob) !== campaign.birthday_month
  ) {
    return { ok: false, error: "Este paciente no pertenece a la lista de cumpleaños." };
  }
  if (campaign.birthday_month != null && !normalizePhone(patient.phone)) {
    return { ok: false, error: "El paciente no tiene un teléfono válido para WhatsApp." };
  }
  if (campaign.birthday_month != null) {
    const { data: consent, error: consentError } = await supabase
      .from("birthday_whatsapp_consents")
      .select("allowed")
      .eq("clinic_id", profile.clinicId)
      .eq("patient_id", patientId)
      .maybeSingle();
    if (consentError) return { ok: false, error: "No se pudo verificar el permiso de contacto." };
    if (!consent?.allowed) {
      return { ok: false, error: "Registra primero la autorización del paciente para recibir promociones por WhatsApp." };
    }
  }

  // Upsert idempotente: si dos pestañas marcan el mismo paciente casi a la
  // vez, la segunda no falla ni duplica la fila.
  const { error } = await supabase
    .from("campaign_sends")
    .upsert(
      { campaign_id: campaignId, patient_id: patientId, sent_by: profile.userId },
      { onConflict: "campaign_id,patient_id", ignoreDuplicates: true },
    );
  if (error) return { ok: false, error: error.message };

  revalidateCampaignPages(campaignId, campaign.birthday_month != null);
  return { ok: true };
}

export async function unmarkSent(campaignId: string, patientId: string): Promise<SendState> {
  const access = await requireCampaignRecordAccess(campaignId);
  if ("error" in access) return { ok: false, error: access.error };
  const { campaign, supabase } = access;

  if (campaign.birthday_month != null) {
    const { data: redemption } = await supabase
      .from("campaign_redemptions")
      .select("id")
      .eq("campaign_id", campaignId)
      .eq("patient_id", patientId)
      .maybeSingle();
    if (redemption) {
      return { ok: false, error: "Registra primero que el descuento no fue canjeado." };
    }
  }

  const { error } = await supabase
    .from("campaign_sends")
    .delete()
    .eq("campaign_id", campaignId)
    .eq("patient_id", patientId);
  if (error) return { ok: false, error: error.message };

  revalidateCampaignPages(campaignId, campaign.birthday_month != null);
  return { ok: true };
}

export async function markRedeemed(campaignId: string, patientId: string): Promise<SendState> {
  const access = await requireCampaignRecordAccess(campaignId);
  if ("error" in access) return { ok: false, error: access.error };
  const { profile, campaign, supabase } = access;
  if (!campaign || campaign.birthday_month == null) {
    return { ok: false, error: "Lista de cumpleaños no encontrada." };
  }

  const { data: patient } = await supabase
    .from("patients")
    .select("id, dob")
    .eq("id", patientId)
    .eq("clinic_id", profile.clinicId)
    .maybeSingle();
  if (!patient || birthMonth(patient.dob) !== campaign.birthday_month) {
    return { ok: false, error: "El paciente no pertenece a esta lista de cumpleaños." };
  }

  const { data: send } = await supabase
    .from("campaign_sends")
    .select("id")
    .eq("campaign_id", campaignId)
    .eq("patient_id", patientId)
    .maybeSingle();
  if (!send) {
    return { ok: false, error: "Registra primero que el mensaje fue enviado." };
  }

  const { error } = await supabase.from("campaign_redemptions").upsert(
    { campaign_id: campaignId, patient_id: patientId, redeemed_by: profile.userId },
    { onConflict: "campaign_id,patient_id", ignoreDuplicates: true },
  );
  if (error) return { ok: false, error: error.message };

  revalidateCampaignPages(campaignId, true);
  return { ok: true };
}

export async function unmarkRedeemed(campaignId: string, patientId: string): Promise<SendState> {
  const access = await requireCampaignRecordAccess(campaignId);
  if ("error" in access) return { ok: false, error: access.error };
  const { campaign, supabase } = access;
  if (!campaign || campaign.birthday_month == null) {
    return { ok: false, error: "Lista de cumpleaños no encontrada." };
  }

  const { data: send } = await supabase
    .from("campaign_redemptions")
    .select("id")
    .eq("campaign_id", campaignId)
    .eq("patient_id", patientId)
    .maybeSingle();
  if (!send) return { ok: false, error: "No se encontró el envío del paciente." };

  const { error } = await supabase
    .from("campaign_redemptions")
    .delete()
    .eq("id", send.id);
  if (error) return { ok: false, error: error.message };

  revalidateCampaignPages(campaignId, true);
  return { ok: true };
}

export async function setBirthdayMarketingConsent(
  patientId: string,
  allowed: boolean,
): Promise<SendState> {
  const access = await requireBirthdayAccess();
  if ("error" in access) return { ok: false, error: access.error };
  if (!new Set(["admin", "recepcionista"]).has(access.profile.role)) {
    return { ok: false, error: "Solo el administrador o recepción puede registrar este permiso." };
  }

  const supabase = await createClient();
  const { data: patient } = await supabase
    .from("patients")
    .select("id")
    .eq("id", patientId)
    .eq("clinic_id", access.profile.clinicId)
    .maybeSingle();
  if (!patient) return { ok: false, error: "Paciente no encontrado." };

  if (allowed) {
    const now = new Date().toISOString();
    const { error } = await supabase.from("birthday_whatsapp_consents").upsert(
      {
        patient_id: patientId,
        clinic_id: access.profile.clinicId,
        allowed: true,
        consented_at: now,
        consented_by: access.profile.userId,
        revoked_at: null,
        revoked_by: null,
        updated_at: now,
        updated_by: access.profile.userId,
      },
      { onConflict: "patient_id" },
    );
    if (error) return { ok: false, error: "No se pudo guardar el permiso. Inténtalo de nuevo." };
  } else {
    const now = new Date().toISOString();
    const { error } = await supabase
      .from("birthday_whatsapp_consents")
      .update({
        allowed: false,
        revoked_at: now,
        revoked_by: access.profile.userId,
        updated_at: now,
        updated_by: access.profile.userId,
      })
      .eq("clinic_id", access.profile.clinicId)
      .eq("patient_id", patientId);
    if (error) return { ok: false, error: "No se pudo actualizar el permiso. Inténtalo de nuevo." };
  }

  revalidatePath("/cumpleanos");
  return { ok: true };
}
