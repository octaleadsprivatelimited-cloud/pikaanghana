import { z } from "zod";
import sharp from "sharp";
import { AppError } from "./errors.js";
import { mobileNumber } from "./schemas.js";

export const customerProfileSchema = z.object({
  name: z.string().trim().min(2).max(100).refine(value => !/[\x00-\x1f\x7f]/.test(value), "Enter a name without control characters").optional(),
  contactMobile: mobileNumber.nullable().optional(),
  contactEmail: z.string().trim().toLowerCase().pipe(z.email().max(254)).nullable().optional(),
  marketingConsent: z.boolean().optional(),
  newsletterSubscribed: z.boolean().optional(),
  smsMarketingConsent: z.boolean().optional(),
  profileImage: z.string().max(700_000).regex(/^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/).nullable().optional(),
}).strict().refine(value => Object.keys(value).length > 0, "Provide a profile or preference change");

export type CustomerProfileUpdate = z.infer<typeof customerProfileSchema>;

export function customerProfileDto(user: {
  name: string;
  email: string | null;
  contactMobile?: string | null;
  contactEmail?: string | null;
  marketingConsent?: boolean;
  marketingConsentUpdatedAt?: Date | string | null;
  smsMarketingConsent?: boolean;
  smsMarketingConsentUpdatedAt?: Date | string | null;
  profileImage?: string | null;
  newsletterSubscribed?: boolean | null;
}) {
  return {
    name: user.name,
    email: user.email,
    contactMobile: user.contactMobile ?? null,
    contactEmail: user.contactEmail ?? null,
    marketingConsent: Boolean(user.marketingConsent),
    marketingConsentUpdatedAt: user.marketingConsentUpdatedAt ?? null,
    smsMarketingConsent: Boolean(user.smsMarketingConsent),
    smsMarketingConsentUpdatedAt: user.smsMarketingConsentUpdatedAt ?? null,
    profileImage: user.profileImage ?? null,
    newsletterSubscribed: user.newsletterSubscribed ?? null,
  };
}

/** Decode and re-encode private profile images, stripping metadata and any trailing content. */
export async function normalizedProfileImage(input: string) {
  const [descriptor, data] = input.split(",", 2);
  try {
    const image = sharp(Buffer.from(data!, "base64"), { limitInputPixels: 4_000_000, failOn: "error" });
    const { format, pages } = await image.metadata();
    if (!format || descriptor !== `data:image/${format};base64` || (pages ?? 1) > 1)
      throw new Error("Unexpected image format");
    const bytes = await image.rotate().resize(256, 256, { fit: "cover" }).webp({ quality: 78 }).toBuffer();
    return "data:image/webp;base64," + bytes.toString("base64");
  } catch {
    throw new AppError(422, "PROFILE_IMAGE_INVALID", "Upload a readable JPEG, PNG or WebP image no larger than 4 megapixels.");
  }
}
