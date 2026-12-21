import type { ThemeCodeOptions } from "./theme-code-contract.js";

export type ThemeLink = { label: string; href: string };
export type ThemeMenu = ThemeLink & { groups: ThemeLinkGroup[] };
export type ThemeLinkGroup = { title: string; links: ThemeLink[] };
export type ThemeSlide = {
  image: string; mobileImage: string; alt: string; eyebrow: string; heading: string; body: string;
  link: ThemeLink | null;
};
export type ThemeBlockKind = "featured" | "arrivals" | "best-sellers" | "trending" | "collections" | "offers" |
  "brands" | "testimonials" | "reviews" | "video" | "rich-text" | "html" | "newsletter";
export type ThemeBlock = {
  id: string; kind: ThemeBlockKind; heading: string; body: string; media: string; caption: string;
  link: ThemeLink | null; selections: string[];
};
export type StoreTheme = {
  header: ThemeMenu[]; footer: ThemeLinkGroup[]; slides: ThemeSlide[]; sections: ThemeBlock[];
  replaceDefaultHome: boolean;
  code?: ThemeCodeOptions;
  design: {
    headings: "default" | "serif" | "sans";
    body: "default" | "sans" | "system";
    buttons: "default" | "square" | "round";
    density: "default" | "compact" | "spacious";
    product: "default" | "stacked";
    collections: "default" | "list";
    cart: "default" | "stacked";
    search: "default" | "compact";
    accent: string;
    background: string;
  };
};
export type StoreThemeWorkspace = { draft: StoreTheme; published: StoreTheme | null; revision: number; publishedAt: string | null };
export type ThemeMedia = { id: string; alt: string; url: string; thumbnailUrl: string; width: number; height: number; bytes: number };
export type ThemeReview = { id: string; rating: number; title: string | null; body: string; productId: string; productSlug: string; productName: string };

export const blankStoreTheme: StoreTheme = {
  header: [], footer: [], slides: [], sections: [], replaceDefaultHome: false,
  design: {
    headings: "default", body: "default", buttons: "default", density: "default",
    product: "default", collections: "default", cart: "default", search: "default", accent: "", background: "",
  },
};

const plainTags = new Set(["div", "p", "strong", "em", "b", "i", "ul", "ol", "li", "blockquote", "h3", "h4", "br", "hr"]);
const inlineTags = new Set(["strong", "em", "b", "i", "br"]);
const inlineParents = new Set(["p", "h3", "h4", "strong", "em", "b", "i"]);
const listTags = new Set(["ul", "ol"]);
export type ThemeHtmlNode = string | { tag: string; children: ThemeHtmlNode[] };

/** A deliberately small, attribute-free fragment language rendered as React nodes. */
export function parseThemeHtml(input: string): ThemeHtmlNode[] | null {
  const root: ThemeHtmlNode[] = [];
  const open: Array<{ tag: string; children: ThemeHtmlNode[] }> = [];
  const tokens = input.match(/<[^<>]*>|[^<>]+|[<>]/g) || [];
  if (tokens.length > 300) return null;
  for (const token of tokens) {
    const parent = open.at(-1);
    const current = parent?.children ?? root;
    if (!token.startsWith("<") && token !== ">") {
      if (parent && listTags.has(parent.tag) && token.trim()) return null;
      current.push(token);
      continue;
    }
    const match = /^<(\/?)([a-z][a-z0-9]*)(\s*\/?)>$/.exec(token);
    if (!match || !match[2] || !plainTags.has(match[2])) return null;
    const [, closing, tag, ending] = match;
    if (!closing) {
      if (parent && inlineParents.has(parent.tag) && !inlineTags.has(tag)) return null;
      if ((tag === "li") !== Boolean(parent && listTags.has(parent.tag))) return null;
    }
    if (tag === "br" || tag === "hr") {
      if (closing) return null;
      current.push({ tag, children: [] });
    } else if (closing) {
      if (ending?.trim() || open.at(-1)?.tag !== tag) return null;
      open.pop();
    } else {
      if (ending?.trim() || open.length === 8) return null;
      const node = { tag, children: [] };
      current.push(node);
      open.push(node);
    }
  }
  return open.length ? null : root;
}
