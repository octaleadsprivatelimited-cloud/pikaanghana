import crypto from "node:crypto";
import type { Money, PaymentProvider, ShippingProvider } from "./contracts.js";
import { AppError } from "./errors.js";
import {classifyGatewayFailure,classifyTransportFailure,type GatewayStatus} from "./payment-lifecycle.js";
import type { DeliveryPolicy } from "./delivery-policy.js";
import { getManualDeliveryRates, type ManualDeliveryInput } from "./delivery-services.js";
import type { ConfiguredDelivery } from "./delivery-service-contract.js";

type FetchLike = typeof fetch;
async function providerJson(response: Response) {
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok){const providerError=body.error&&typeof body.error==="object"?body.error as Record<string,unknown>:{},providerCode=String(providerError.code||""),providerReason=String(providerError.reason||providerError.step||""),classification=classifyGatewayFailure(response.status,providerCode,providerReason);throw new AppError(classification.retryable?503:422,"PAYMENT_PROVIDER_ERROR",classification.customerMessage,{status:response.status,providerCode,providerReason,...classification})}
  return body;
}

export class RazorpayPaymentProvider implements PaymentProvider {
  constructor(private credentials: { keyId: string; keySecret: string }, private request: FetchLike = fetch) {
    if (!credentials.keyId || !credentials.keySecret) throw new AppError(503, "PAYMENT_NOT_CONFIGURED", "Razorpay credentials are incomplete");
  }
  resumeOrder(externalId: string) {
    return { externalId, clientToken: this.credentials.keyId };
  }
  private get authorization() { return `Basic ${Buffer.from(`${this.credentials.keyId}:${this.credentials.keySecret}`).toString("base64")}`; }
  private async call(url:string,init:RequestInit={}){try{return await this.request(url,{...init,signal:init.signal||AbortSignal.timeout(10_000)})}catch(error){const timeout=error instanceof DOMException&&error.name==="TimeoutError",classification=classifyTransportFailure(timeout?"TIMEOUT":"NETWORK");throw new AppError(503,"PAYMENT_PROVIDER_ERROR",classification.customerMessage,classification)}}
  async createOrder(input: { orderId: string; amount: Money; idempotencyKey: string }) {
    const body = await providerJson(await this.call("https://api.razorpay.com/v1/orders", { method: "POST", headers: { authorization: this.authorization, "content-type": "application/json" }, body: JSON.stringify({ amount: Math.round(input.amount.amount * 100), currency: input.amount.currency, receipt: input.idempotencyKey.slice(0, 40), notes: { internalOrderId: input.orderId } }) }));
    if (typeof body.id !== "string") throw new AppError(502, "INVALID_PROVIDER_RESPONSE", "Razorpay response did not contain an order ID");
    return { externalId: body.id, clientToken: this.credentials.keyId };
  }
  async verifyWebhook(raw: Buffer, signature: string) {
    const expected = crypto.createHmac("sha256", this.credentials.keySecret).update(raw).digest("hex"), a = Buffer.from(expected), b = Buffer.from(signature || "");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature is invalid");
    const payload = JSON.parse(raw.toString("utf8")) as any;
    const payment = payload.payload?.payment?.entity;
    return { eventId: String(payload.id || payment?.id || ""), type: String(payload.event || ""), paymentId: payment?.id ? String(payment.id) : undefined };
  }
  async refund(input: { paymentId: string; amount: Money; idempotencyKey: string }) {
    const body = await providerJson(await this.call(`https://api.razorpay.com/v1/payments/${encodeURIComponent(input.paymentId)}/refund`, { method: "POST", headers: { authorization: this.authorization, "content-type": "application/json", "x-razorpay-idempotency-key": input.idempotencyKey }, body: JSON.stringify({ amount: Math.round(input.amount.amount * 100), notes: { idempotencyKey: input.idempotencyKey } }) }));
    if (typeof body.id !== "string") throw new AppError(502, "INVALID_PROVIDER_RESPONSE", "Razorpay response did not contain a refund ID");
    return { refundId: body.id };
  }
  async lookup(externalOrderId:string):Promise<GatewayStatus>{const body=await providerJson(await this.call(`https://api.razorpay.com/v1/orders/${encodeURIComponent(externalOrderId)}/payments`,{headers:{authorization:this.authorization}})),items=Array.isArray(body.items)?body.items as Array<Record<string,unknown>>:[],payment=items.find(item=>item.status==="captured")||items.find(item=>item.status==="authorized")||items[0];if(!payment)return {status:"PENDING"};const status=String(payment.status||"").toUpperCase();return {status:(["CAPTURED","AUTHORIZED","FAILED","REFUNDED"].includes(status)?status:"PENDING") as GatewayStatus["status"],gatewayPaymentId:String(payment.id||"")||undefined,amount:Number(payment.amount||0)/100,currency:String(payment.currency||"INR"),errorCode:String(payment.error_code||"")||undefined,errorDescription:String(payment.error_description||"")||undefined}}
}
export class DevelopmentPaymentProvider implements PaymentProvider {
  async createOrder(input: {
    orderId: string;
    amount: Money;
    idempotencyKey: string;
  }) {
    if (process.env.NODE_ENV === "production")
      throw new AppError(
        503,
        "PAYMENT_NOT_CONFIGURED",
        "A live payment provider must be configured",
      );
    return {
      externalId: `test_pay_${crypto.createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 16)}`,
      clientToken: "development-only",
    };
  }
  async verifyWebhook(_raw: Buffer, _signature: string): Promise<never> {
    throw new AppError(
      400,
      "UNSUPPORTED_TEST_WEBHOOK",
      "Test provider does not accept payment-success webhooks",
    );
  }
  async refund(input: {
    paymentId: string;
    amount: Money;
    idempotencyKey: string;
  }) {
    return {
      refundId: `test_ref_${crypto.createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 16)}`,
    };
  }
  async lookup(_externalOrderId:string):Promise<GatewayStatus>{return {status:"PENDING"}}
}
export class ManualShippingProvider implements ShippingProvider {
  constructor(private policy: DeliveryPolicy & { configuredDelivery?: ConfiguredDelivery }) {}
  async rates(input: ManualDeliveryInput) { return getManualDeliveryRates(this.policy, input); }
  async createShipment(): Promise<never> {
    throw new AppError(422, "MANUAL_SHIPMENT_DETAILS_REQUIRED", "Enter the courier details in Orders to record a manual dispatch");
  }
  async verifyWebhook(): Promise<never> {
    throw new AppError(400, "MANUAL_SHIPMENT_NO_WEBHOOK", "Manual delivery updates are recorded by the administrator");
  }
}
export class DevelopmentShippingProvider implements ShippingProvider {
  async rates(input: {
    origin: string;
    destination: string;
    weightGrams: number;
    cod: boolean;
  }) {
    const zone =
        input.origin.slice(0, 2) === input.destination.slice(0, 2)
          ? "LOCAL"
          : "NATIONAL",
      base = zone === "LOCAL" ? 80 : 140,
      weight = Math.ceil(input.weightGrams / 500) * 25;
    return [
      {
        service: "STANDARD",
        label: "Standard delivery",
        amount: {
          amount: base + weight + (input.cod ? 40 : 0),
          currency: "INR",
        },
        etaDays: zone === "LOCAL" ? 2 : 5,
      },
      {
        service: "EXPRESS",
        label: "Express delivery",
        amount: { amount: base + weight + 180, currency: "INR" },
        etaDays: zone === "LOCAL" ? 1 : 2,
      },
    ];
  }
  async createShipment(input: {
    orderId: string;
    service: string;
    idempotencyKey: string;
  }) {
    if (process.env.NODE_ENV === "production")
      throw new AppError(
        503,
        "SHIPPING_NOT_CONFIGURED",
        "A live shipping provider must be configured",
      );
    return {
      shipmentId: `test_ship_${input.orderId}`,
      awb: `TEST${crypto.createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 10).toUpperCase()}`,
    };
  }
  async verifyWebhook(_raw: Buffer, _signature: string): Promise<never> {
    throw new AppError(
      400,
      "UNSUPPORTED_TEST_WEBHOOK",
      "Test provider does not accept tracking webhooks",
    );
  }
}

export class ShiprocketShippingProvider implements ShippingProvider {
  constructor(private credentials: { token: string; pickupPostcode: string; pickupLocation: string }, private request: FetchLike = fetch) {
    if (!credentials.token || !credentials.pickupPostcode || !credentials.pickupLocation) throw new AppError(503, "SHIPPING_NOT_CONFIGURED", "Shiprocket credentials are incomplete");
  }
  private get headers() { return { authorization: `Bearer ${this.credentials.token}`, "content-type": "application/json" }; }
  private async call(path: string, body?: unknown) {
    let response: Response;
    try {
      response = await this.request(`https://apiv2.shiprocket.in/v1/external${path}`, {
        method: body ? "POST" : "GET", headers: this.headers,
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new AppError(503, "SHIPPING_PROVIDER_UNAVAILABLE", "Shiprocket could not be reached. Try again shortly.");
    }
    if (!response.ok) {
      const retryable = response.status >= 500 || response.status === 429;
      const message = response.status === 401 || response.status === 403
        ? "Shiprocket rejected its API credentials. Check the courier integration."
        : "Shiprocket could not complete this request. Check the order in Shiprocket and retry.";
      throw new AppError(retryable ? 503 : 422, "SHIPPING_PROVIDER_ERROR", message, { status: response.status });
    }
    try {
      const data: unknown = await response.json();
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
      return data as Record<string, any>;
    } catch {
      throw new AppError(502, "INVALID_PROVIDER_RESPONSE", "Shiprocket returned an invalid response");
    }
  }
  private async recoverShipment(orderId: string) {
    const query = new URLSearchParams({ filter_by: "channel_order_id", filter: orderId, per_page: "10" });
    const response = await this.call(`/orders?${query}`);
    if (!Array.isArray(response.data)) return undefined;
    const orders = response.data.filter(order => String(order?.channel_order_id ?? "") === orderId);
    const shipments = orders.flatMap(order => Array.isArray(order.shipments) ? order.shipments : order.shipments ? [order.shipments] : []);
    if (shipments.length !== 1) return undefined;
    const shipmentId = String(shipments[0]?.id ?? "");
    return /^\d+$/.test(shipmentId) ? shipmentId : undefined;
  }
  async rates(input: { origin: string; destination: string; weightGrams: number; cod: boolean }) {
    const query = new URLSearchParams({ pickup_postcode: input.origin || this.credentials.pickupPostcode, delivery_postcode: input.destination, weight: String(Math.max(.001, input.weightGrams / 1000)), cod: input.cod ? "1" : "0" });
    const body = await this.call(`/courier/serviceability/?${query}`);
    const couriers: unknown = body.data?.available_courier_companies;
    if (!Array.isArray(couriers) || !couriers.length)
      throw new AppError(422, "PINCODE_NOT_SERVICEABLE", "No Shiprocket courier services this destination");
    const rates = couriers.flatMap(courier => {
      const id = Number(courier?.courier_company_id);
      const price = courier?.rate ?? courier?.freight_charge;
      const amount = typeof price === "number" || (typeof price === "string" && price.trim()) ? Number(price) : Number.NaN;
      if (!Number.isSafeInteger(id) || id < 1 || !Number.isFinite(amount) || amount < 0) return [];
      if (input.cod && [0, "0", false].includes(courier.cod)) return [];
      const eta = Number(courier.estimated_delivery_days);
      return [{ service: String(id), label: String(courier.courier_name || courier.courier_company_name || "Courier delivery"), amount: { amount: Math.round(amount * 100) / 100, currency: "INR" }, etaDays: Number.isInteger(eta) && eta > 0 ? eta : 5 }];
    }).slice(0, 10);
    if (!rates.length) throw new AppError(422, "PINCODE_NOT_SERVICEABLE", "No eligible Shiprocket courier services this destination");
    return rates;
  }
  async createShipment(input: Parameters<ShippingProvider["createShipment"]>[0] & {
    existingShipmentId?: string;
    reserveShipment?: () => Promise<string | undefined>;
    onShipmentCreated?: (shipmentId: string) => Promise<void>;
  }) {
    const courierId = Number(input.service);
    if (!Number.isSafeInteger(courierId) || courierId < 1)
      throw new AppError(422, "SHIPPING_SERVICE_INVALID", "The selected Shiprocket courier is invalid");
    let shipmentId = input.existingShipmentId;
    if (!shipmentId) {
      const address = input.shippingAddress;
      if (!address?.line1 || !address.city || !address.state || !address.postalCode || !address.name || !address.email || !address.phone || !input.items?.length)
        throw new AppError(422, "SHIPMENT_DETAILS_REQUIRED", "A complete shipping address and order items are required");
      if (!input.orderTotal || !Number.isFinite(input.orderTotal.amount) || input.orderTotal.amount < 0)
        throw new AppError(422, "SHIPMENT_TOTAL_REQUIRED", "The authoritative order total is required");
      const payload = {
        order_id: input.orderId, order_date: new Date().toISOString().slice(0, 16).replace("T", " "),
        pickup_location: this.credentials.pickupLocation,
        billing_customer_name: address.name, billing_address: address.line1, billing_address_2: address.line2 || "",
        billing_city: address.city, billing_pincode: address.postalCode, billing_state: address.state,
        billing_country: address.country === "IN" || !address.country ? "India" : address.country,
        billing_email: address.email, billing_phone: String(address.phone || "").replace(/^\+91/, ""),
        shipping_is_billing: true,
        order_items: input.items.map(item => ({ name: item.name, sku: item.sku, units: item.quantity, selling_price: item.price })),
        payment_method: address.cod ? "COD" : "Prepaid", sub_total: input.orderTotal.amount,
        length: 10, breadth: 10, height: 10, weight: Math.max(.1, Number(address.weightGrams || 500) / 1000),
      };
      shipmentId = await input.reserveShipment?.();
      if (!shipmentId) {
        try {
          const body = await this.call("/orders/create/adhoc", payload);
          shipmentId = String(body.shipment_id || "");
        } catch (error) {
          // Recover the exact merchant reference after a lost create response.
          shipmentId = await this.recoverShipment(input.orderId).catch(() => undefined);
          if (!shipmentId) throw error;
        }
      }
    }
    const shipmentNumber = Number(shipmentId);
    if (!Number.isSafeInteger(shipmentNumber) || shipmentNumber < 1)
      throw new AppError(502, "INVALID_PROVIDER_RESPONSE", "Shiprocket response did not contain a valid shipment ID");
    if (!input.existingShipmentId) await input.onShipmentCreated?.(shipmentId);

    // Shiprocket's order endpoint creates the shipment, but the selected
    // courier is only enforced when its ID is supplied to the AWB endpoint.
    const assignment = await this.call("/courier/assign/awb", { shipment_id: shipmentNumber, courier_id: courierId });
    const assignmentData = (assignment.response as any)?.data || assignment.data || assignment;
    const awb = String(assignmentData.awb_code || assignmentData.awb || "");
    if (!/^[a-z0-9][a-z0-9-]{0,79}$/i.test(awb))
      throw new AppError(502, "INVALID_PROVIDER_RESPONSE", "Shiprocket did not assign an AWB for the selected courier");
    return { shipmentId, awb, trackingUrl: `https://shiprocket.co/tracking/${encodeURIComponent(awb)}` };
  }
  async verifyWebhook(raw: Buffer, signature: string) {
    const expected = crypto.createHmac("sha256", this.credentials.token).update(raw).digest("hex"), a = Buffer.from(expected), b = Buffer.from(signature || "");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature is invalid");
    const payload = JSON.parse(raw.toString("utf8")) as any;
    return { eventId: String(payload.id || payload.awb || payload.awb_code), awb: String(payload.awb || payload.awb_code), status: String(payload.current_status || payload.status), occurredAt: new Date(payload.current_timestamp || Date.now()) };
  }
}
