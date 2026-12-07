"use client";

import { useMemo, useState } from "react";
import { Check, ExternalLink, PhoneOff, Undo2, UsersRound } from "lucide-react";
import { buildCampaignWaLink } from "@/lib/campaign-message";
import { BIRTHDAY_MONTH_NAMES } from "@/lib/birthday-campaign";
import { normalizePhone } from "@/lib/phone-utils";
import {
  markRedeemed,
  markSent,
  setBirthdayMarketingConsent,
  unmarkRedeemed,
  unmarkSent,
  type CampaignPatientRow,
} from "@/app/(dashboard)/campanas/actions";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { confirm } from "@/lib/confirm";
import { toast } from "@/lib/toast";

function birthdayLabel(dob: string | null): string {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return "";
  const month = Number(dob.slice(5, 7));
  const day = Number(dob.slice(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  return `${day} de ${BIRTHDAY_MONTH_NAMES[month - 1]}`;
}

export function BirthdayCampaignRecipients({
  campaignId,
  message,
  patients,
  canManageConsent,
}: {
  campaignId: string;
  message: string;
  patients: CampaignPatientRow[];
  canManageConsent: boolean;
}) {
  const [sentAtById, setSentAtById] = useState<Map<string, string | null>>(
    () => new Map(patients.map((patient) => [patient.id, patient.sentAt] as const)),
  );
  const [redeemedAtById, setRedeemedAtById] = useState<Map<string, string | null>>(
    () => new Map(patients.map((patient) => [patient.id, patient.redeemedAt] as const)),
  );
  const [consentById, setConsentById] = useState<Map<string, boolean>>(
    () => new Map(patients.map((patient) => [patient.id, patient.marketingConsent] as const)),
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [openedIds, setOpenedIds] = useState<Set<string>>(() => new Set());
  const [pendingId, setPendingId] = useState<string | null>(null);

  const withWhatsApp = useMemo(
    () => patients.filter((patient) => normalizePhone(patient.phone)),
    [patients],
  );
  const withoutWhatsApp = useMemo(
    () => patients.filter((patient) => !normalizePhone(patient.phone)),
    [patients],
  );
  const eligiblePatients = withWhatsApp.filter((patient) => consentById.get(patient.id));
  const pendingPatients = eligiblePatients.filter((patient) => !sentAtById.get(patient.id));
  const selectedCount = pendingPatients.filter((patient) => selectedIds.has(patient.id)).length;
  const allSelected = pendingPatients.length > 0 && selectedCount === pendingPatients.length;
  const sentCount = withWhatsApp.filter((patient) => sentAtById.get(patient.id)).length;
  const redeemedCount = withWhatsApp.filter((patient) => redeemedAtById.get(patient.id)).length;

  function toggleOne(patientId: string) {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(patientId)) next.delete(patientId);
      else next.add(patientId);
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (allSelected) pendingPatients.forEach((patient) => next.delete(patient.id));
      else pendingPatients.forEach((patient) => next.add(patient.id));
      return next;
    });
  }

  async function handleMarkSent(patientId: string) {
    setPendingId(patientId);
    const result = await markSent(campaignId, patientId);
    setPendingId(null);
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    setSentAtById((previous) => new Map(previous).set(patientId, new Date().toISOString()));
    setSelectedIds((previous) => {
      const next = new Set(previous);
      next.delete(patientId);
      return next;
    });
    toast("Envío registrado.");
  }

  async function handleUndo(patientId: string) {
    setPendingId(patientId);
    const result = await unmarkSent(campaignId, patientId);
    setPendingId(null);
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    setSentAtById((previous) => {
      const next = new Map(previous);
      next.set(patientId, null);
      return next;
    });
    setOpenedIds((previous) => {
      const next = new Set(previous);
      next.delete(patientId);
      return next;
    });
    toast("Se quitó la marca de enviado.", "info");
  }

  async function handleMarkRedeemed(patientId: string) {
    setPendingId(patientId);
    const result = await markRedeemed(campaignId, patientId);
    setPendingId(null);
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    setRedeemedAtById((previous) => new Map(previous).set(patientId, new Date().toISOString()));
    toast("Canje registrado.");
  }

  async function handleUndoRedeemed(patientId: string) {
    setPendingId(patientId);
    const result = await unmarkRedeemed(campaignId, patientId);
    setPendingId(null);
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    setRedeemedAtById((previous) => new Map(previous).set(patientId, null));
    toast("Se quitó la marca de canje.", "info");
  }

  async function handleConsent(patient: CampaignPatientRow) {
    const allowed = !consentById.get(patient.id);
    const ok = await confirm({
      title: allowed ? "Registrar autorización" : "Retirar autorización",
      message: allowed
        ? `Confirma únicamente si ${patient.fullName} autorizó expresamente recibir promociones por WhatsApp. Este permiso habilitará el contacto de cumpleaños.`
        : `¿Retirar el permiso de promociones por WhatsApp de ${patient.fullName}? Se bloquearán nuevos contactos desde Cumpleaños.`,
      confirmText: allowed ? "Sí, tiene autorización" : "Sí, retirar permiso",
      tone: allowed ? "default" : "danger",
    });
    if (!ok) return;

    setPendingId(patient.id);
    const result = await setBirthdayMarketingConsent(patient.id, allowed);
    setPendingId(null);
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    setConsentById((previous) => new Map(previous).set(patient.id, allowed));
    setSelectedIds((previous) => {
      const next = new Set(previous);
      next.delete(patient.id);
      return next;
    });
    toast(allowed ? "Autorización registrada." : "Autorización retirada.", allowed ? "success" : "info");
  }

  if (patients.length === 0) {
    return (
      <div className="rounded-lg bg-white shadow-sm ring-1 ring-slate-200">
        <EmptyState
          icon={<UsersRound className="h-6 w-6" />}
          title="No hay cumpleaños registrados para este mes"
          description="Revisa que la fecha de nacimiento esté registrada en la ficha de cada paciente."
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <section className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600 ring-1 ring-slate-200">
        <p className="font-medium text-slate-700">Mensaje de cumpleaños</p>
        <p className="mt-1 whitespace-pre-wrap">{message}</p>
        <p className="mt-3 text-xs text-slate-500">
          Solo contacta a pacientes con autorización registrada. WhatsApp abre cada chat con el mensaje listo; envíalo allí y luego registra el envío en esta lista.
        </p>
      </section>

      <section className="overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-slate-200">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold text-slate-800">Cumpleañeros</h2>
            <p className="text-xs text-slate-500">
              {sentCount} de {withWhatsApp.length} mensajes enviados · {eligiblePatients.length} con autorización · {redeemedCount} descuento{redeemedCount === 1 ? "" : "s"} canjeado{redeemedCount === 1 ? "" : "s"} · {selectedCount} seleccionado{selectedCount === 1 ? "" : "s"}
            </p>
          </div>
          <label className="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleAll}
              disabled={pendingPatients.length === 0}
              className="h-4 w-4 rounded border-slate-300 text-clinic focus:ring-clinic"
              aria-label="Seleccionar todos los cumpleaños pendientes"
            />
            Seleccionar autorizados pendientes
          </label>
        </div>

        <ul className="divide-y divide-slate-100">
          {patients.map((patient) => {
            const sentAt = sentAtById.get(patient.id);
            const redeemedAt = redeemedAtById.get(patient.id);
            const hasConsent = consentById.get(patient.id) === true;
            const waLink = hasConsent ? buildCampaignWaLink(patient.phone, message, patient.fullName) : null;
            const selected = selectedIds.has(patient.id) && !sentAt && hasConsent;
            const pending = pendingId === patient.id;

            return (
              <li key={patient.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => toggleOne(patient.id)}
                    disabled={!waLink || Boolean(sentAt) || pending}
                    className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-clinic focus:ring-clinic disabled:opacity-40"
                    aria-label={`Seleccionar a ${patient.fullName}`}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-800">{patient.fullName}</p>
                    <p className="text-xs text-slate-500">
                      {birthdayLabel(patient.dob)}
                      {patient.phone ? ` · ${patient.phone}` : " · Sin teléfono registrado"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-7 sm:pl-0">
                  {canManageConsent && (
                    <Button
                      variant={hasConsent ? "ghost" : "secondary"}
                      size="sm"
                      onClick={() => handleConsent(patient)}
                      disabled={pending}
                      aria-label={`${hasConsent ? "Retirar" : "Registrar"} autorización de WhatsApp para ${patient.fullName}`}
                    >
                      {hasConsent ? "Retirar permiso" : "Registrar permiso"}
                    </Button>
                  )}
                  {sentAt ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700">
                        <Check className="h-3.5 w-3.5" aria-hidden="true" /> Enviado
                      </span>
                      {redeemedAt ? (
                        <>
                          <span className="rounded-md bg-violet-50 px-2.5 py-1.5 text-xs font-medium text-violet-700">
                            Canjeado
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleUndoRedeemed(patient.id)}
                            disabled={pending}
                            aria-label={`Deshacer canje para ${patient.fullName}`}
                          >
                            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Deshacer canje
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleMarkRedeemed(patient.id)}
                          disabled={pending}
                        >
                          Marcar canjeado
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleUndo(patient.id)}
                        disabled={pending || Boolean(redeemedAt)}
                        title={redeemedAt ? "Deshaz el canje antes de quitar el envío." : ""}
                        aria-label={`Deshacer marca de enviado para ${patient.fullName}`}
                      >
                        <Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Deshacer
                      </Button>
                    </>
                  ) : waLink ? (
                    <>
                      {selected && (
                        <a
                          href={waLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setOpenedIds((previous) => new Set(previous).add(patient.id))}
                          className="inline-flex items-center gap-1.5 rounded-md bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600 focus-visible:ring-offset-1"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          Abrir WhatsApp
                        </a>
                      )}
                      {openedIds.has(patient.id) && (
                        <Button
                          size="sm"
                          onClick={() => handleMarkSent(patient.id)}
                          disabled={pending}
                        >
                          {pending ? "Guardando..." : "Marcar enviado"}
                        </Button>
                      )}
                      {!selected && !openedIds.has(patient.id) && (
                        <span className="text-xs text-slate-400">Selecciona para contactar</span>
                      )}
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                      {hasConsent ? (
                        <><PhoneOff className="h-3.5 w-3.5" aria-hidden="true" /> Teléfono no válido para WhatsApp</>
                      ) : (
                        "Pendiente de autorización para recibir promociones"
                      )}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {withoutWhatsApp.length > 0 && (
        <p className="flex items-center gap-2 text-xs text-slate-500">
          <PhoneOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {withoutWhatsApp.length} paciente{withoutWhatsApp.length === 1 ? "" : "s"} no tiene{withoutWhatsApp.length === 1 ? "" : "n"} un teléfono válido para WhatsApp.
        </p>
      )}
    </div>
  );
}
