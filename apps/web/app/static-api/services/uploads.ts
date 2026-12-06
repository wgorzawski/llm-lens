import { fail, STATUS } from "../http";
import { toHex } from "../lib/crypto";
import { MAX_UPLOAD_BYTES } from "../constants";

// Port of apps/api/src/services/uploads.ts. There is no disk: an accepted image is
// stored in the demo state as a data: URL, which the app shows like an uploaded file.

type ImageKind = "png" | "jpg" | "webp" | "gif";

const EXT_KIND = { ".png": "png", ".jpg": "jpg", ".jpeg": "jpg", ".webp": "webp", ".gif": "gif" } as const satisfies Record<string, ImageKind>;
const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" } as const satisfies Record<ImageKind, string>;

const PNG_MAGIC_HEX = "89504e470d0a1a0a";
const JPG_MAGIC_HEX = "ffd8ff";
const HEX_CHARS_PER_BYTE = 2;
const GIF_MAGICS = ["GIF87a", "GIF89a"];
const RIFF = "RIFF";
const WEBP = "WEBP";
const WEBP_TAG_START = 8;
const WEBP_TAG_END = 12;
const GIF_MAGIC_LENGTH = 6;
const RIFF_LENGTH = 4;
const BYTE_CHUNK = 0x8000;

function startsWith(bytes: Uint8Array, magicHex: string): boolean {
  return toHex(bytes.subarray(0, magicHex.length / HEX_CHARS_PER_BYTE)) === magicHex;
}

function latin1(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

function sniff(bytes: Uint8Array): ImageKind | null {
  if (startsWith(bytes, PNG_MAGIC_HEX)) return "png";
  if (startsWith(bytes, JPG_MAGIC_HEX)) return "jpg";
  if (GIF_MAGICS.includes(latin1(bytes, 0, GIF_MAGIC_LENGTH))) return "gif";
  if (latin1(bytes, 0, RIFF_LENGTH) === RIFF && latin1(bytes, WEBP_TAG_START, WEBP_TAG_END) === WEBP) return "webp";
  return null;
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot < 0 ? "" : filename.slice(dot).toLowerCase();
}

function kindOf(filename: string): ImageKind | null {
  const ext = extensionOf(filename);
  return Object.prototype.hasOwnProperty.call(EXT_KIND, ext) ? EXT_KIND[ext as keyof typeof EXT_KIND] : null;
}

function toBase64(bytes: Uint8Array): string {
  const chunks = Array.from({ length: Math.ceil(bytes.length / BYTE_CHUNK) }, (_, i) =>
    String.fromCharCode(...bytes.subarray(i * BYTE_CHUNK, (i + 1) * BYTE_CHUNK)));
  return btoa(chunks.join(""));
}

/** The "file" field of a multipart body, as the API's request.file() reads it */
export function fileFromBody(body: unknown): File {
  const file = body instanceof FormData ? body.get("file") : null;
  if (!(file instanceof Blob)) fail(STATUS.badRequest, "No file provided");
  return file instanceof File ? file : new File([file], "upload");
}

/** Validates an uploaded image (extension allowlist, size, magic bytes) and returns it as a data: URL */
export async function imageToDataUrl(file: File): Promise<string> {
  const kind = kindOf(file.name);
  if (!kind) fail(STATUS.badRequest, "File type not allowed");
  if (file.size > MAX_UPLOAD_BYTES) fail(STATUS.payloadTooLarge, "File is too large");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (sniff(bytes) !== kind) fail(STATUS.badRequest, "File content doesn't match its type");
  return `data:${MIME[kind]};base64,${toBase64(bytes)}`;
}
