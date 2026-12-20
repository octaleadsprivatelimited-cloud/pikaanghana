import { createFileRoute } from "@tanstack/react-router";
import { InformationPage } from "@/components/store/InformationPage";
import { pageSeo } from "@/lib/seo";
export const Route = createFileRoute("/shipping-returns")({
  component: () => <InformationPage kind="shipping" />,
  head: () => pageSeo("/shipping-returns", "Shipping, Returns and Refund Policy | pikaanghana", "Read delivery charges, return request steps, approved refunds and COD reimbursements. Change-of-mind returns are not offered; consumer rights remain protected."),
});
