import { PageHeader } from "@/components/ui/PageHeader";
import { ButtonLink } from "@/components/ui/Button";
import { BirthdayCampaignSetup } from "@/components/campaigns/BirthdayCampaignSetup";
import { requireNavAccess } from "@/lib/guard";
import { getProfile } from "@/lib/auth";
import { getClinicCurrency, getClinicFeatures } from "@/lib/superadmin";
import { boliviaTodayISO } from "@/lib/format";
import {
  getBirthdayCampaign,
  getBirthdayMessageTemplate,
  getBirthdayOverview,
} from "../campanas/actions";

function currentBoliviaPeriod() {
  const [year, month] = boliviaTodayISO().split("-").map(Number);
  return { month, year };
}

function parsePeriod(value: string | undefined, fallback: number, min: number, max: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export default async function BirthdayPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; year?: string }>;
}) {
  await requireNavAccess("cumpleanos");
  const params = await searchParams;
  const current = currentBoliviaPeriod();
  const month = parsePeriod(params.month, current.month, 1, 12);
  const year = parsePeriod(params.year, current.year, 2000, 2100);

  const [profile, features, overview, birthdayList, template, currency] = await Promise.all([
    getProfile(),
    getClinicFeatures(),
    getBirthdayOverview(month),
    getBirthdayCampaign(month, year),
    getBirthdayMessageTemplate(),
    getClinicCurrency(),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cumpleaños"
        subtitle="Prepara mensajes de felicitación y contacto manual por WhatsApp."
        action={features.campanas ? (
          <ButtonLink href="/campanas" variant="secondary" size="sm">
            Campañas generales
          </ButtonLink>
        ) : undefined}
      />
      <BirthdayCampaignSetup
        month={month}
        year={year}
        overview={overview}
        campaign={birthdayList}
        initialMessage={template.message}
        initialDiscountMode={template.discountMode}
        initialDiscountValue={template.discountValue}
        currency={currency}
        templateError={template.error}
        canCreate={profile?.role === "admin"}
      />
    </div>
  );
}
