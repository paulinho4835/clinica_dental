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

export function birthdayCampaignName(month: number, year: number): string {
  return `Cumpleaños ${BIRTHDAY_MONTH_NAMES[month - 1]} ${year}`;
}
