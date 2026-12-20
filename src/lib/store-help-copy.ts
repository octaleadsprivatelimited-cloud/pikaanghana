import type { ContentPageCopy } from "./content-page";

export const storeHelpCopy = {
  about: {
    title: "About pikaanghana",
    body: "pikaanghana is a clothing store for everyday dressing. Explore kurtas, sarees, dresses, and coordinated sets by category in the shop.\n\nVisit a product page for available sizes, garment details, and delivery information. Contact the store if you need help choosing a size or finding a style.",
    seoTitle: "About pikaanghana",
    seoDescription: "Get to know pikaanghana and discover how to find garment details and sizing help.",
  },
  faq: {
    title: "Frequently asked questions",
    body: "How do I check a size?\nChoose a size on the product page to see if that option is available. The product page also shows the garment details the store has provided.\n\nWhen will my order arrive?\nCheck available delivery options for your PIN code. After ordering, use Track order for shipment updates.\n\nHow do I request a return?\nOpen the Returns section in your account to see eligible items and follow the current Shipping & Returns policy. Contact the store if you need help with your order.",
    seoTitle: "Frequently asked questions | pikaanghana",
    seoDescription: "Find answers about sizing, order tracking and return requests at pikaanghana.",
  },
} satisfies Record<string, ContentPageCopy>;

export function builtInHelpPage(slug: string) {
  return slug === "about" || slug === "faq" ? { slug, ...storeHelpCopy[slug] } : null;
}
