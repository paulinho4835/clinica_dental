import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import { can, isReceptionistLike } from "@/lib/rbac";
import { NewPatientForm } from "@/components/patients/NewPatientForm";
import { PatientSearch } from "@/components/patients/PatientSearch";
import {
  IncomingIntakesPanel,
  type IntakeItem,
} from "@/components/patients/IncomingIntakesPanel";
import { RealtimeIntakes } from "@/components/patients/RealtimeIntakes";
import { parseAnamnesis } from "@/lib/schemas/anamnesis";
import { parseIntake } from "@/lib/schemas/patient-intake";
import { requireFeature } from "@/lib/guard";
import { getInitials } from "@/lib/format";
import { applyPatientSearch, patientSearchTerms, patientPhoneDigits } from "@/lib/patientSearchTerms";
import { PageHeader } from "@/components/ui/PageHeader";
import { AlertTriangle, Cake } from "lucide-react";
import { usageLevel } from "@/lib/storageLimits";
import type { IntakeAnswerSnapshot } from "@/lib/intakeQuestions";
import { normalizeFeatures } from "@/lib/features";
import { currentBirthdayPeriod } from "@/lib/birthday-campaign";

const AVATAR_COLORS = [
  "bg-violet-100 text-violet-700",
  "bg-blue-100 text-blue-700",
  "bg-emerald-100 text-emerald-700",
  "bg-amber-100 text-amber-700",
  "bg-rose-100 text-rose-700",
  "bg-teal-100 text-teal-700",
];

function getAvatarColor(name: string) {
  const code = name.charCodeAt(0) + (name.charCodeAt(1) || 0);
  return AVATAR_COLORS[code % AVATAR_COLORS.length];
}

export default async function PatientsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requireFeature("pacientes");
  const supabase = await createClient();
  const profile = await getProfile();
  // Los doctores no ven el teléfono del paciente (dato de contacto reservado).
  const isDoctor =
    profile?.role === "odontologo_general" || profile?.role === "especialista";

  const q = (await searchParams).q?.trim() ?? "";
  // Búsqueda sin acentos y por palabras (misma regla en todos los buscadores).
  // Los doctores no buscan por teléfono: no ven ese dato.
  const searchByPhone = !isDoctor;
  const hasSearch =
    patientSearchTerms(q).length > 0 || (searchByPhone && patientPhoneDigits(q) !== null);

  // Conteo real de pacientes de la clínica (count: exact, head: true — cuenta
  // filas sin traerlas, mucho más barato que un select completo). Se necesita
  // sin búsqueda (para mostrar el total real en vez de "50+") y siempre para
  // admin (aviso de límite de plan) — se pide junto, sin duplicar la query
  // cuando ambos casos aplican a la vez.
  const isAdmin = profile?.role === "admin" && profile.clinicId;
  let totalPatients: number | null = null;
  let patientLimitAlert: { count: number; max: number; level: "warn" | "danger" } | null = null;
  if (!hasSearch || isAdmin) {
    const [{ count }, clinicRes] = await Promise.all([
      supabase.from("patients").select("id", { count: "exact", head: true }),
      isAdmin
        ? supabase.from("clinics").select("max_patients").eq("id", profile!.clinicId).single()
        : Promise.resolve({ data: null }),
    ]);
    totalPatients = count ?? null;
    if (isAdmin) {
      const maxPatients =
        (clinicRes.data as { max_patients: number | null } | null)?.max_patients ?? null;
      if (maxPatients !== null && totalPatients !== null) {
        const level = usageLevel(totalPatients, maxPatients);
        if (level !== "ok") patientLimitAlert = { count: totalPatients, max: maxPatients, level };
      }
    }
  }

  // Sin búsqueda, limitar a los primeros PATIENTS_PAGE_LIMIT (orden alfabético)
  // en vez de traer TODA la clínica en cada carga — clínicas grandes no tienen
  // tope de max_patients, así que esta lista crece sin límite con el tiempo.
  // El buscador (PatientSearch) sigue trayendo coincidencias exactas sin tope.
  const PATIENTS_PAGE_LIMIT = 50;
  let query = supabase
    .from("patients")
    .select("id, full_name, national_id, phone, medical_alerts, birth_month")
    .order("full_name");

  if (hasSearch) {
    query = applyPatientSearch(query, q, { phone: searchByPhone });
  } else {
    query = query.limit(PATIENTS_PAGE_LIMIT);
  }

  const [{ data: patients }, { data: clinicFeaturesRow }] = await Promise.all([
    query,
    profile?.clinicId
      ? supabase.from("clinics").select("features").eq("id", profile.clinicId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const birthdayIndicatorsEnabled = normalizeFeatures(clinicFeaturesRow?.features).cumpleanos;
  const currentMonth = currentBirthdayPeriod().month;
  const truncated = !hasSearch && totalPatients !== null && totalPatients > PATIENTS_PAGE_LIMIT;

  // Registros entrantes (auto-registro de pacientes nuevos vía WhatsApp).
  // Solo admin, recepción y colega: el panel muestra teléfonos y envía el
  // enlace de registro (odontólogos/especialistas no manejan contacto).
  const canRegister = can(profile?.role, "patients:write");
  const canIntake =
    profile?.role === "admin" ||
    profile?.role === "colega" ||
    isReceptionistLike(profile?.role);
  const intakesReady: IntakeItem[] = [];
  const intakesAwaiting: IntakeItem[] = [];
  let clinicName = "la clínica";
  if (canIntake) {
    const nowISO = new Date().toISOString();
    const [{ data: rawIntakes }, { data: clinicRow }] = await Promise.all([
      supabase
        .from("anamnesis_invitations")
        .select(
          "id, contact_name, contact_phone, completed_at, expires_at, submitted_personal, submitted_data, submitted_allergies, submitted_alerts, submitted_custom, source",
        )
        .eq("kind", "new")
        .is("reviewed_at", null)
        // Enlaces vencidos y nunca completados no se muestran en ningún lado
        // (se descartaban en JS después de traerlos) — se excluyen acá para
        // no arrastrar invitaciones abandonadas de meses atrás en cada carga.
        .or(`completed_at.not.is.null,expires_at.gt.${nowISO}`)
        .order("created_at", { ascending: false }),
      profile?.clinicId
        ? supabase.from("clinics").select("name").eq("id", profile.clinicId).single()
        : Promise.resolve({ data: null }),
    ]);
    clinicName = (clinicRow as { name?: string } | null)?.name ?? "la clínica";
    const now = Date.now();
    for (const r of rawIntakes ?? []) {
      const item: IntakeItem = {
        id: r.id as string,
        contactName: (r.contact_name as string | null) ?? null,
        contactPhone: (r.contact_phone as string | null) ?? null,
        completedAt: (r.completed_at as string | null) ?? null,
        source: (r.source as string | null) ?? "manual",
        personal: r.submitted_personal ? parseIntake(r.submitted_personal) : null,
        proposed: r.completed_at
          ? {
              data: parseAnamnesis(r.submitted_data),
              allergies: (r.submitted_allergies as string[] | null) ?? [],
              alerts: (r.submitted_alerts as string[] | null) ?? [],
            }
          : null,
        customAnswers: (r.submitted_custom as IntakeAnswerSnapshot[] | null) ?? [],
      };
      if (item.completedAt) intakesReady.push(item);
      else if (new Date(r.expires_at as string).getTime() > now)
        intakesAwaiting.push(item);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pacientes"
        subtitle={
          q
            ? patients && patients.length > 0
              ? `${patients.length} paciente${patients.length !== 1 ? "s" : ""} encontrado${patients.length !== 1 ? "s" : ""}`
              : undefined
            : totalPatients !== null && totalPatients > 0
              ? `${totalPatients} paciente${totalPatients !== 1 ? "s" : ""} registrado${totalPatients !== 1 ? "s" : ""}`
              : undefined
        }
      />
      {patientLimitAlert && (
        <div
          className={`flex items-center gap-2 rounded-xl p-4 text-sm font-medium ring-1 ${
            patientLimitAlert.level === "danger"
              ? "bg-red-50 text-red-700 ring-red-200 dark:bg-red-500/10 dark:text-red-300"
              : "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300"
          }`}
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            Estás usando{" "}
            <strong>
              {patientLimitAlert.count} de {patientLimitAlert.max}
            </strong>{" "}
            pacientes de tu plan. Contáctanos para subir de plan.
          </span>
        </div>
      )}
      {canRegister && <NewPatientForm />}

      {canIntake && (
        <>
          <RealtimeIntakes />
          <IncomingIntakesPanel
            clinicName={clinicName}
            ready={intakesReady}
            awaiting={intakesAwaiting}
          />
        </>
      )}

      <PatientSearch initial={q} byPhone={searchByPhone} />
      {truncated && (
        <p className="text-xs text-slate-400">
          Mostrando los primeros {PATIENTS_PAGE_LIMIT} pacientes (orden alfabético). Usa el buscador para encontrar a alguien más.
        </p>
      )}

      <div className="divide-y divide-slate-100 rounded-lg bg-white shadow-sm ring-1 ring-slate-200">
        {patients?.map((p) => (
          <Link
            key={p.id}
            href={`/pacientes/${p.id}`}
            className="flex items-center justify-between px-4 py-3 hover:bg-slate-50"
          >
            <div className="flex items-center gap-3">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${getAvatarColor(p.full_name)}`}
              >
                {getInitials(p.full_name)}
              </span>
              <div>
                <div className="flex items-center gap-1.5 font-medium">
                  {p.full_name}
                  {birthdayIndicatorsEnabled && Number(p.birth_month) === currentMonth && (
                    <Cake
                      className="h-4 w-4 shrink-0 text-amber-600"
                      aria-label="Cumpleaños este mes"
                    />
                  )}
                </div>
                <div className="text-xs text-slate-500">
                  {p.national_id ? `CI: ${p.national_id}` : "Sin CI"}
                  {!isDoctor && (
                    <>
                      {" · "}
                      {p.phone ?? "Sin teléfono"}
                    </>
                  )}
                </div>
              </div>
            </div>
            {p.medical_alerts?.length > 0 && (
              <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">
                ⚠ {p.medical_alerts.join(", ")}
              </span>
            )}
          </Link>
        ))}
        {!patients?.length && (
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <span className="text-4xl">🦷</span>
            <p className="font-medium text-slate-600">
              {q ? `Sin resultados para "${q}"` : "Aún no hay pacientes registrados"}
            </p>
            {!q && (
              <p className="text-sm text-slate-400">
                Crea el primer paciente con el botón de arriba.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
