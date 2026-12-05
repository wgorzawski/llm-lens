import crypto from "node:crypto";
import path from "node:path";
import { writeFile, unlink } from "node:fs/promises";
import type { MultipartFile } from "@fastify/multipart";

export const UPLOADS_DIR = path.resolve(process.env["UPLOADS_DIR"] ?? "./uploads");

type ImageKind = "png" | "jpg" | "webp" | "gif";
const EXT_KIND: Record<string, ImageKind> = { ".png": "png", ".jpg": "jpg", ".jpeg": "jpg", ".webp": "webp", ".gif": "gif" };

function sniff(buf: Buffer): ImageKind | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 6 && (buf.subarray(0, 6).toString("latin1") === "GIF87a" || buf.subarray(0, 6).toString("latin1") === "GIF89a")) return "gif";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

export type SaveResult = { ok: true; filename: string } | { ok: false; status: number; error: string };

/** Validates an uploaded image (extension allowlist, size, magic bytes) and stores it under a random name in `dir` */
export async function saveImageUpload(data: MultipartFile, dir: string): Promise<SaveResult> {
  const kind = EXT_KIND[path.extname(data.filename).toLowerCase()];
  if (!kind) return { ok: false, status: 400, error: "File type not allowed" };

  let buf: Buffer;
  try {
    buf = await data.toBuffer();
  } catch {
    return { ok: false, status: 413, error: "File is too large" };
  }
  if (data.file.truncated) return { ok: false, status: 413, error: "File is too large" };
  if (sniff(buf) !== kind) return { ok: false, status: 400, error: "File content doesn't match its type" };

  const filename = `${crypto.randomUUID()}.${kind === "jpg" ? path.extname(data.filename).toLowerCase().slice(1) : kind}`;
  await writeFile(path.join(dir, filename), buf);
  return { ok: true, filename };
}

/** Deletes a previously stored upload, only if it resolves inside `dir` */
export async function deleteUpload(url: string | null | undefined, dir: string): Promise<void> {
  if (!url) return;
  const target = path.resolve(dir, path.basename(url));
  if (!target.startsWith(path.resolve(dir) + path.sep)) return;
  await unlink(target).catch(() => null);
}
