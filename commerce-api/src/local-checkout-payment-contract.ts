export const simulatedPaymentMethods = {
  local_upi: "UPI",
  local_card: "Card",
  local_netbanking: "Net banking",
  local_wallet: "Wallet",
} as const;
export type SimulatedPaymentMethod = keyof typeof simulatedPaymentMethods;
export const simulatedPaymentMethod = (input: string): SimulatedPaymentMethod | undefined => Object.hasOwn(simulatedPaymentMethods, input.toLowerCase()) ? input.toLowerCase() as SimulatedPaymentMethod : undefined;
export type FixtureInstrument = { id: string; method: SimulatedPaymentMethod; label: string };
export const fixtureInstruments: readonly FixtureInstrument[] = [
  { id: "upi_fixture", method: "local_upi", label: "Sample UPI profile" },
  { id: "card_debit_fixture", method: "local_card", label: "Sample debit card" },
  { id: "card_credit_fixture", method: "local_card", label: "Sample credit card" },
  { id: "bank_fixture", method: "local_netbanking", label: "Sample net-banking profile" },
  { id: "wallet_fixture", method: "local_wallet", label: "Sample wallet" },
];
export type FixturePaymentOrder = { id: string; number: string; status: string; method: SimulatedPaymentMethod; mode: "AUTO" | "MANUAL"; total: number; paid: boolean; paymentStatus: string };
