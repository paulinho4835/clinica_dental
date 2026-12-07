"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Cake, MessageCircle, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { FieldLabel, fieldInputClass } from "@/components/ui/Field";
import { toast } from "@/lib/toast";
import {
  BIRTHDAY_MONTH_NAMES,
  BIRTHDAY_MESSAGE_FOOTER,
  DEFAULT_BIRTHDAY_MESSAGE,
  resolveBirthdayDiscountMessage,
  type BirthdayDiscountMode,
} from "@/lib/birthday-campaign";
import {
  createBirthdayCampaign,
  saveBirthdayMessageTemplate,
  type BirthdayCampaign,
  type BirthdayOverview,
} from "@/app/(dashboard)/campanas/actions";

export function BirthdayCampaignSetup({
  month,
  year,
  overview,
  campaign,
  initialMessage,
  initialDiscountMode,
  initialDiscountValue,
  currency,
  templateError,
  canCreate,
}: {
  month: number;
  year: number;
  overview: BirthdayOverview;
  campaign: BirthdayCampaign | null;
  initialMessage: string;
  initialDiscountMode: BirthdayDiscountMode;
  initialDiscountValue: number;
  currency: string;
  templateError?: string;
  canCreate: boolean;
}) {
  const router = useRouter();
  const [message, setMessage] = useState(initialMessage || DEFAULT_BIRTHDAY_MESSAGE);
  const [discountMode, setDiscountMode] = useState<BirthdayDiscountMode>(initialDiscountMode);
  const [discountValue, setDiscountValue] = useState(String(initialDiscountValue));
  const [saving, setSaving] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMessage(initialMessage || DEFAULT_BIRTHDAY_MESSAGE);
  }, [initialMessage]);

  useEffect(() => {
    setDiscountMode(initialDiscountMode);
    setDiscountValue(String(initialDiscountValue));
  }, [initialDiscountMode, initialDiscountValue]);

  async function handleSaveTemplate() {
    setSavingTemplate(true);
    setError(null);
    const result = await saveBirthdayMessageTemplate(message, discountMode, Number(discountValue));
    setSavingTemplate(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    toast("Mensaje global guardado. Se usará en las próximas listas.");
    router.refresh();
  }

  async function handleCreate() {
    setSaving(true);
    setError(null);
    const result = await createBirthdayCampaign(month, year, message);
    setSaving(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    toast(result.alreadyExists ? "La lista de cumpleaños ya estaba preparada." : "Lista de cumpleaños preparada.");
    router.push(`/cumpleanos/${result.id}`);
  }

  const monthTitle = BIRTHDAY_MONTH_NAMES[month - 1];

  return (
    <div className="space-y-5">
      <section className="rounded-lg bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-pink-50 text-pink-700">
            <Cake className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-slate-800">Elige el mes de cumpleaños</h2>
            <p className="mt-1 text-sm text-slate-500">
              Dentia buscará automáticamente pacientes con fecha de nacimiento en el mes elegido.
            </p>
          </div>
        </div>

        <form action="/cumpleanos" method="get" className="mt-5 grid gap-3 sm:grid-cols-[1fr_9rem_auto] sm:items-end">
          <label className="block text-sm">
            <FieldLabel>Mes</FieldLabel>
            <select className={fieldInputClass} name="month" defaultValue={month}>
              {BIRTHDAY_MONTH_NAMES.map((name, index) => (
                <option key={name} value={index + 1}>
                  {name.charAt(0).toUpperCase() + name.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <FieldLabel>Año</FieldLabel>
            <input
              className={fieldInputClass}
              type="number"
              name="year"
              min={2000}
              max={2100}
              required
              defaultValue={year}
            />
          </label>
          <Button variant="secondary" type="submit" className="w-full sm:w-auto">
            Ver mes
          </Button>
        </form>

        {overview.error ? (
          <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {overview.error}
          </p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="flex items-center gap-3 rounded-md bg-slate-50 px-3 py-3">
              <UsersRound className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              <p className="text-sm text-slate-600">
                <strong className="text-slate-800">{overview.birthdayCount}</strong>{" "}
                {overview.birthdayCount === 1 ? "cumpleañero" : "cumpleañeros"} en {monthTitle}
              </p>
            </div>
            <div className="flex items-center gap-3 rounded-md bg-slate-50 px-3 py-3">
              <MessageCircle className="h-4 w-4 shrink-0 text-green-600" aria-hidden="true" />
              <p className="text-sm text-slate-600">
                <strong className="text-slate-800">{overview.withWhatsApp}</strong>{" "}
                {overview.withWhatsApp === 1 ? "contacto" : "contactos"} con teléfono válido para WhatsApp
              </p>
            </div>
          </div>
        )}
      </section>

      {campaign ? (
        <section className="flex flex-col gap-4 rounded-lg border border-clinic/20 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div>
            <p className="font-semibold text-slate-800">La lista de {monthTitle} {year} ya está preparada</p>
            <p className="mt-1 text-sm text-slate-500">
              {campaign.sentCount} mensaje{campaign.sentCount === 1 ? "" : "s"} enviado{campaign.sentCount === 1 ? "" : "s"} · {campaign.redeemedCount} descuento{campaign.redeemedCount === 1 ? "" : "s"} canjeado{campaign.redeemedCount === 1 ? "" : "s"}.
            </p>
          </div>
          <Link
            href={`/cumpleanos/${campaign.id}`}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md bg-clinic px-4 py-2 text-sm font-medium text-white hover:bg-clinic-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clinic focus-visible:ring-offset-1"
          >
            Continuar lista <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </section>
      ) : null}

      <section className="rounded-lg bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:p-5">
          <h2 className="font-semibold text-slate-800">Mensaje global de cumpleaños</h2>
          <p className="mt-1 text-sm text-slate-500">
            Guarda un texto reutilizable para la clínica. Cada lista mensual conserva una copia propia del mensaje. Usa {"{nombre}"} para el saludo y {"{descuento}"} para mostrar el beneficio configurado.
          </p>

          <div className="mt-4 grid gap-3 rounded-md border border-amber-200 bg-amber-50/60 p-3 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-end">
            <label className="block text-sm">
              <FieldLabel>Tipo de descuento</FieldLabel>
              <select
                className={fieldInputClass}
                value={discountMode}
                onChange={(event) => setDiscountMode(event.target.value as BirthdayDiscountMode)}
                disabled={!canCreate}
              >
                <option value="percent">Porcentaje</option>
                <option value="amount">Monto fijo ({currency})</option>
              </select>
            </label>
            <label className="block text-sm">
              <FieldLabel>{discountMode === "percent" ? "Porcentaje" : `Monto en ${currency}`}</FieldLabel>
              <input
                className={fieldInputClass}
                type="number"
                min="0"
                max={discountMode === "percent" ? "100" : undefined}
                step="0.01"
                value={discountValue}
                onChange={(event) => setDiscountValue(event.target.value)}
                disabled={!canCreate}
                required
              />
            </label>
            <p className="text-xs text-amber-900 sm:col-span-2">
              {Number(discountValue) > 0
                ? discountMode === "percent"
                  ? `Recepción aplicará ${discountValue}% a una limpieza dental desde el formulario de pago.`
                  : `Recepción aplicará ${currency} ${Number(discountValue || 0).toFixed(2)} de descuento a una limpieza dental desde el formulario de pago.`
                : "Con valor 0 la promoción queda desactivada. Recepción solo verá la casilla cuando el descuento sea mayor que cero."}
            </p>
          </div>

          <label className="mt-4 block text-sm">
            <FieldLabel>Mensaje que se abrirá en WhatsApp</FieldLabel>
            <textarea
              className={fieldInputClass}
              rows={5}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              maxLength={2000}
              readOnly={!canCreate}
            />
            <p className="mt-2 text-xs text-slate-500">
              {"{descuento}"} se reemplaza al preparar la lista con el beneficio correspondiente a esta configuración.
              El mensaje también incluye la firma de Dentia y la opción para dejar de recibir promociones: {BIRTHDAY_MESSAGE_FOOTER}
            </p>
            <p className="mt-2 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Vista previa: {resolveBirthdayDiscountMessage(
                message.replaceAll("{nombre}", "María"),
                discountMode,
                Number(discountValue) || 0,
                currency,
              )}
            </p>
          </label>

          {templateError && (
            <p role="alert" className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {templateError}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
              {error}
            </p>
          )}

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-500">
              Puedes elegir a quién escribirle. Dentia abre los chats por separado y añade al mensaje la forma de dejar de recibir promociones.
            </p>
            {canCreate && (
              <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
                <Button
                  variant="secondary"
                  onClick={handleSaveTemplate}
                  disabled={savingTemplate || saving || !message.trim() || !discountValue || Boolean(templateError)}
                  loading={savingTemplate}
                  className="w-full sm:w-auto"
                >
                  {savingTemplate ? "Guardando..." : "Guardar mensaje"}
                </Button>
                {!campaign && (
                  <Button
                    onClick={handleCreate}
                    disabled={saving || savingTemplate || !message.trim() || overview.birthdayCount === 0 || Boolean(overview.error || templateError)}
                    loading={saving}
                    className="w-full sm:w-auto"
                  >
                    {saving ? "Preparando..." : "Preparar lista"}
                  </Button>
                )}
              </div>
            )}
          </div>
          {!overview.error && overview.birthdayCount === 0 && (
            <p className="mt-3 text-sm text-slate-500">
              No hay pacientes con fecha de nacimiento registrada en este mes.
            </p>
          )}
          {!canCreate && !campaign && (
            <p className="mt-3 text-sm text-slate-500">
              Solo el administrador puede guardar el mensaje y preparar una lista nueva.
            </p>
          )}
      </section>
    </div>
  );
}
