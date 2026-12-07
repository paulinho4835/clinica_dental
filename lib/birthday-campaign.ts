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
  "¡Feliz cumpleaños, {nombre}! 🎉 En tu mes de cumpleaños tienes un 10% de descuento en tu próxima limpieza dental. Solo muestra este mensaje cuando vengas a Dentia Clínica Dental. ¡Te esperamos!";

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
