import { createFileRoute } from "@tanstack/react-router";
import { CheckoutPage } from "@/components/store/CommerceFlowPages";

export const Route = createFileRoute("/checkout")({
  validateSearch: (search): { backorder?: string } => ({ backorder: typeof search.backorder === "string" ? search.backorder : undefined }),
  component: CheckoutPage,
  head: () => ({ meta: [{ title: "Checkout | pikaanghana" }, { name: "robots", content: "noindex, nofollow" }] }),
});
