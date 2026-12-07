import { notFound } from "next/navigation";
import { PhoneOff } from "lucide-react";
import { CampaignSendRow } from "@/components/campaigns/CampaignSendRow";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireNavAccess } from "@/lib/guard";
import { getCampaign, listPatientsForCampaign } from "../actions";

export default async function CampaignDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireNavAccess("campanas");
  const { id } = await params;
  const campaign = await getCampaign(id);
  if (!campaign || campaign.birthdayMonth != null) notFound();

  const result = await listPatientsForCampaign(id);
  const withPhone = result.patients.filter((patient) => patient.phone?.trim());
  const withoutPhone = result.patients.filter((patient) => !patient.phone?.trim());
  const sentCount = withPhone.filter((patient) => patient.sentAt).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={campaign.name}
        subtitle={result.error
          ? "No se pudo cargar el estado de los pacientes."
          : `${sentCount} de ${withPhone.length} pacientes con teléfono ya recibieron este mensaje.`}
      />

      {result.error ? (
        <section role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {result.error}
        </section>
      ) : (
        <>
          <div className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600 ring-1 ring-slate-200">
            {campaign.message}
          </div>

          {withPhone.length === 0 ? (
            <EmptyState
              icon={<PhoneOff className="h-6 w-6" />}
              title="No hay pacientes con teléfono registrado"
              description="Agrega el teléfono en la ficha del paciente para poder enviarle campañas."
            />
          ) : (
            <div className="overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-slate-200">
              {withPhone.map((patient) => (
                <CampaignSendRow
                  key={patient.id}
                  campaignId={id}
                  patientId={patient.id}
                  fullName={patient.fullName}
                  phone={patient.phone}
                  message={campaign.message}
                  initialSentAt={patient.sentAt}
                />
              ))}
            </div>
          )}

          {withoutPhone.length > 0 && (
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-xs text-slate-400">
                <PhoneOff className="h-3.5 w-3.5" />
                {withoutPhone.length} paciente{withoutPhone.length !== 1 ? "s" : ""} sin teléfono registrado (no se les puede enviar):
              </p>
              <div className="overflow-hidden rounded-lg bg-slate-50 ring-1 ring-slate-200">
                {withoutPhone.map((patient) => (
                  <div
                    key={patient.id}
                    className="border-t border-slate-200 px-4 py-2 text-sm text-slate-500 first:border-t-0"
                  >
                    {patient.fullName}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
