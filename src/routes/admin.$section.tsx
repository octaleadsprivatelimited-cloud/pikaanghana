import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { AdminPortal } from "@/components/portal/AdminPortal";

const sections = new Set(["overview", "products", "orders", "point-of-sale", "customers", "returns", "support", "inventory", "payments", "invoicing", "shipping", "marketing", "content", "landing-pages", "analytics", "integrations", "settings"]);

export const Route = createFileRoute("/admin/$section")({
  beforeLoad: ({ params }) => {
    if (params.section.toLowerCase() === "reviews") throw redirect({ to: "/admin", replace: true });
    if (!sections.has(params.section.toLowerCase())) throw notFound();
  },
  component: AdminPortal,
  head: ({ params }) => ({
    meta: [{ title: `${params.section.replaceAll("-", " ")} · Commerce admin` }],
  }),
});
