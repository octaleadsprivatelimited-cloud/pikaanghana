import { videoPath, youtubeId } from "./content-layout-contract.js";
import { z } from "zod";

export const safeContentLink = z.string().trim().max(300).regex(/^\/(?:[a-zA-Z0-9._~-]+\/?)*(?:#[a-zA-Z0-9_-]+)?$/)
  .refine(value => !value.includes(".."), "Choose a path on this store.");
const imagePath = z.string().trim().max(400).regex(/^\/(?:images|uploads)\/[-a-zA-Z0-9_/.]+\.(?:avif|webp|png|jpe?g)$/i)
  .refine(value => !value.includes(".."), "Choose a store media path.");
const contentBlock = z.object({
  id: z.uuid(),
  kind: z.enum(["TEXT", "IMAGE", "LINK", "QUOTE", "VIDEO", "YOUTUBE"]),
  video: z.string().trim().max(500).optional(),
  autoplay: z.boolean().optional(),
  muted: z.boolean().optional(),
  heading: z.string().trim().max(130),
  text: z.string().trim().max(2500),
  image: z.union([imagePath, z.literal("")]),
  alt: z.string().trim().max(160),
  href: z.union([safeContentLink, z.literal("")]),
}).strict().superRefine((block, ctx) => {
  if (block.kind === "VIDEO" && !videoPath.test(block.video ?? ""))
    ctx.addIssue({ code: "custom", path: ["video"], message: "Upload an MP4 video." });
  if (block.kind === "YOUTUBE" && !youtubeId(block.video ?? ""))
    ctx.addIssue({ code: "custom", path: ["video"], message: "Enter a YouTube video URL." });
  if (block.kind === "IMAGE" && (!block.image || !block.alt))
    ctx.addIssue({ code: "custom", path: ["image"], message: "An image and alternative text are required." });
  if (block.kind === "LINK" && (!block.heading || !block.href))
    ctx.addIssue({ code: "custom", path: ["href"], message: "Enter a link label and store path." });
  if ((block.kind === "TEXT" || block.kind === "QUOTE") && !block.text)
    ctx.addIssue({ code: "custom", path: ["text"], message: "Enter text for this section." });
});
const journalTerm = z.string().trim().toLowerCase().min(2).max(40).regex(/^[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+)*$/u);
export const blogFields = z.object({
  category: journalTerm, tags: z.array(journalTerm).max(12).refine(values => new Set(values).size === values.length, "Use each tag once."),
  excerpt: z.string().trim().min(8).max(300), allowComments: z.boolean(),
}).strict();
export const blocks = z.array(contentBlock).max(20).refine(values => new Set(values.map(row => row.id)).size === values.length, "Each content block needs a distinct identifier.");
export const contentHistoryQuery = z.object({ page: z.coerce.number().int().positive().max(500).default(1) }).strict();
export const restoreContentVersion = z.object({ revision: z.number().int().nonnegative(), sourceRevision: z.number().int().nonnegative(), copy: z.enum(["draft", "published"]).default("published") }).strict();
export const blogListingQuery = contentHistoryQuery.extend({ category: journalTerm.optional(), tag: journalTerm.optional() });
