export const storeDateFormats = ["written", "numeric", "iso"] as const;
export const storeTimeZones = ["Asia/Kolkata", "UTC", "Asia/Dubai", "Europe/London", "America/New_York"] as const;
export const storeLengthUnits = ["mm", "cm"] as const;
export type StoreDateFormat = typeof storeDateFormats[number];
export type StoreTimeZone = typeof storeTimeZones[number];
export type StoreLengthUnit = typeof storeLengthUnits[number];
export type StoreLocalePresentation = {
  locale: string;
  timeZone?: StoreTimeZone;
  dateFormat?: StoreDateFormat;
};

export function formatStoreDate(value: string | Date, settings: StoreLocalePresentation, calendarOnly = false) {
  const date = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(value + "T12:00:00Z") : new Date(value);
  if (!Number.isFinite(date.valueOf())) return "—";
  const timeZone = calendarOnly ? "UTC" : settings.timeZone || "Asia/Kolkata";
  if (settings.dateFormat === "iso") {
    const parts = new Intl.DateTimeFormat("en", { day: "2-digit", month: "2-digit", year: "numeric", timeZone }).formatToParts(date);
    const part = (name: string) => parts.find(item => item.type === name)?.value;
    return [part("year"), part("month"), part("day")].join("-");
  }
  const locale = settings.locale || "en-IN";
  const format = Intl.DateTimeFormat.supportedLocalesOf([locale])[0] || "en-IN";
  return new Intl.DateTimeFormat(format, {
    day: "2-digit", month: settings.dateFormat === "numeric" ? "2-digit" : "short", year: "numeric", timeZone,
  }).format(date);
}

export const millimetersPerUnit = (unit: StoreLengthUnit) => unit === "cm" ? 10 : 1;
export const gramsPerUnit = (unit: "g" | "kg") => unit === "kg" ? 1000 : 1;
