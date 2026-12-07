export const BIRTHDAY_MONTH_NAMES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;

export const DEFAULT_BIRTHDAY_MESSAGE =
  "¡Feliz cumpleaños, {nombre}! 🎉 {descuento}. Solo muestra este mensaje cuando vengas a Dentia Clínica Dental. ¡Te esperamos!";

export type BirthdayDiscountMode = "percent" | "amount";
export type BirthdayPromoOffer = { mode: BirthdayDiscountMode; value: number };

export function birthdayDiscountLabel(
  mode: BirthdayDiscountMode,
  value: number,
  currency: string,
): string {
  if (!Number.isFinite(value) || value <= 0) return "un beneficio especial";
  if (mode === "percent") return `${value}% de descuento`;
  const amount = new Intl.NumberFormat("es-BO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
  return `${currency} ${amount} de descuento`;
}

export function resolveBirthdayDiscountMessage(
  message: string,
  mode: BirthdayDiscountMode,
  value: number,
  currency: string,
): string {
  const phrase = value > 0
    ? `En tu mes de cumpleaños tienes ${birthdayDiscountLabel(mode, value, currency)} en tu próxima limpieza dental`
    : "En Dentia Clínica Dental queremos celebrar contigo";
  // Convierte también la plantilla anterior ya guardada, que incluía esta
  // frase fija antes de que existiera el marcador {descuento}.
  return message
    .replaceAll(
      "En tu mes de cumpleaños tienes {descuento} en tu próxima limpieza dental",
      phrase,
    )
    .replaceAll("{descuento}", birthdayDiscountLabel(mode, value, currency));
}

export const BIRTHDAY_MESSAGE_FOOTER =
  "Dentia Clínica Dental · Si no deseas recibir futuras promociones por WhatsApp, responde BAJA.";

export function currentBirthdayPeriod(now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "America/La_Paz",
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  return {
    month: Number(parts.find((part) => part.type === "month")?.value),
    year: Number(parts.find((part) => part.type === "year")?.value),
  };
}

export function withBirthdayMessageFooter(message: string): string {
  const trimmed = message.trim();
  if (trimmed.toLocaleLowerCase().includes(BIRTHDAY_MESSAGE_FOOTER.toLocaleLowerCase())) return trimmed;
  return `${trimmed}\n\n${BIRTHDAY_MESSAGE_FOOTER}`;
}

export function birthdayCampaignName(month: number, year: number): string {
  return `Cumpleaños ${BIRTHDAY_MONTH_NAMES[month - 1]} ${year}`;
}
