import { notFound } from "next/navigation";
import { Cake } from "lucide-react";
import { BirthdayCampaignRecipients } from "@/components/campaigns/BirthdayCampaignRecipients";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { getProfile } from "@/lib/auth";
import { BIRTHDAY_MONTH_NAMES } from "@/lib/birthday-campaign";
import { normalizePhone } from "@/lib/phone-utils";
import { requireNavAccess } from "@/lib/guard";
import { getCampaign, listPatientsForCampaign } from "../../campanas/actions";

export default async function BirthdayDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const birthdayList = await getCampaign(id);
  if (
    !birthdayList ||
    birthdayList.birthdayMonth == null ||
    birthdayList.birthdayYear == null
  ) {
    notFound();
  }
  await requireNavAccess("cumpleanos");

  const [profile, patientResult] = await Promise.all([
    getProfile(),
    listPatientsForCampaign(id),
  ]);
  const patients = patientResult.patients;
  const contactable = patients.filter((patient) => normalizePhone(patient.phone));
  const authorized = contactable.filter((patient) => patient.marketingConsent);
  const sentCount = contactable.filter((patient) => patient.sentAt).length;
  const monthName = BIRTHDAY_MONTH_NAMES[birthdayList.birthdayMonth - 1];

  return (
    <div className="space-y-6">
      <PageHeader
        title={birthdayList.name}
        subtitle={patientResult.error
          ? "No se pudo cargar el estado de los pacientes."
          : `${monthName} ${birthdayList.birthdayYear} · ${sentCount} mensajes registrados · ${authorized.length} contactos autorizados.`}
        action={(
          <ButtonLink
            href={`/cumpleanos?month=${birthdayList.birthdayMonth}&year=${birthdayList.birthdayYear}`}
            variant="secondary"
            size="sm"
          >
            Cambiar mes
          </ButtonLink>
        )}
      />

      {patientResult.error ? (
        <section role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {patientResult.error}
        </section>
      ) : patients.length === 0 ? (
        <section className="flex items-center gap-3 rounded-lg bg-white p-5 text-sm text-slate-600 shadow-sm ring-1 ring-slate-200">
          <Cake className="h-5 w-5 text-pink-700" aria-hidden="true" />
          Ya no hay pacientes con cumpleaños registrado en este mes.
        </section>
      ) : (
        <BirthdayCampaignRecipients
          campaignId={id}
          message={birthdayList.message}
          patients={patients}
          canManageConsent={profile?.role === "admin" || profile?.role === "recepcionista"}
        />
      )}
    </div>
  );
}
