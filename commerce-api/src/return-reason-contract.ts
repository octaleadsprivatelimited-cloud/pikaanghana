export type ReturnReasonOption = { code: string; label: string; enabled: boolean };
export type ReturnReasonCatalog = { revision: number; reasons: ReturnReasonOption[] };

export const defaultReturnReasons: ReturnReasonOption[] = [
  { code: "DAMAGED", label: "Item arrived damaged", enabled: true },
  { code: "DEFECTIVE", label: "Item is defective", enabled: true },
  { code: "WRONG_ITEM", label: "Wrong item delivered", enabled: true },
  { code: "NOT_AS_DESCRIBED", label: "Item differs from its description", enabled: true },
  { code: "OTHER_ELIGIBLE_ISSUE", label: "Other issue covered by the return policy", enabled: true },
];
