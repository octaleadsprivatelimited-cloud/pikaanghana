import crypto from "node:crypto";
import sharp from "sharp";
import { AppError } from "./errors.js";
import type { StorefrontConfig } from "./storefront-config.js";
import { writeUnpublishedMedia, type MediaStorage } from "./media-storage.js";

export const brandingFields = { logo: "logoUrl", footer: "footerLogoUrl", favicon: "faviconUrl" } as const;
export type BrandingKind = keyof typeof brandingFields;
const ownedName = /^brand-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$/i;

export function brandingFileName(url: string, publicBaseUrl: string) {
  try {
    const base = new URL(`${publicBaseUrl.replace(/\/$/, "")}/`);
    const candidate = new URL(url, base.origin);
    if (candidate.origin !== base.origin || !candidate.pathname.startsWith(base.pathname)) return null;
    const name = decodeURIComponent(candidate.pathname.slice(base.pathname.length));
    return ownedName.test(name) ? name : null;
  } catch { return null; }
}

export async function assertBrandingAssetsExist(settings: StorefrontConfig, storage: MediaStorage, previouslyPublished: StorefrontConfig[] = []) {
  const publishedNames = new Set(previouslyPublished.flatMap(value => Object.values(brandingFields)
    .map(field => brandingFileName(value[field], storage.publicBaseUrl)).filter(Boolean)));
  for (const field of Object.values(brandingFields)) {
    const name = brandingFileName(settings[field], storage.publicBaseUrl);
    if (!name || publishedNames.has(name)) continue;
    if (!await storage.exists(name))
      throw new AppError(409, "BRANDING_ASSET_REPLACED", "An uploaded logo is unavailable. Reload settings before publishing");
  }
}

export function unusedBrandingAssets(previous: StorefrontConfig[], current: StorefrontConfig[], base: string) {
  const names = (settings: StorefrontConfig[]) => settings.flatMap(value =>
    Object.values(brandingFields).map(field => value[field]).filter(Boolean));
  const retained = new Set(names(current).map(url => brandingFileName(url, base)).filter(Boolean));
  return [...new Set(names(previous))].filter(url => {
    const name = brandingFileName(url, base);
    return name && !retained.has(name);
  });
}

export async function convertBrandingAsset(buffer: Buffer, kind: BrandingKind | "invoice", storage: MediaStorage) {
  storage.assertWritable();
  const name = `brand-${crypto.randomUUID()}.png`;
  try {
    const image = sharp(buffer, { limitInputPixels: 40_000_000, failOn: "warning" }).rotate();
    const metadata = await image.metadata();
    if (!metadata.width || !metadata.height || !["jpeg", "png", "webp", "avif", "heif"].includes(metadata.format || ""))
      throw new AppError(415, "IMAGE_CONTENT_INVALID", "Choose a supported logo image");
    const size = kind === "favicon" ? 256 : kind === "invoice" ? 384 : 1024;
    const output = await image.resize({ width: size, height: size,
      fit: kind === "favicon" ? "contain" : "inside", withoutEnlargement: kind !== "favicon",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    }).png({ compressionLevel: 9, ...(kind === "invoice" && { palette: true, colours: 128 }) }).toBuffer();
    await writeUnpublishedMedia(storage, [{ name, data: output, contentType: "image/png" }]);
    return storage.publicUrl(name);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(422, "IMAGE_PROCESSING_FAILED", "The logo could not be processed. Try a PNG, JPEG or WebP image");
  }
}
