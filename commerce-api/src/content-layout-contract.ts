export type ContentBlock = { id: string; kind: "TEXT" | "IMAGE" | "LINK" | "QUOTE"; heading: string; text: string; image: string; alt: string; href: string };
export type BlogDetails = { category: string; tags: string[]; excerpt: string; allowComments: boolean };
export type ContentLayout = { blocks?: ContentBlock[]; blog?: BlogDetails };
export type ContentHistoryPage = { versions: { revision: number; action: string; createdAt: string; wasPublished: boolean }[] };
export const contentBlockLabels = { TEXT: "Text section", IMAGE: "Image", LINK: "Call to action", QUOTE: "Quote" } as const;
export const contentTemplates = {
  BLANK: { label: "Blank page", blocks: [] as ContentBlock["kind"][] },
  STORY: { label: "Brand story", blocks: ["TEXT", "IMAGE", "QUOTE"] as ContentBlock["kind"][] },
  CAMPAIGN: { label: "Campaign landing page", blocks: ["IMAGE", "TEXT", "LINK"] as ContentBlock["kind"][] },
  BLOG: { label: "Journal article", blocks: ["TEXT", "IMAGE"] as ContentBlock["kind"][] },
} as const;
export type ContentTemplate = keyof typeof contentTemplates;
export type BlogIndexPost = { slug: string; title: string; publishedAt: string; blog: BlogDetails };
