export const SITE_PLAN_MAX_BYTES = 25 * 1024 * 1024;

export type SitePlanStatus = "pending" | "approved" | "superseded";

export type SitePlan = {
  id: string;
  organization_id: string;
  work_order_id: string;
  revision: string;
  file_name: string;
  media_type: string;
  byte_size: number;
  object_path: string;
  status: SitePlanStatus;
  uploaded_by: string;
  uploaded_at: string;
  approved_by: string | null;
  approved_at: string | null;
};

export function sitePlanExtension(mediaType: string): string | null {
  return ({
    "application/pdf": "pdf",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
  } as Record<string, string>)[mediaType] ?? null;
}

export async function validateSitePlanFile(file: Pick<File, "name" | "type" | "size" | "slice">): Promise<string | null> {
  const extension = sitePlanExtension(file.type);
  if (!extension) return "Use a PDF, JPEG, PNG, or WebP site plan.";
  if (file.size < 1 || file.size > SITE_PLAN_MAX_BYTES) return "Keep each site plan under 25 MB.";
  if (!file.name.trim() || file.name.length > 255 || /[\u0000-\u001f\u007f]/.test(file.name)) return "Choose a file with a valid name under 255 characters.";

  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const valid = extension === "pdf"
    ? bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d
    : extension === "jpg"
      ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : extension === "png"
        ? [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)
        : String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";

  return valid ? null : "The file contents do not match the selected plan format.";
}
