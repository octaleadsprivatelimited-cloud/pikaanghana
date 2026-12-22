import crypto from "node:crypto";
import path from "node:path";
import { link, mkdir, open, stat, unlink, writeFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { AppConfig } from "./config.js";
import { AppError } from "./errors.js";

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const generatedName = new RegExp(`^(?:${uuid}(?:-thumb)?\\.webp|landing-${uuid}\\.mp4|brand-${uuid}\\.png)$`, "i");
export const mediaRetentionPolicy = "retain-published" as const;
export type MediaStorageStatus = {
  provider: "local" | "s3";
  configured: boolean;
  uploadsEnabled: boolean;
  durable: boolean;
  connectivity: "not-tested";
  reason: "S3_CONFIGURATION_INCOMPLETE" | "EPHEMERAL_LOCAL_STORAGE" | null;
  retentionPolicy: typeof mediaRetentionPolicy;
};
export type MediaFile = { name: string; data: Buffer; contentType: "image/webp" | "image/png" | "video/mp4" };
export interface MediaStorage {
  readonly status: MediaStorageStatus;
  readonly publicBaseUrl: string;
  assertWritable(): void;
  publicUrl(name: string): string;
  ownedName(url: string): string | null;
  put(file: MediaFile): Promise<void>;
  exists(name: string): Promise<boolean>;
  readImage?(name: string, maxBytes: number): Promise<Buffer | null>;
  /** Only for fresh objects that have never reached a publication attempt. */
  discardUnpublished(name: string): Promise<void>;
}

const storageFailure = () => new AppError(503, "MEDIA_STORAGE_UNAVAILABLE", "Image storage is unavailable. Please try again or check the store's storage configuration.");
function assertName(name: string) {
  if (!generatedName.test(name)) throw new AppError(400, "MEDIA_KEY_INVALID", "The image storage key is invalid");
}
export function ownedMediaName(url: string, publicBaseUrl: string): string | null {
  try {
    const base = new URL(`${publicBaseUrl.replace(/\/+$/, "")}/`);
    const candidate = new URL(url, base.origin);
    if (candidate.origin !== base.origin || !candidate.pathname.startsWith(base.pathname)) return null;
    const name = decodeURIComponent(candidate.pathname.slice(base.pathname.length));
    return generatedName.test(name) ? name : null;
  } catch { return null; }
}

function validS3Configuration(config: AppConfig) {
  if (!config.S3_ACCESS_KEY?.trim() || !config.S3_SECRET_KEY?.trim() || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(config.S3_BUCKET || "")) return false;
  const prefix = config.S3_KEY_PREFIX?.trim() || "pikaanghana";
  if (prefix.length > 200 || !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(prefix)) return false;
  if (!/^[a-z0-9-]{1,64}$/.test(config.S3_REGION?.trim() || "us-east-1")) return false;
  try {
    const publicUrl = new URL(config.PUBLIC_UPLOAD_BASE_URL);
    if (publicUrl.protocol !== "https:" || publicUrl.username || publicUrl.password || publicUrl.search || publicUrl.hash) return false;
    if (config.S3_ENDPOINT?.trim()) {
      const endpoint = new URL(config.S3_ENDPOINT.trim());
      const localHttp = config.NODE_ENV !== "production" && endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
      if (endpoint.protocol !== "https:" && !localHttp || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/") return false;
    }
    return true;
  } catch { return false; }
}

/** Configuration-only status. Constructing a driver never probes an external service. */
export function createMediaStorage(config: AppConfig): MediaStorage {
  const provider = config.MEDIA_STORAGE_PROVIDER || "local";
  const ephemeral = provider === "local" && config.NODE_ENV === "production" && config.VERCEL === "1";
  const configured = provider === "local" || validS3Configuration(config);
  const status: MediaStorageStatus = {
    provider, configured, uploadsEnabled: configured && !ephemeral,
    durable: provider === "s3" && configured, connectivity: "not-tested",
    reason: ephemeral ? "EPHEMERAL_LOCAL_STORAGE" : configured ? null : "S3_CONFIGURATION_INCOMPLETE",
    retentionPolicy: mediaRetentionPolicy,
  };
  const publicBaseUrl = config.PUBLIC_UPLOAD_BASE_URL.replace(/\/+$/, "");
  const assertWritable = () => { if (!status.uploadsEnabled) throw storageFailure(); };
  const common = {
    status, publicBaseUrl, assertWritable,
    publicUrl(name: string) { assertName(name); return `${publicBaseUrl}/${name}`; },
    ownedName(url: string) { return ownedMediaName(url, publicBaseUrl); },
  };
  if (provider === "local") {
    const directory = path.resolve(config.UPLOAD_DIR);
    return {
      ...common,
      async put({ name, data }) {
        assertWritable(); assertName(name);
        const temporary = path.join(directory, `.${crypto.randomUUID()}.tmp`);
        try {
          await mkdir(directory, { recursive: true });
          await writeFile(temporary, data, { flag: "wx" });
          // Link publishes a complete immutable file without replacing an existing key.
          await link(temporary, path.join(directory, name));
        } catch { throw storageFailure(); }
        finally { await unlink(temporary).catch(() => undefined); }
      },
      async exists(name) {
        assertName(name);
        try { return (await stat(path.join(directory, name))).isFile(); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw storageFailure(); }
      },
      async readImage(name, maxBytes) {
        assertName(name);
        try {
          const file = await open(path.join(directory, name), "r");
          try {
            const { size } = await file.stat();
            if (size === 0 || size > maxBytes) return null;
            const bytes = Buffer.alloc(size);
            let offset = 0;
            while (offset < size) {
              const result = await file.read(bytes, offset, size - offset, offset);
              if (!result.bytesRead) return null;
              offset += result.bytesRead;
            }
            return bytes;
          } finally { await file.close(); }
        } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw storageFailure(); }
      },
      async discardUnpublished(name) {
        assertWritable(); assertName(name);
        try { await unlink(path.join(directory, name)); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw storageFailure(); }
      },
    };
  }
  // Explicit credentials prevent falling back to an unrelated machine/account's AWS identity.
  const client = configured ? new S3Client({
    region: config.S3_REGION?.trim() || "us-east-1", endpoint: config.S3_ENDPOINT?.trim() || undefined,
    forcePathStyle: true, maxAttempts: 2, ignoreConfiguredEndpointUrls: true,
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
    credentials: { accessKeyId: config.S3_ACCESS_KEY!, secretAccessKey: config.S3_SECRET_KEY!, ...(config.S3_SESSION_TOKEN?.trim() ? { sessionToken: config.S3_SESSION_TOKEN.trim() } : {}) },
  }) : null;
  const key = (name: string) => { assertName(name); return `${config.S3_KEY_PREFIX?.trim() || "pikaanghana"}/${name}`; };
  return {
    ...common,
    async put({ name, data, contentType }) {
      assertWritable();
      try { await client!.send(new PutObjectCommand({ Bucket: config.S3_BUCKET!, Key: key(name), Body: data,
        ContentType: contentType, CacheControl: "public, max-age=31536000, immutable", IfNoneMatch: "*" }), { abortSignal: AbortSignal.timeout(15_000) }); }
      catch { throw storageFailure(); }
    },
    async exists(name) {
      assertWritable();
      try { await client!.send(new HeadObjectCommand({ Bucket: config.S3_BUCKET!, Key: key(name) }), { abortSignal: AbortSignal.timeout(15_000) }); return true; }
      catch (error) { if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return false; throw storageFailure(); }
    },
    async readImage(name, maxBytes) {
      assertName(name);
      if (!client) return null;
      try {
        const response = await client.send(new GetObjectCommand({ Bucket: config.S3_BUCKET!, Key: key(name) }), { abortSignal: AbortSignal.timeout(5_000) });
        const stream = response.Body;
        if (!(stream instanceof Readable)) return null;
        if (!response.ContentLength || response.ContentLength > maxBytes) { stream.destroy(); return null; }
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const part of stream) {
          const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
          size += chunk.length;
          if (size > maxBytes) return null;
          chunks.push(chunk);
        }
        return size === response.ContentLength ? Buffer.concat(chunks, size) : null;
      } catch (error) { if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null; throw storageFailure(); }
    },
    async discardUnpublished(name) {
      assertWritable();
      try { await client!.send(new DeleteObjectCommand({ Bucket: config.S3_BUCKET!, Key: key(name) }), { abortSignal: AbortSignal.timeout(15_000) }); }
      catch { throw storageFailure(); }
    },
  };
}

/** Roll back only confirmed writes before their URLs can be published anywhere. */
export async function writeUnpublishedMedia(storage: MediaStorage, files: MediaFile[]) {
  storage.assertWritable();
  const written: string[] = [];
  try {
    for (const file of files) { await storage.put(file); written.push(file.name); }
  } catch (error) {
    await Promise.allSettled(written.map(name => storage.discardUnpublished(name)));
    throw error;
  }
}
