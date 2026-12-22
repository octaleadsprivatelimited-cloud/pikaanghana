import { Prisma, type PrismaClient, type ProviderKind } from "@prisma/client";
import type { AppConfig } from "./config.js";
import {
  renderEmailNotification,
} from "./notification-content.js";
import { SecretVault } from "./security.js";
import { isTransactionalEmailTemplate, transactionalEmailTemplates } from "./email-templates.js";
import { EmailTemplateError, containsEmailControl, isEmailMailbox, notificationText } from "./email-template-safety.js";
import { invoiceFilename } from "./invoice.js";
import { canUseOrderEmail, isAcceptedEmailOrder } from "./order-messages.js";

class DeliveryNotConfigured extends Error {}
class DeliveryWindowExpired extends Error {}
class DeliveryInputInvalid extends Error {}
export async function processNotificationBatch({ db, config, request = fetch, onlyIds }: { onlyIds?: string[]; db: PrismaClient; config: AppConfig; request?: typeof fetch }) {
const vault = new SecretVault(config.INTEGRATION_ENCRYPTION_KEY, config.INTEGRATION_ENCRYPTION_PREVIOUS_KEY);
const environment = config.NODE_ENV === "production" ? "LIVE" : "TEST";
const maxAttempts = 5;
const publicRecord = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

async function configuredIntegration(kind: ProviderKind, provider: string) {
  const integration = await db.integrationConfig.findFirst({
    where: {
      kind,
      provider: { equals: provider },
      enabled: true,
      environment,
    },
    orderBy: [{ priority: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
  });
  if (!integration)
    throw new DeliveryNotConfigured(
      `No enabled ${provider} ${kind.toLowerCase()} integration is configured`,
    );
  try {
    return {
      credentials: publicRecord(vault.decrypt<unknown>(Buffer.from(integration.encryptedCredentials).toString("base64"))),
      publicConfig: publicRecord(integration.publicConfig),
    };
  } catch {
    throw new DeliveryNotConfigured("Email integration credentials require configuration review");
  }
}

async function sendEmail(notification: {
  id: string;
  template: string;
  destination: string;
  payload: unknown;
  firstAttemptAt?: Date | null;
}) {
  if (!isTransactionalEmailTemplate(notification.template)) throw new DeliveryInputInvalid("Unsupported transactional email template");
  if (!isEmailMailbox(notification.destination) || !/^[a-zA-Z0-9_-]{1,100}$/.test(notification.id)) throw new DeliveryInputInvalid("Notification recipient or message identifier is invalid");
  const payload = publicRecord(notification.payload);
  const content = renderEmailNotification(notification.template, payload, { appUrl: process.env.APP_URL });
  if (payload.manualOrderMessage === true) {
    const order = typeof payload.orderId === "string" ? await db.order.findUnique({ where: { id: payload.orderId }, select: { addressSnapshot: true, status: true } }) : null;
    if (!order || payload.localPreview || !canUseOrderEmail(order.addressSnapshot, notification.destination) || !isAcceptedEmailOrder(order.status))
      throw new DeliveryInputInvalid("The order is no longer eligible for this email");
  }
  let attachment: { filename: string; content: string } | undefined;
  if (notification.template === "order.invoice") {
    const raw = payload.invoiceAttachment;
    if (payload.manualOrderMessage !== true || typeof raw !== "string" || raw.length > 670_000 || !raw.startsWith("JVBERi0") || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw))
      throw new DeliveryInputInvalid("The invoice attachment is invalid");
    attachment = { filename: invoiceFilename(String(payload.orderNumber)), content: raw };
  }
  const { credentials, publicConfig } = await configuredIntegration(
      "EMAIL",
      "resend",
    ),
    fromEmail = String(publicConfig.fromEmail || "");
  if (!isEmailMailbox(fromEmail))
    throw new DeliveryNotConfigured("Resend requires a valid publicConfig.fromEmail");
  if (typeof credentials.apiKey !== "string" || !credentials.apiKey || containsEmailControl(credentials.apiKey) || /\s/.test(credentials.apiKey))
    throw new DeliveryNotConfigured("Resend requires an apiKey credential");
  const fromName = notificationText(publicConfig.fromName, "", 100)
      .replace(/["\\]/g, "")
      .trim(),
    from = fromName ? `"${fromName}" <${fromEmail}>` : fromEmail,
    firstAttemptAt = notification.firstAttemptAt || new Date();
  if (Date.now() - firstAttemptAt.getTime() >= 23 * 60 * 60_000) throw new DeliveryWindowExpired("Automatic delivery stopped after the safe idempotency window; verify provider delivery before retrying manually");
  if (!notification.firstAttemptAt) await db.notification.update({ where: { id: notification.id }, data: { firstAttemptAt } });
  const response = await request("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${credentials.apiKey}`,
        "content-type": "application/json",
        "idempotency-key": notification.id,
      },
      body: JSON.stringify({
        from,
        to: notification.destination,
        subject: content.subject,
        html: content.html,
        text: content.text,
        ...(attachment && { attachments: [attachment] }),
      }),
      signal: AbortSignal.timeout(10_000),
    }),
    body = (await response.json().catch(() => ({}))) as { id?: string };
  if ([401, 403].includes(response.status)) throw new DeliveryNotConfigured("Resend authorization or sender configuration requires attention");
  if (!response.ok)
    throw new Error(
      `Resend rejected notification with status ${response.status}`,
    );
  if (typeof body.id !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(body.id)) throw new Error("Resend accepted response did not include a valid message ID");
  return body.id;
}

  if (onlyIds?.length === 0) return { processed: 0, sent: 0, retried: 0, failed: 0, deferred: 0 };
  const batch = await db.$transaction(async (tx) => {
    await tx.notification.updateMany({
      where: {
        ...(onlyIds && { id: { in: onlyIds } }),
        status: "PROCESSING",
        channel: "EMAIL",
        template: { in: transactionalEmailTemplates },
        lockedAt: { lt: new Date(Date.now() - 15 * 60_000) },
      },
      data: { status: "QUEUED", lockedAt: null },
    });
    const due = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT \`id\` FROM \`Notification\`
      WHERE \`status\` = 'QUEUED'
        AND \`channel\` = 'EMAIL'
        AND \`template\` IN (${Prisma.join(transactionalEmailTemplates)})
        AND \`nextAttemptAt\` <= NOW()
      ${onlyIds ? Prisma.sql`AND id IN (${Prisma.join(onlyIds)})` : Prisma.empty}
      ORDER BY \`createdAt\` ASC
      LIMIT 50
      FOR UPDATE SKIP LOCKED
    `;
    if (!due.length) return [];
    const ids = due.map(({ id }) => id);
    await tx.notification.updateMany({
      where: { id: { in: ids }, status: "QUEUED" },
      data: { status: "PROCESSING", lockedAt: new Date() },
    });
    return tx.notification.findMany({ where: { id: { in: ids }, status: "PROCESSING", channel: "EMAIL", template: { in: transactionalEmailTemplates } } });
  });
  let sent = 0,
    retried = 0,
    failed = 0, deferred = 0;
  for (const notification of batch) {
    try {
      const providerMessageId = await sendEmail(notification);
      await db.notification.update({
        where: { id: notification.id },
        data: {
          status: "SENT",
          sentAt: new Date(),
          providerMessageId,
          error: null,
          lockedAt: null,
        },
      });
      sent += 1;
    } catch (error) {
      const unconfigured = error instanceof DeliveryNotConfigured;
      const attempts = notification.attempts + (unconfigured ? 0 : 1),
        exhausted = error instanceof DeliveryWindowExpired || error instanceof EmailTemplateError || error instanceof DeliveryInputInvalid || (!unconfigured && attempts >= maxAttempts),
        delayMinutes = unconfigured ? 5 : Math.min(60, 2 ** attempts);
      await db.notification.update({
        where: { id: notification.id },
        data: {
          status: exhausted ? "FAILED" : "QUEUED",
          attempts,
          nextAttemptAt: new Date(Date.now() + delayMinutes * 60_000),
          lockedAt: null,
          error:
            error instanceof DeliveryNotConfigured || error instanceof DeliveryWindowExpired || error instanceof DeliveryInputInvalid || error instanceof EmailTemplateError
              ? error.message.slice(0, 500)
              : "Email delivery failed; verify provider availability before retrying",
        },
      });
      if (unconfigured) deferred += 1;
      else if (exhausted) failed += 1;
      else retried += 1;
    }
  }
  return { processed: batch.length, sent, retried, failed, deferred };
}

export function startNotificationWorker(options: { db: PrismaClient; config: AppConfig; request?: typeof fetch; intervalMs?: number }) {
  let stopped = false;
  let active: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    if (stopped) return;
    active = processNotificationBatch(options).then(result => {
      if (result.processed) console.log(JSON.stringify({ worker: "notifications", ...result }));
    }).catch(() => { console.error("Notification worker failed; queued messages will be retried."); }).finally(() => {
      if (!stopped) { timer = setTimeout(run, options.intervalMs || 30_000); timer.unref(); }
    });
  };
  run();
  return async () => { stopped = true; if (timer) clearTimeout(timer); await active; };
}
