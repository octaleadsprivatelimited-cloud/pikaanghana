import { z } from "zod";
import { AppError } from "./errors.js";
import { normalizeCustomerTags } from "./admin-customer-operations.js";

const orderWorkspaceFields = z.object({
  tags: z.array(z.string().trim().min(1).max(40).regex(/^[\p{L}\p{M}\p{N} _.-]+$/u, "Tags can use letters, numbers, spaces, hyphens, periods and underscores").refine(tag => tag.toLowerCase().length <= 40, "Tags must use at most 40 characters")).max(15),
  internalNote: z.string().trim().max(2000),
  customerNote: z.string().trim().max(1000),
  fields: z.array(z.object({ label: z.string().trim().min(1).max(40), value: z.string().trim().min(1).max(160) }).strict()).max(8),
}).strict().refine(input => new Set(input.fields.map(field => field.label.toLowerCase())).size === input.fields.length, "Use a different label for each custom field");

const workspaceRevision = z.number().int().min(0).max(2_000_000_000);
export const orderWorkspaceSchema = z.object({ revision: workspaceRevision, details: orderWorkspaceFields }).strict();
export const orderArchiveSchema = z.object({ revision: workspaceRevision, archived: z.boolean() }).strict();
export const archiveViewSchema = z.enum(["active", "archived", "all"]).default("all");
export type OrderWorkspaceFields = z.infer<typeof orderWorkspaceFields>;
export type OrderWorkspaceUpdate = z.infer<typeof orderWorkspaceSchema>;
export type OrderArchiveUpdate = z.infer<typeof orderArchiveSchema>;
export type ArchiveView = z.infer<typeof archiveViewSchema>;
export type OrderWorkspace = { details: OrderWorkspaceFields; revision: number; archivedAt: string | null };

export function orderWorkspace(details: unknown, revision = 0, archivedAt: string | null = null): OrderWorkspace {
  const parsed = orderWorkspaceFields.safeParse(details);
  return { details: parsed.success ? parsed.data : { tags: [], internalNote: "", customerNote: "", fields: [] }, revision, archivedAt };
}

export function updateOrderWorkspace(current: OrderWorkspace, status: string, input: OrderWorkspaceUpdate | OrderArchiveUpdate, hasAccount: boolean, redacted = false) {
  if (current.revision !== input.revision) throw new AppError(409, "ORDER_WORKSPACE_CHANGED", "Another change was saved. Reload this order before editing.");
  if ("details" in input) {
    if (redacted) throw new AppError(409, "ORDER_DETAILS_REDACTED", "Notes and tags cannot be edited after account deletion.");
    if (!hasAccount && input.details.customerNote) throw new AppError(422, "CUSTOMER_NOTE_UNAVAILABLE", "A customer account is needed to display the customer note.");
    const details = { ...input.details, tags: normalizeCustomerTags(input.details.tags.map(tag => tag.toLowerCase())) };
    if (JSON.stringify(current.details) === JSON.stringify(details)) return current;
    return { ...current, details, revision: current.revision + 1 };
  }
  if (input.archived === Boolean(current.archivedAt)) return current;
  if (input.archived && !canArchiveOrder(status)) throw new AppError(409, "ORDER_ARCHIVE_UNAVAILABLE", "Only delivered, cancelled or fully refunded orders can be archived.");
  return { ...current, archivedAt: input.archived ? new Date().toISOString() : null, revision: current.revision + 1 };
}

export const canArchiveOrder = (status: string) => ["DELIVERED", "CANCELLED", "REFUNDED"].includes(status);
