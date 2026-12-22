import { randomUUID } from "node:crypto";
import type express from "express";
import multer from "multer";
import { authorize } from "./security.js";
import { AppError } from "./errors.js";
import { normalizeHeroImage } from "./image-upload.js";
import { isReviewVideo } from "./review-media.js";
import type { MediaStorage } from "./media-storage.js";
import { landingUploadLimit } from "./content-layout-contract.js";

const parse = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: landingUploadLimit + 1, files: 1, fields: 0, parts: 2 },
}).single("file");

export function registerLandingMedia(app: express.Express, { auth, mediaStorage, uploadLimit }: {
  auth: express.RequestHandler; mediaStorage: MediaStorage; uploadLimit: express.RequestHandler;
}) {
  app.post("/api/v1/admin/content/media", auth, authorize("content:read", "content:update"), uploadLimit,
    (req, res, next) => {
      mediaStorage.assertWritable();
      parse(req, res, error => {
        if (error?.code === "LIMIT_FILE_SIZE" || (req.file?.size ?? 0) > landingUploadLimit)
          return next(new AppError(413, "MEDIA_TOO_LARGE", "Choose a file of 5 MB or less."));
        if (error || !req.file?.size)
          return next(new AppError(400, "MEDIA_REQUIRED", "Choose one image or video."));
        next();
      });
    },
    async (req, res) => {
      const file = req.file!;
      const video = file.mimetype === "video/mp4";
      if (video ? !isReviewVideo(file.buffer) : !["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.mimetype))
        throw new AppError(415, "MEDIA_UNSUPPORTED", "Choose a JPEG, PNG, WebP, AVIF or playable MP4.");
      const name = video ? `landing-${randomUUID()}.mp4` : `${randomUUID()}.webp`;
      await mediaStorage.put({ name, data: video ? file.buffer : Buffer.from(await normalizeHeroImage(file.buffer)),
        contentType: video ? "video/mp4" : "image/webp" });
      res.status(201).json({ success: true, data: { path: "/uploads/" + name } });
    });
}
