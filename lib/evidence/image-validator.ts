import type { EvidenceItem, EvidenceKind } from "../domain/types.ts";

export const MAX_EVIDENCE_BYTES = 12 * 1024 * 1024;
export const MAX_RECORD_EVIDENCE_BYTES = 40 * 1024 * 1024;
export const MAX_WORKSPACE_EVIDENCE_BYTES = 120 * 1024 * 1024;
export const MAX_EVIDENCE_PER_RECORD = 12;
export const MIN_IMAGE_DIMENSION = 32;
export const MAX_IMAGE_DIMENSION = 16384;
export const MAX_IMAGE_PIXELS = 64_000_000;

export const SUPPORTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type SupportedImageType = (typeof SUPPORTED_IMAGE_TYPES)[number];

export function validateEvidenceFile(
  file: Pick<File, "type" | "size">,
  currentBytes: number,
  currentCount = 0,
): string | null {
  if (!SUPPORTED_IMAGE_TYPES.includes(file.type as SupportedImageType)) {
    return "Use a JPEG, PNG, or WebP photo.";
  }
  if (!Number.isFinite(file.size) || file.size < 1 || file.size > MAX_EVIDENCE_BYTES) {
    return "Each photo must be 12 MB or smaller.";
  }
  if (currentBytes + file.size > MAX_RECORD_EVIDENCE_BYTES) {
    return "Keep the total evidence under 40 MB per work order.";
  }
  if (currentCount >= MAX_EVIDENCE_PER_RECORD) {
    return `Keep at most ${MAX_EVIDENCE_PER_RECORD} photos per work order.`;
  }
  return null;
}

export function detectImageSignature(bytes: Uint8Array): SupportedImageType | null {
  if (bytes.length < 12) return null;

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (pngMagic.every((b, idx) => bytes[idx] === b)) {
    return "image/png";
  }

  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff === "RIFF" && webp === "WEBP") {
    return "image/webp";
  }

  return null;
}

export function sanitizeFileName(raw: string): string {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, "_").trim();
  if (!cleaned) return "field-photo.jpg";
  return cleaned.slice(0, 140);
}

export function sanitizeCaption(raw: string): string {
  return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 300);
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const hashBuffer = await globalThis.crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }
  // Deterministic fallback when SubtleCrypto is unavailable in non-secure contexts
  const view = new Uint8Array(buffer);
  let acc1 = 0x811c9dc5;
  let acc2 = 0x9e3779b9;
  for (let i = 0; i < view.length; i += 1) {
    acc1 = Math.imul(acc1 ^ view[i], 0x01000193);
    acc2 = Math.imul(acc2 ^ (view[i] + i), 0x85ebca6b);
  }
  return `fallback-${(acc1 >>> 0).toString(16).padStart(8, "0")}${(acc2 >>> 0).toString(16).padStart(8, "0")}`;
}

export type ImageDecoder = (blob: Blob) => Promise<{ width: number; height: number }>;

export async function defaultBrowserImageDecoder(
  blob: Blob,
): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    try {
      return { width: bitmap.width, height: bitmap.height };
    } finally {
      bitmap.close();
    }
  }
  if (typeof Image !== "undefined" && typeof URL !== "undefined") {
    const url = URL.createObjectURL(blob);
    try {
      return await new Promise<{ width: number; height: number }>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => reject(new Error("Image could not be decoded by the browser."));
        img.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  throw new Error("No image decoder available in this environment.");
}

export type PrepareEvidenceResult =
  | { ok: true; item: EvidenceItem; blob: Blob }
  | { ok: false; error: string };

export async function validateAndPrepareEvidence(
  file: Pick<File, "name" | "type" | "size" | "arrayBuffer" | "slice"> & Partial<Blob>,
  options: {
    workOrderId: string;
    kind: EvidenceKind;
    deviceId: string | null;
    caption?: string;
    existingEvidence: readonly EvidenceItem[];
    workspaceTotalBytes?: number;
    decodeImage?: ImageDecoder;
    skipDecodeIfUnavailable?: boolean;
    now?: string;
  },
): Promise<PrepareEvidenceResult> {
  const currentBytes = options.existingEvidence.reduce((sum, item) => sum + item.sizeBytes, 0);
  const metaError = validateEvidenceFile(file, currentBytes, options.existingEvidence.length);
  if (metaError) {
    return { ok: false, error: metaError };
  }

  if (
    typeof options.workspaceTotalBytes === "number" &&
    options.workspaceTotalBytes + file.size > MAX_WORKSPACE_EVIDENCE_BYTES
  ) {
    return {
      ok: false,
      error: "Local browser evidence quota (120 MB across all work orders) would be exceeded. Remove unused photos or export and clear closed records.",
    };
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return { ok: false, error: "Could not read the selected image file." };
  }

  const bytes = new Uint8Array(buffer);
  const detectedType = detectImageSignature(bytes);
  if (!detectedType) {
    return {
      ok: false,
      error: "File contents are not a valid JPEG, PNG, or WebP image.",
    };
  }
  if (file.type && file.type !== detectedType) {
    return {
      ok: false,
      error: "File contents do not match the declared image format.",
    };
  }

  const sha256 = await computeSha256Hex(buffer);
  if (options.existingEvidence.some((existing) => existing.sha256 === sha256)) {
    return {
      ok: false,
      error: "Duplicate photo detected: this exact image is already attached to this work order.",
    };
  }

  const blob = file instanceof Blob ? file : new Blob([buffer], { type: detectedType });

  let width: number | null = null;
  let height: number | null = null;

  const hasDecoder =
    Boolean(options.decodeImage) ||
    typeof createImageBitmap === "function" ||
    typeof Image !== "undefined";

  if (hasDecoder) {
    try {
      const dims = await (options.decodeImage ?? defaultBrowserImageDecoder)(blob);
      if (
        !Number.isFinite(dims.width) ||
        !Number.isFinite(dims.height) ||
        dims.width < MIN_IMAGE_DIMENSION ||
        dims.height < MIN_IMAGE_DIMENSION
      ) {
        return {
          ok: false,
          error: `Image dimensions must be at least ${MIN_IMAGE_DIMENSION}×${MIN_IMAGE_DIMENSION} pixels.`,
        };
      }
      if (
        dims.width > MAX_IMAGE_DIMENSION ||
        dims.height > MAX_IMAGE_DIMENSION ||
        dims.width * dims.height > MAX_IMAGE_PIXELS
      ) {
        return {
          ok: false,
          error: "Image resolution exceeds safe browser limits (max 16,384 px side or 64 MP).",
        };
      }
      width = dims.width;
      height = dims.height;
    } catch {
      return {
        ok: false,
        error: "Image file appears corrupted or truncated and could not be decoded.",
      };
    }
  } else if (!options.skipDecodeIfUnavailable) {
    return {
      ok: false,
      error: "Image decoding could not be verified in this environment.",
    };
  }

  const id = globalThis.crypto?.randomUUID?.() ?? `ev-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const blobId = `blob-${id}`;
  const item: EvidenceItem = {
    id,
    workOrderId: options.workOrderId,
    name: sanitizeFileName(file.name),
    kind: options.kind,
    deviceId: options.deviceId,
    caption: sanitizeCaption(options.caption ?? ""),
    mediaType: detectedType,
    sizeBytes: bytes.byteLength,
    width,
    height,
    sha256,
    blobId,
    isIllustrativeSample: false,
    addedAt: options.now ?? new Date().toISOString(),
  };

  return { ok: true, item, blob };
}
