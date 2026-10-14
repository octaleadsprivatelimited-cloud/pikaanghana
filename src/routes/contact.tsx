import { createFileRoute } from "@tanstack/react-router";
import { InformationPage } from "@/components/store/InformationPage";
import { pageSeo } from "@/lib/seo";
export const Route = createFileRoute("/contact")({
  component: () => <InformationPage kind="contact" />,
  head: () => pageSeo("/contact", "Contact pikaanghana | Order & Product Support", "Contact pikaanghana for help with orders, delivery, product questions, payment issues and customer support."),
});
