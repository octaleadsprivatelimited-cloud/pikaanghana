import type { CodReimbursementSummary } from "../RecordedCodReimbursement";
import type { FulfillmentTotals, OrderHistoryEvent, OrderShipmentDetails } from "../../store/OrderTrackingDetails";

export type CustomerOrderLine = {
  variantId: string;
  name: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  tax: number;
};

export type CustomerOrder = {
  estimatedDelivery?: { earliest: string; latest: string } | null;
  id: string;
  number: string;
  status: string;
  customerNote?: string | null;
  canCancel?: boolean;
  returnEligibility?: { eligible: boolean; remainingItems: Array<{ variantId: string; quantity: number }>; reason: string | null; throughDate?: string | null; needsReview?: boolean };
  lines: CustomerOrderLine[];
  total: number;
  subtotal?: number;
  tax?: number;
  shipping?: number;
  discount?: number;
  currency?: string;
  manualReimbursement?: CodReimbursementSummary | null;
  payment?: {
    currency?: string;
    provider?: string;
    status?: string;
    refundedAmount?: number;
  } | null;
  shippingSelection?: {
    pickup?: { label: string; address: string; hours: string };
    label?: string;
    etaDays?: number;
    chargedAmount?: number;
  } | null;
  shipment?: OrderShipmentDetails | null;
  parcels?: OrderShipmentDetails[];
  fulfillment?: FulfillmentTotals;
  history?: OrderHistoryEvent[];
  createdAt: string;
};

export type CustomerReturnStatus =
  | "REQUESTED"
  | "APPROVED"
  | "REJECTED"
  | "RECEIVED"
  | "REFUNDED"
  | "COMPLETED";

export type CustomerReturn = {
  id: string;
  orderId: string;
  reason: string;
  reasonCode?: string;
  reasonLabel?: string;
  notes?: string | null;
  status: CustomerReturnStatus;
  reimbursement?: { method: "MANUAL_COD"; eligibleAmount: number; amount: number; remainingAmount: number; currency: string; status: "PARTIAL" | "RECORDED"; recordedAt: string } | null;
  createdAt: string;
  updatedAt: string;
  exchange?: ExchangeSummary | null;
  pickup?: { status: "SCHEDULED" | "COLLECTED" | "CANCELLED"; courier: string; trackingNumber: string; trackingUrl?: string; updatedAt: string } | null;
  photos?: Array<{ id: string; createdAt: string }>;
  refund?: { status: string; amount: number; createdAt: string } | null;
  items: Array<{
    id: string;
    variantId: string;
    name: string;
    sku: string;
    quantity: number;
    condition?: string | null;
  }>;
};

export type ExchangeSummary = {
  status: string;
  name: string;
  sku: string;
  quantity: number;
  currency: string;
  originalValueMinor: number | null;
  replacementValueMinor: number | null;
  differenceMinor: number | null;
  courier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  updatedAt?: string;
  externalReference?: string | null;
  shippingCostMinor?: number | null;
};

export type SupportPriority = "LOW" | "NORMAL" | "HIGH";
export type SupportStatus = "OPEN" | "WAITING_CUSTOMER" | "RESOLVED" | "CLOSED";

export type CustomerSupportTicket = {
  id: string;
  number: string;
  subject: string;
  priority: SupportPriority;
  status: SupportStatus;
  createdAt: string;
  updatedAt: string;
  satisfaction?: number | null;
  category?: "GENERAL" | "ORDER" | "PAYMENT" | "RETURN" | "COMPLAINT";
  orderId?: string;
  escalatedAt?: string;
  messages: Array<{
    id: string;
    body: string;
    createdAt: string;
  }>;
};
