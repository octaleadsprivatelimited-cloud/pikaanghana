export type ContentBlock = { id: string; kind: "TEXT" | "IMAGE" | "LINK" | "QUOTE" | "VIDEO" | "YOUTUBE"; video?: string; autoplay?: boolean; muted?: boolean; heading: string; text: string; image: string; alt: string; href: string };
export type BlogDetails = { category: string; tags: string[]; excerpt: string; allowComments: boolean };
export type ContentLayout = { blocks?: ContentBlock[]; blog?: BlogDetails };
export type ContentHistoryPage = { versions: { revision: number; action: string; createdAt: string; wasPublished: boolean }[] };
export const contentBlockLabels = { TEXT: "Text section", IMAGE: "Image", VIDEO: "Upload video", YOUTUBE: "YouTube video", LINK: "Call to action", QUOTE: "Quote" } as const;
export const contentTemplates = {
  BLANK: { label: "Blank page", blocks: [] as ContentBlock["kind"][] },
  STORY: { label: "Brand story", blocks: ["TEXT", "IMAGE", "QUOTE"] as ContentBlock["kind"][] },
  CAMPAIGN: { label: "Campaign landing page", blocks: ["IMAGE", "TEXT", "LINK"] as ContentBlock["kind"][] },
  BLOG: { label: "Journal article", blocks: ["TEXT", "IMAGE"] as ContentBlock["kind"][] },
} as const;
export type ContentTemplate = keyof typeof contentTemplates;
export type BlogIndexPost = { slug: string; title: string; publishedAt: string; blog: BlogDetails };

export const landingUploadLimit = 5 * 1024 * 1024;
export const videoPath = /^\/uploads\/landing-[a-f0-9-]{36}\.mp4$/;
export function youtubeId(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    const host = url.hostname.replace(/^(www|m)\./, "");
    const id = host === "youtu.be" ? url.pathname.slice(1)
      : ["youtube.com", "youtube-nocookie.com"].includes(host)
        ? url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)\/?$/)?.[1]
        : null;
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}
