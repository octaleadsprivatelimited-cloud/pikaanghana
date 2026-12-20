import { z } from "zod";

export const newsletterSubscriptionSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  consent: z.literal(true, { error: "Please agree to receive the newsletter" }),
}).strict();

export const newsletterQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(254).default(""),
}).strict();

export type NewsletterQuery = z.infer<typeof newsletterQuerySchema>;
export type NewsletterSubscription = {
  id: string;
  email: string;
  source: string;
  consentedAt: Date;
  createdAt: Date;
};

export const newsletterExportLimit = 10_000;

export function newsletterCsv(items: NewsletterSubscription[]) {
  const cell = (value: string) => {
    const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const rows = items.map(item => [item.email, item.source, item.consentedAt.toISOString()].map(cell).join(","));
  return ["Email,Source,Consent recorded (UTC)", ...rows, ""].join("\r\n");
}

export function newsletterPage(items: NewsletterSubscription[], total: number, query: NewsletterQuery) {
  return {
    items,
    pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) },
  };
}
