export type NavDestination = {
  id: string;
  label: string;
  href?: string;
  count?: number;
  priority: number;
  group?: "primary" | "secondary";
};

export type WorkspaceSwitchAction = {
  label: string;
  href: string;
};

export type SecondaryHeaderAction = {
  id: string;
  label: string;
  active?: boolean;
  onClick: () => void;
};

/**
 * Pure priority-plus calculation: given measured item widths, container width,
 * gap, and the width of the "More" overflow trigger, returns how many leading
 * items fit cleanly without a single pixel of clipping.
 */
export function computeVisibleNavCount(params: {
  containerWidth: number;
  itemWidths: number[];
  moreButtonWidth: number;
  gapPx: number;
  safetyBufferPx?: number;
}): number {
  const { containerWidth, itemWidths, moreButtonWidth, gapPx, safetyBufferPx = 12 } = params;
  if (itemWidths.length === 0) return 0;
  const usable = Math.floor(containerWidth - safetyBufferPx);
  if (usable <= 0) return 0;

  // Check if every item fits without needing the More button at all
  const totalAllWidth =
    itemWidths.reduce((sum, w) => sum + w, 0) + Math.max(0, itemWidths.length - 1) * gapPx;
  if (totalAllWidth <= usable) {
    return itemWidths.length;
  }

  // Otherwise reserve space for the More button + 1 gap
  let used = moreButtonWidth;
  let visible = 0;
  for (let i = 0; i < itemWidths.length; i += 1) {
    const nextWidth = itemWidths[i] + gapPx;
    if (used + nextWidth <= usable) {
      used += nextWidth;
      visible += 1;
    } else {
      break;
    }
  }
  return visible;
}

export function getDisplayInitials(name: string): string {
  const parts = (name || "GTS").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "GT";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase();
}
