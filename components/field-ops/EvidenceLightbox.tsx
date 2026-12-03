"use client";

import { useEffect } from "react";
import { EVIDENCE_KIND_LABELS } from "@/lib/domain/checklist";
import type { DeviceVerification, EvidenceItem } from "@/lib/domain/types";

type Props = {
  items: EvidenceItem[];
  previews: Record<string, string>;
  devices: DeviceVerification[];
  activeId: string | null;
  onClose: () => void;
  onSelect: (id: string) => void;
};

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function EvidenceLightbox({
  items,
  previews,
  devices,
  activeId,
  onClose,
  onSelect,
}: Props) {
  const activeIndex = activeId ? items.findIndex((item) => item.id === activeId) : -1;
  const activeItem = activeIndex >= 0 ? items[activeIndex] : null;

  useEffect(() => {
    if (!activeItem) return;
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      } else if (event.key === "ArrowRight" && activeIndex < items.length - 1) {
        onSelect(items[activeIndex + 1].id);
      } else if (event.key === "ArrowLeft" && activeIndex > 0) {
        onSelect(items[activeIndex - 1].id);
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [activeItem, activeIndex, items, onClose, onSelect]);

  if (!activeItem) return null;

  const src = previews[activeItem.id] || activeItem.previewUrl || "";
  const linkedDevice = activeItem.deviceId
    ? devices.find((d) => d.id === activeItem.deviceId) ?? null
    : null;

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lightbox-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="lightbox-shell">
        <header className="lightbox-head">
          <div className="lightbox-head-meta">
            <span className="lightbox-kind">{EVIDENCE_KIND_LABELS[activeItem.kind]}</span>
            {linkedDevice && <span className="lightbox-device">{linkedDevice.code}</span>}
            {activeItem.isIllustrativeSample && (
              <span className="lightbox-sample-pill">ILLUSTRATIVE DEMO SPECIMEN</span>
            )}
          </div>
          <div className="lightbox-head-actions">
            <span className="lightbox-counter">
              {activeIndex + 1} / {items.length}
            </span>
            <button
              type="button"
              className="lightbox-close"
              onClick={onClose}
              aria-label="Close evidence preview"
            >
              Close ✕
            </button>
          </div>
        </header>

        <div className="lightbox-stage">
          <button
            type="button"
            className="lightbox-nav prev"
            disabled={activeIndex <= 0}
            onClick={() => onSelect(items[activeIndex - 1].id)}
            aria-label="Previous photo"
          >
            ←
          </button>
          <div className="lightbox-media">
            {src ? (
              <img src={src} alt={activeItem.caption || activeItem.name} />
            ) : (
              <div className="lightbox-missing">Image preview unavailable</div>
            )}
          </div>
          <button
            type="button"
            className="lightbox-nav next"
            disabled={activeIndex >= items.length - 1}
            onClick={() => onSelect(items[activeIndex + 1].id)}
            aria-label="Next photo"
          >
            →
          </button>
        </div>

        <footer className="lightbox-foot">
          <div>
            <strong id="lightbox-title">{activeItem.caption || activeItem.name}</strong>
            <span>
              {activeItem.name} · {formatBytes(activeItem.sizeBytes)}
              {activeItem.width && activeItem.height
                ? ` · ${activeItem.width}×${activeItem.height}px`
                : ""}
              {linkedDevice ? ` · ${linkedDevice.code} (${linkedDevice.zone})` : ""}
            </span>
          </div>
          <div className="lightbox-digest">
            <span>INTEGRITY DIGEST</span>
            <code>
              {activeItem.sha256 ? activeItem.sha256.slice(0, 16).toUpperCase() : "LOCAL-DRAFT"}
            </code>
          </div>
        </footer>
      </div>
    </div>
  );
}
