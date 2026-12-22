import {
  EmailTemplateError, emailActionUrl, escapeEmailHtml as escape, notificationObject as object,
  notificationText as text, type EmailTemplateOptions,
} from "./email-template-safety.js";

type Payload = Record<string, unknown>;
type TemplateDefinition = { id: string; label: string; description: string; requiredFields: readonly string[]; samplePayload: Payload };
type EmailContent = { subject: string; text: string; html: string };
type EmailSection = { title: string; paragraphs?: string[]; rows?: Array<[string, string]> };
const sampleOrder = { storeName: "pikaanghana", orderId: "preview-order-42", orderNumber: "PG-PREVIEW-42", currency: "INR", name: "Ananya",
  customer: { name: "Ananya", email: "ananya@example.com", phone: "+919876543210" }, placedAt: "7 December 2026, 10:30 IST",
  address: "12 Sample Street, Hyderabad, Telangana 500081, IN", paymentLabel: "Paid online",
  business: { legalName: "pikaanghana", address: "Sample business address", email: "care@example.com", gstin: "PREVIEW-GSTIN" },
  items: [{ name: "Rose Cotton Kurta Set", sku: "PG-ROSE-M", quantity: 2, unitPrice: 1000 }],
  charges: { subtotal: 2000, discount: 150, couponDiscount: 100, onlinePaymentDiscount: 50, shipping: 59, tax: 100, total: 2009 } };
const sampleReturn = { ...sampleOrder, returnNumber: "RETURN-PREVIEW-42", reason: "The garment received was incorrect." };
const sampleRefund = { ...sampleOrder, amount: 1050, reference: "REFUND-PREVIEW-42", refundMethod: "ONLINE" };
const sampleSupport = { storeName: "pikaanghana", name: "Ananya", ticketNumber: "HELP-PREVIEW-42", message: "We have reviewed your order update. Please reply through account support if you need more help." };

export const emailTemplateCatalog = [
  { id: "account.registered", label: "Welcome to pikaanghana", description: "A new customer account has been created.", requiredFields: ["name"], samplePayload: { storeName: "pikaanghana", name: "Ananya" } },
  { id: "account.signin_notice", label: "Account sign-in notice", description: "A confirmed sign-in notice; never an OTP or password-reset message.", requiredFields: ["occurredAt"], samplePayload: { storeName: "pikaanghana", name: "Ananya", occurredAt: "7 December 2026, 10:30 IST", device: "Chrome on mobile" } },
  { id: "order.confirmed", label: "Order confirmed", description: "Accepted order details, item prices, GST and all checkout charges.", requiredFields: ["orderNumber", "items", "charges.subtotal", "charges.discount", "charges.shipping", "charges.tax", "charges.total"], samplePayload: sampleOrder },
  { id: "order.invoice", label: "Order invoice", description: "A copy of the order's invoice PDF requested by the store team.", requiredFields: ["orderNumber"], samplePayload: sampleOrder },
  { id: "order.contact", label: "Message about your order", description: "A staff message sent to the retained order contact.", requiredFields: ["orderNumber", "message"], samplePayload: { ...sampleOrder, message: "We’re checking the delivery details for your order. Please contact customer care if you have an update." } },
  { id: "payment.pending", label: "Payment awaiting confirmation", description: "Payment is pending; no claim that funds have been collected.", requiredFields: ["orderNumber", "amount"], samplePayload: { ...sampleOrder, amount: 2009 } },
  { id: "payment.failed", label: "Payment not completed", description: "An unsuccessful payment attempt with support guidance for a bank debit.", requiredFields: ["orderNumber"], samplePayload: sampleOrder },
  { id: "order.cancelled", label: "Order cancelled", description: "Cancellation confirmed; no unverified promise of a refund.", requiredFields: ["orderNumber"], samplePayload: { ...sampleOrder, reason: "The selected item could not be fulfilled." } },
  { id: "order.dispatched", label: "Order dispatched", description: "Dispatch information and a safe link to storefront tracking.", requiredFields: ["orderNumber"], samplePayload: { ...sampleOrder, courier: "Sample courier", trackingNumber: "PREVIEW-AWB-42" } },
  { id: "order.processing", label: "Order being prepared", description: "The store has started preparing the order.", requiredFields: ["orderNumber"], samplePayload: { ...sampleOrder, status: "PROCESSING" } },
  { id: "order.out_for_delivery", label: "Order out for delivery", description: "The courier reports that the order is out for delivery.", requiredFields: ["orderNumber"], samplePayload: { ...sampleOrder, status: "OUT_FOR_DELIVERY" } },
  { id: "order.delivery_update", label: "Delivery or pickup updated", description: "A new delivery date, exception, or pickup milestone recorded for the order.", requiredFields: ["orderNumber", "status"], samplePayload: { ...sampleOrder, status: "ETA_CHANGED", earliest: "2027-01-04", latest: "2027-01-06" } },
  { id: "order.delivered", label: "Order delivered", description: "Delivery recorded, with a route to support for a delivery problem.", requiredFields: ["orderNumber"], samplePayload: sampleOrder },
  { id: "return.requested", label: "Return request received", description: "A request awaiting review, without automatic approval.", requiredFields: ["orderNumber", "returnNumber"], samplePayload: sampleReturn },
  { id: "return.approved", label: "Return approved", description: "Approval with store-supplied return instructions.", requiredFields: ["orderNumber", "returnNumber", "instructions"], samplePayload: { ...sampleReturn, instructions: "Keep the garment and packaging safely. Follow the return arrangement provided by our support team before sending the parcel." } },
  { id: "return.rejected", label: "Return not approved", description: "A reviewed decision with its customer-safe explanation.", requiredFields: ["orderNumber", "returnNumber", "reason"], samplePayload: { ...sampleReturn, reason: "The details provided do not establish an eligible product issue. Please contact support if further information is available." } },
  { id: "return.received", label: "Returned items received", description: "Receipt acknowledged; refund review remains separate.", requiredFields: ["orderNumber", "returnNumber"], samplePayload: sampleReturn },
  { id: "return.pickup_updated", label: "Return pickup updated", description: "A scheduled, collected or cancelled return pickup.", requiredFields: ["orderNumber", "returnNumber"], samplePayload: { ...sampleReturn, status: "SCHEDULED" } },
  { id: "return.exchange_updated", label: "Replacement updated", description: "Dispatch, delivery or cancellation of an approved replacement.", requiredFields: ["orderNumber", "returnNumber"], samplePayload: { ...sampleReturn, status: "DISPATCHED" } },
  { id: "return.completed_no_due", label: "Return completed — no reimbursement due", description: "Explicit zero-due completion without a fictitious transfer.", requiredFields: ["orderNumber", "returnNumber"], samplePayload: sampleReturn },
  { id: "refund.pending", label: "Refund processing", description: "Provider refund pending, distinct from a completed reimbursement.", requiredFields: ["orderNumber", "amount"], samplePayload: sampleRefund },
  { id: "refund.succeeded", label: "Refund completed", description: "A verified refund or an explicitly confirmed external COD reimbursement.", requiredFields: ["orderNumber", "amount"], samplePayload: sampleRefund },
  { id: "refund.failed", label: "Refund needs attention", description: "Refund did not complete; never reports funds returned.", requiredFields: ["orderNumber", "amount"], samplePayload: sampleRefund },
  { id: "support.received", label: "Support request received", description: "Acknowledges a saved support ticket without a response-time promise.", requiredFields: ["ticketNumber"], samplePayload: sampleSupport },
  { id: "support.reply", label: "A reply from customer care", description: "A customer-visible support response, escaped as plain content.", requiredFields: ["ticketNumber", "message"], samplePayload: sampleSupport },
] as const satisfies readonly TemplateDefinition[];

export type TransactionalEmailTemplate = typeof emailTemplateCatalog[number]["id"];
export const transactionalEmailTemplates = emailTemplateCatalog.map(template => template.id);
export const isTransactionalEmailTemplate = (template: string): template is TransactionalEmailTemplate =>
  transactionalEmailTemplates.some(id => id === template);

const statuses: Partial<Record<TransactionalEmailTemplate, readonly string[]>> = {
  "order.confirmed": ["CONFIRMED", "PAID"], "order.cancelled": ["CANCELLED"], "order.dispatched": ["SHIPPED", "IN_TRANSIT"], "order.delivered": ["DELIVERED"],
  "payment.pending": ["PENDING", "CREATED", "AUTHORIZED"], "payment.failed": ["FAILED", "CANCELLED"],
  "return.requested": ["REQUESTED"], "return.approved": ["APPROVED"], "return.rejected": ["REJECTED"], "return.received": ["RECEIVED"], "return.completed_no_due": ["COMPLETED"],
  "return.pickup_updated": ["SCHEDULED", "COLLECTED", "CANCELLED"],
  "return.exchange_updated": ["APPROVED", "DISPATCHED", "DELIVERED", "CANCELLED"],
  "order.processing": ["PROCESSING"], "order.out_for_delivery": ["OUT_FOR_DELIVERY"],
  "order.delivery_update": ["ETA_CHANGED", "UNDELIVERED", "OUT_FOR_DELIVERY", "RETURN_TO_SENDER", "RETURNED_TO_SENDER", "READY_FOR_PICKUP", "COLLECTED"],
  "refund.pending": ["PENDING"], "refund.succeeded": ["SUCCEEDED", "SUCCESS", "RECORDED"], "refund.failed": ["FAILED"],
};

function validatePayload(template: TransactionalEmailTemplate, payload: Payload) {
  const definition = emailTemplateCatalog.find(item => item.id === template)!;
  for (const field of definition.requiredFields) {
    const value = field.split(".").reduce<unknown>((value, key) => object(value)[key], payload);
    const valid = field === "items" ? Array.isArray(value) && value.length > 0 && value.length <= 100
      : field === "amount" || field.startsWith("charges.") ? typeof value === "number" && Number.isFinite(value) && value >= (field === "amount" ? 0.01 : 0)
      : typeof value === "string" && Boolean(text(value));
    if (!valid) throw new EmailTemplateError(`Email template requires a valid ${field}`);
  }
  if (payload.currency !== undefined && (typeof payload.currency !== "string" || !/^[A-Z]{3}$/.test(payload.currency))) throw new EmailTemplateError("Email template requires a valid currency");
  if (payload.status !== undefined && (!statuses[template]?.includes(String(payload.status)))) throw new EmailTemplateError("Email template does not match the confirmed event status");
  if (template === "return.completed_no_due" && payload.amount !== undefined && payload.amount !== 0) throw new EmailTemplateError("No-reimbursement completion cannot include a positive reimbursement");
  if (payload.refundMethod !== undefined && !["ONLINE", "MANUAL_COD"].includes(String(payload.refundMethod))) throw new EmailTemplateError("Email template requires a supported refund method");
  if (payload.refundMethod === "MANUAL_COD" && (template !== "refund.succeeded" || payload.confirmedReimbursed !== true)) throw new EmailTemplateError("An external COD reimbursement must be confirmed before sending a completed notice");
  if (template === "order.confirmed") {
    for (const item of payload.items as unknown[]) {
      const line = object(item);
      if (!text(line.name) || !Number.isInteger(line.quantity) || Number(line.quantity) < 1 || typeof line.unitPrice !== "number" || !Number.isFinite(line.unitPrice) || line.unitPrice < 0)
        throw new EmailTemplateError("Order email requires valid item names, quantities and prices");
    }
    for (const field of ["couponDiscount", "onlinePaymentDiscount"]) {
      const value = object(payload.charges)[field];
      if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) throw new EmailTemplateError("Order email requires valid discount amounts");
    }
    const charges = object(payload.charges);
    if (Number(charges.onlinePaymentDiscount) > 0 && typeof charges.couponDiscount !== "number") throw new EmailTemplateError("Order email requires a valid couponDiscount when online-payment discounts are shown");
    if (Math.abs(Number(charges.subtotal) - Number(charges.discount) + Number(charges.shipping) + Number(charges.codFee ?? 0) + Number(charges.tax) - Number(charges.total)) > 0.011)
      throw new EmailTemplateError("Order email charges do not match the recorded grand total");
  }
}

function frame({ storeName, subject, eyebrow, title, introduction, sections, action, options }: {
  storeName: string; subject: string; eyebrow: string; title: string; introduction: string[]; sections: EmailSection[];
  action: { label: string; path: string }; options: EmailTemplateOptions;
}): EmailContent {
  const url = emailActionUrl(action.path, options);
  const preheader = introduction[0] || title;
  const paragraphs = (values: string[]) => values.map(value => `<p style="margin:0 0 16px;font-size:16px;line-height:1.7;color:#1C0710;word-break:break-word;">${escape(value)}</p>`).join("");
  const content = sections.map(section => `<tr><td style="padding:0 32px 24px;"><h2 style="margin:0 0 12px;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:23px;line-height:1.3;color:#622F2E;">${escape(section.title)}</h2>${paragraphs(section.paragraphs || [])}${section.rows?.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #BBAA9F;table-layout:fixed;">${section.rows.map(([label, value]) => `<tr><td valign="top" width="44%" style="padding:10px 8px 10px 0;border-bottom:1px solid #BFC3C7;font-size:13px;line-height:1.6;color:#622F2E;word-break:break-word;">${escape(label)}</td><td valign="top" style="padding:10px 0;border-bottom:1px solid #BFC3C7;font-size:14px;line-height:1.6;color:#1C0710;word-break:break-word;">${escape(value)}</td></tr>`).join("")}</table>` : ""}</td></tr>`).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escape(subject)}</title></head><body style="margin:0;padding:0;background-color:#F5F1E9;color:#1C0710;font-family:Arial,Helvetica,sans-serif;"><div style="display:none;font-size:1px;color:#F5F1E9;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;" aria-hidden="true">${escape(preheader)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F5F1E9;"><tr><td align="center" style="padding:28px 12px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background-color:#FFFDFA;border:1px solid #BBAA9F;"><tr><td align="center" style="padding:28px 20px 26px;background-color:#1C0710;color:#FFFDFA;font-family:Georgia,'Times New Roman',serif;font-size:34px;letter-spacing:-1px;word-break:break-word;">${escape(storeName)}</td></tr><tr><td style="height:5px;background-color:#777648;font-size:1px;line-height:5px;">&nbsp;</td></tr><tr><td style="padding:32px 32px 12px;"><p style="margin:0 0 14px;color:#622F2E;font-size:11px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;">${escape(eyebrow)}</p><h1 style="margin:0 0 22px;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:34px;line-height:1.2;color:#1C0710;">${escape(title)}</h1>${paragraphs(introduction)}</td></tr>${content}${url ? `<tr><td style="padding:0 32px 32px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background-color:#622F2E;border:1px solid #622F2E;"><a href="${escape(url)}" style="display:inline-block;padding:15px 24px;color:#FFFFFF;text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-size:13px;font-weight:bold;line-height:1.4;">${escape(action.label)}</a></td></tr></table><p style="margin:14px 0 0;font-size:11px;line-height:1.6;color:#622F2E;word-break:break-all;">${escape(url)}</p></td></tr>` : ""}<tr><td style="padding:22px 32px;background-color:#EAE4DB;border-top:1px solid #BFC3C7;"><p style="margin:0;font-size:12px;line-height:1.7;color:#1C0710;word-break:break-word;">${escape(storeName)} · Customer care</p><p style="margin:8px 0 0;font-size:11px;line-height:1.7;color:#622F2E;">This is a service update about your account or order. Never share passwords, card PINs or verification codes.</p></td></tr></table></td></tr></table></body></html>`;
  return { subject, html, text: [storeName, "", title, ...introduction, "", ...sections.flatMap(section => [section.title, ...(section.paragraphs || []), ...(section.rows || []).map(([label, value]) => `${label}: ${value}`), ""]), ...(url ? [action.label, url, ""] : []), "This is a service update about your account or order. Never share passwords, card PINs or verification codes."].join("\n") };
}

export function renderTransactionalEmail(template: string, payload: Payload, options: EmailTemplateOptions = { appUrl: process.env.APP_URL }): EmailContent {
  if (!isTransactionalEmailTemplate(template)) throw new EmailTemplateError("Unsupported transactional email template");
  validatePayload(template, payload);
  const storeName = text(payload.storeName, "pikaanghana", 100), name = text(payload.name || object(payload.customer).name, "there", 100);
  const number = text(payload.orderNumber, "", 80), returnNumber = text(payload.returnNumber, "", 80), ticket = text(payload.ticketNumber, "", 80);
  const currency = text(payload.currency, "INR", 3), money = (value: unknown) => `${currency} ${Number(value || 0).toFixed(2)}`;
  const details: EmailSection[] = [];
  const action = { label: "Visit your account", path: "/account" };
  let title = "", subject = "", eyebrow = "Customer care", introduction: string[] = [];
  if (template === "account.registered") {
    subject = `Welcome to ${storeName}`; title = "A little more you."; eyebrow = "Welcome";
    introduction = [`Welcome ${name}. Your ${storeName} account has been created successfully.`, "Your orders, saved pieces and customer care are together in your account."];
  } else if (template === "account.signin_notice") {
    subject = `New sign-in to your ${storeName} account`; title = "A sign-in was recorded."; eyebrow = "Account security";
    introduction = [`Hello ${name}. A sign-in to your account was recorded.`, "If this was you, no action is needed. If you do not recognise this activity, review your account and contact customer care."];
    details.push({ title: "Sign-in details", rows: [["Recorded at", text(payload.occurredAt, "", 100)], ...(payload.device ? [["Device", text(payload.device, "", 200)] as [string, string]] : [])] });
  } else if (template === "order.confirmed") {
    const contact = object(payload.customer), business = object(payload.business), charges = object(payload.charges);
    subject = `Order ${number} confirmed — ${storeName}`; title = "Order confirmed"; eyebrow = "Thoughtfully chosen";
    introduction = [`Thank you, ${text(contact.name, "Customer", 100)}. Your order ${number} is confirmed.`];
    if (payload.guestCheckout === true)
      introduction.push("To view your invoice or request a return, sign in with your checkout email and request a six-digit code. You don’t need a password.");
    const rows: Array<[string, string]> = [["Order ID", number], ["Order reference", text(payload.orderId, "", 80)], ...(payload.placedAt ? [["Placed at", text(payload.placedAt, "", 80)] as [string, string]] : []),
      ["Customer", text(contact.name, "Customer", 100)], ["Email", text(contact.email, "Not provided", 254)], ["Phone", text(contact.phone, "Not provided", 30)],
      ["Delivery address", text(payload.address, "Not provided", 1000)], ["Payment", text(payload.paymentLabel, "See your order for payment details", 100)]];
    details.push({ title: "Your order", rows });
    details.push({ title: "Items", rows: (payload.items as unknown[]).map(value => { const line = object(value); return [text(line.name, "Item", 200), `${text(line.sku, "", 100)} · ${Number(line.quantity)} × ${money(line.unitPrice)} = ${money(Number(line.quantity) * Number(line.unitPrice))}`]; }) });
    details.push({ title: "Order total", rows: [["Subtotal", money(charges.subtotal)], ...(Number(charges.onlinePaymentDiscount) > 0 ? [["Coupon discount", `-${money(charges.couponDiscount)}`], ["Online-payment discount", `-${money(charges.onlinePaymentDiscount)}`]] as Array<[string, string]> : [["Discount", `-${money(charges.discount)}`]] as Array<[string, string]>), ["Shipping charges", money(charges.shipping)], ...(Number(charges.codFee) > 0 ? [["Cash on delivery fee", money(charges.codFee)]] as Array<[string, string]> : []), ["Tax (GST)", money(charges.tax)], ["Grand total", money(charges.total)]] });
    const businessRows: Array<[string, string]> = [["Business", text(business.legalName, storeName, 160)]];
    for (const [label, key] of [["Business address", "address"], ["GSTIN", "gstin"], ["Support email", "email"], ["Support phone", "phone"]] as const) if (business[key]) businessRows.push([label, text(business[key], "", 500)]);
    details.push({ title: "Seller and support", rows: businessRows });
    action.label = "Track your order"; action.path = "/track";
  } else if (template === "order.invoice") {
    subject = `Invoice for order ${number} — ${storeName}`;
    title = "Your order invoice"; eyebrow = "Order documents";
    introduction = [`The invoice for order ${number} is attached.`];
    action.label = "Track your order"; action.path = "/track";
  } else if (template === "order.contact") {
    subject = `Message about order ${number} — ${storeName}`;
    title = "A message about your order"; eyebrow = "Customer care";
    introduction = [`Our store team has an update about order ${number}.`, text(payload.message, "", 1_000)];
    action.label = "Contact customer care"; action.path = "/contact";
  } else if (template === "payment.pending" || template === "payment.failed") {
    const pending = template === "payment.pending";
    subject = `Payment ${pending ? "awaiting confirmation" : "not completed"} — order ${number}`;
    title = pending ? "Awaiting payment confirmation." : "Payment not completed."; eyebrow = "Payment update";
    introduction = pending ? [`Your payment for order ${number} is awaiting confirmation. This message does not confirm payment collection.`, "Please avoid paying again while confirmation is pending. Check your order for the latest status."]
      : [`The payment attempt for order ${number} did not complete.`, "If your bank shows a debit, contact customer care with your order number before trying another payment."];
    details.push({ title: "Payment details", rows: [["Order", number], ...(typeof payload.amount === "number" ? [["Attempted amount", money(payload.amount)] as [string, string]] : [])] });
    action.label = "Check your order"; action.path = "/track";
  } else if (template.startsWith("order.")) {
    eyebrow = "Order update"; action.label = "Track your order"; action.path = "/track";
    if (template === "order.cancelled") { subject = `Order ${number} cancelled — ${storeName}`; title = "Order cancelled."; introduction = [`Order ${number} has been cancelled.`, "If any amount is due back, its confirmed refund amount and status will be handled separately. Cancellation alone does not confirm a refund."]; }
    else if (template === "order.dispatched") { subject = `Order ${number} dispatched — ${storeName}`; title = "Your order is on its way."; introduction = [`Order ${number} has been dispatched.`, "Available shipment updates are shown on the order tracking page."]; }
    else if (template === "order.processing") { subject = `Preparing order ${number} — ${storeName}`; title = "We’re preparing your order."; introduction = [`The store has started preparing order ${number}.`, "Track the order for its latest delivery estimate."]; }
    else if (template === "order.out_for_delivery") { subject = `Order ${number} out for delivery — ${storeName}`; title = "Your parcel is out for delivery."; introduction = [`The courier reports that order ${number} is out for delivery.`, "Check tracking for the latest update."]; }
    else if (template === "order.delivery_update") {
      title = "Delivery update."; subject = `Delivery update for order ${number} — ${storeName}`;
      const statuses: Record<string, string> = {
        UNDELIVERED: "The courier could not complete delivery. Check order tracking or contact the store for assistance.",
        OUT_FOR_DELIVERY: "Another delivery attempt is being arranged.",
        RETURN_TO_SENDER: "The courier is returning the parcel to the store.",
        RETURNED_TO_SENDER: "The parcel has arrived back at the store. Contact the store about the next step for your order.",
        READY_FOR_PICKUP: "Your order is ready for collection. Check tracking for pickup details.",
        COLLECTED: "The store recorded collection of your order.",
      };
      introduction = [payload.status === "ETA_CHANGED" ? `Your new delivery estimate is ${text(payload.earliest, "", 30)} to ${text(payload.latest, "", 30)} (India dates).` : statuses[String(payload.status)] || "Your order tracking information changed."];
    }
    else { subject = `Order ${number} delivered — ${storeName}`; title = "Delivery recorded."; introduction = [`Delivery has been recorded for order ${number}.`, "If the parcel has not reached you or there is a product problem, please contact customer care with your order number."]; }
    details.push({ title: "Order details", rows: [["Order", number], ...(payload.courier ? [["Courier", text(payload.courier, "", 100)] as [string, string]] : []), ...(payload.trackingNumber ? [["Tracking number", text(payload.trackingNumber, "", 120)] as [string, string]] : []), ...(payload.reason ? [["Store note", text(payload.reason, "", 1000)] as [string, string]] : [])] });
  } else if (template.startsWith("return.")) {
    const descriptions: Record<string, [string, string]> = {
      "return.requested": ["Return request received.", "Your request is waiting for the store team to review it. A request is not an automatic return or refund approval."],
      "return.approved": ["Return approved.", "Follow the store’s instructions below before sending the items back. Approval does not mean a reimbursement has been completed."],
      "return.rejected": ["Return request not approved.", "The store has reviewed this request and could not approve it. The explanation is included below. Contact support if you have further information."],
      "return.received": ["Returned items received.", "The returned items have reached the store and are being checked. Any reimbursement has its own confirmed amount and status."],
      "return.pickup_updated": ["Return pickup updated.", `Your return pickup is ${text(payload.status, "updated", 20).toLowerCase()}. Sign in to check the latest details.`],
      "return.exchange_updated": ["Replacement updated.", `Your replacement is ${text(payload.status, "updated", 20).toLowerCase()}. Sign in to check the latest details.`],
      "return.completed_no_due": ["Return completed — no reimbursement due.", "The store has completed this return because no reimbursement was due for the returned merchandise. No money was transferred and no monetary reimbursement record was created."],
    };
    const [heading, explanation] = descriptions[template]!;
    title = heading; subject = `${heading.replace(/\.$/, "")} — order ${number}`; eyebrow = "Return update";
    introduction = [`An update for order ${number}.`, explanation];
    details.push({ title: "Return details", rows: [["Order", number], ["Return reference", returnNumber], ...(payload.reason ? [["Store note", text(payload.reason, "", 1000)] as [string, string]] : [])], ...(payload.instructions ? { paragraphs: [text(payload.instructions, "", 2000)] } : {}) });
    action.label = "View your return"; action.path = "/account?tab=Returns";
  } else if (template.startsWith("refund.")) {
    const pending = template === "refund.pending", succeeded = template === "refund.succeeded", manual = payload.refundMethod === "MANUAL_COD";
    title = pending ? "Refund awaiting confirmation." : succeeded ? manual ? "COD reimbursement recorded." : "Refund completed." : "Refund needs attention.";
    subject = `${title.replace(/\.$/, "")} — order ${number}`; eyebrow = "Reimbursement update";
    introduction = [pending ? "At the time of this update, the payment provider was processing the refund below. This is not confirmation that the funds have been returned. Check your payment history for the latest status."
      : succeeded ? manual ? "The store has recorded the following COD reimbursement as already completed outside the website. This notification did not transfer money." : "The payment provider has confirmed the refund below. Any bank processing information is available from the provider or customer care."
      : "The refund attempt below did not complete. Check your payment history for any later updates or contact customer care for help."];
    details.push({ title: "Refund details", rows: [["Order", number], ["Amount", money(payload.amount)], ["Method", manual ? "External COD reimbursement" : "Verified online payment"], ...(!manual && payload.reference ? [["Refund reference", text(payload.reference, "", 120)] as [string, string]] : [])] });
    action.label = manual ? "View your return" : "View payment history"; action.path = manual ? "/account?tab=Returns" : "/account?tab=Payments";
  } else {
    const received = template === "support.received"; eyebrow = "Customer care";
    title = received ? "We have your message." : "A reply from customer care."; subject = received ? `Support request ${ticket} received — ${storeName}` : `A reply to support request ${ticket} — ${storeName}`;
    introduction = [received ? `Hello ${name}. Your support request has been received. The store team can review it from your account.` : `Hello ${name}. There is a reply to your support request.`];
    details.push({ title: `Support reference ${ticket}`, paragraphs: received ? ["You can follow the conversation and add further details in account support."] : [text(payload.message, "", 5000)] });
    action.label = "Open account support"; action.path = "/account?tab=Support";
  }
  return frame({ storeName, subject: text(subject, "Store update", 200), eyebrow, title, introduction, sections: details, action, options });
}

export function renderEmailTemplatePreview(template: string, options: EmailTemplateOptions = { appUrl: process.env.APP_URL }) {
  const definition = emailTemplateCatalog.find(item => item.id === template);
  if (!definition) throw new EmailTemplateError("Unsupported transactional email template");
  return { id: definition.id, label: definition.label, description: definition.description, requiredFields: [...definition.requiredFields],
    ...renderTransactionalEmail(definition.id, structuredClone(definition.samplePayload), options) };
}
