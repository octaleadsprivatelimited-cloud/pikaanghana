import crypto from "node:crypto";
import multer from "multer";
import sharp, { type Metadata, type Sharp } from "sharp";
import type express from "express";
import { AppError } from "./errors.js";
import { writeUnpublishedMedia, type MediaStorage } from "./media-storage.js";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_INPUT_PIXELS = 40_000_000;
const PRODUCT_IMAGE_MAX_EDGE = 1_600;
const PRODUCT_THUMBNAIL_EDGE = 480;
const acceptedMimeTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/heic",
  "image/heif",
]);
const acceptedFormats = new Set(["jpeg", "png", "webp", "avif", "heif"]);

const parser = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
    fields: 5,
    parts: 6,
  },
  fileFilter: (_req, file, done) =>
    acceptedMimeTypes.has(file.mimetype)
      ? done(null, true)
      : done(
          new AppError(
            415,
            "IMAGE_TYPE_NOT_SUPPORTED",
            "Upload a JPEG, PNG, WebP, AVIF or HEIC image",
          ),
        ),
}).single("image");

export const productImageUpload: express.RequestHandler = (req, res, next) =>
  parser(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError)
      return next(
        new AppError(
          error.code === "LIMIT_FILE_SIZE" ? 413 : 400,
          error.code === "LIMIT_FILE_SIZE"
            ? "IMAGE_TOO_LARGE"
            : "UPLOAD_INVALID",
          error.code === "LIMIT_FILE_SIZE"
            ? "Image must be 10 MB or smaller"
            : "The image upload is invalid",
        ),
      );
    return next(error);
  });

async function readMetadata(image: Sharp): Promise<Metadata> {
  try {
    return await image.metadata();
  } catch {
    throw new AppError(
      415,
      "IMAGE_CONTENT_INVALID",
      "The uploaded file is not a supported image",
    );
  }
}

export async function normalizeHeroImage(buffer: Buffer) {
  if (!buffer.length) throw new AppError(415, "HERO_IMAGE_INVALID", "Choose a supported still image.");
  const image = sharp(buffer, {
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: "warning",
    sequentialRead: true,
  }).rotate();
  const metadata = await readMetadata(image);
  if (!metadata.width || !metadata.height || !metadata.format || !acceptedFormats.has(metadata.format) || (metadata.pages ?? 1) > 1)
    throw new AppError(415, "HERO_IMAGE_INVALID", "Choose a supported still image.");
  let optimized: Buffer;
  try {
    optimized = await image.resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 78, effort: 4, smartSubsample: true, preset: "picture" }).toBuffer();
  } catch {
    throw new AppError(422, "IMAGE_PROCESSING_FAILED", "The hero image could not be processed. Try uploading a different image.");
  }
  if (optimized.length > 2 * 1024 * 1024)
    throw new AppError(413, "HERO_IMAGE_TOO_LARGE", "The optimized hero image is too large. Try a smaller image.");
  return new Uint8Array(optimized);
}

export async function convertProductImage(
  buffer: Buffer,
  storage: MediaStorage,
) {
  storage.assertWritable();
  const id = crypto.randomUUID();
  const mainName = `${id}.webp`;
  const thumbName = `${id}-thumb.webp`;
  try {
    const image = sharp(buffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: "warning",
      sequentialRead: true,
    }).rotate();
    const metadata = await readMetadata(image);
    if (
      !metadata.width ||
      !metadata.height ||
      !metadata.format ||
      !acceptedFormats.has(metadata.format)
    )
      throw new AppError(
        415,
        "IMAGE_CONTENT_INVALID",
        "The uploaded file is not a supported image",
      );

    // Sharp strips EXIF/IPTC metadata by default. Capping the long edge and using
    // a picture-tuned WebP encoding keeps catalog images small without upscaling.
    const main = await image
      .clone()
      .resize({
        width: PRODUCT_IMAGE_MAX_EDGE,
        height: PRODUCT_IMAGE_MAX_EDGE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({
        quality: 78,
        alphaQuality: 80,
        effort: 5,
        smartSubsample: true,
        preset: "picture",
      })
      .toBuffer({ resolveWithObject: true });
    const thumbnail = await image
      .clone()
      .resize({
        width: PRODUCT_THUMBNAIL_EDGE,
        height: PRODUCT_THUMBNAIL_EDGE,
        fit: "cover",
        position: "attention",
        withoutEnlargement: true,
      })
      .webp({
        quality: 72,
        alphaQuality: 76,
        effort: 5,
        smartSubsample: true,
        preset: "picture",
      })
      .toBuffer({ resolveWithObject: true });

    await writeUnpublishedMedia(storage, [
      { name: mainName, data: main.data, contentType: "image/webp" },
      { name: thumbName, data: thumbnail.data, contentType: "image/webp" },
    ]);
    return {
      url: storage.publicUrl(mainName),
      thumbnailUrl: storage.publicUrl(thumbName),
      width: main.info.width,
      height: main.info.height,
      bytes: main.info.size,
      format: "webp" as const,
      thumbnail: {
        width: thumbnail.info.width,
        height: thumbnail.info.height,
        bytes: thumbnail.info.size,
      },
      original: {
        width: metadata.width,
        height: metadata.height,
        format: metadata.format,
        bytes: buffer.length,
      },
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      422,
      "IMAGE_PROCESSING_FAILED",
      "The image could not be processed. Try exporting it again or upload another file",
    );
  }
}
