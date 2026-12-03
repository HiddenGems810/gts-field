"use client";

import { useState } from "react";
import CloseoutDocument from "@/components/field-ops/CloseoutDocument";
import EvidenceLightbox from "@/components/field-ops/EvidenceLightbox";
import ManagerReviewDesk from "@/components/field-ops/ManagerReviewDesk";
import TechnicianWorkspace from "@/components/field-ops/TechnicianWorkspace";
import type { EvidenceItem, EvidenceKind, FieldRecord, WorkOrder } from "@/lib/domain/types";
import type { OsRole } from "@/lib/os/types";

type SubTab = "field" | "review" | "closeout";

type Props = {
  workOrders: WorkOrder[];
  recordsByOrderId: Record<string, FieldRecord>;
  selectedOrderId: string;
  previews: Record<string, string>;
  activeRole: OsRole;
  busy: boolean;
  notice: string;
  removedPhoto: { item: EvidenceItem; index: number } | null;
  onSelectOrder: (orderId: string) => void;
  onToggleCheck: (orderId: string, checkId: string) => Promise<void>;
  onToggleDevice: (orderId: string, deviceId: string, noteOverride?: string) => Promise<void>;
  onUpdateNote: (orderId: string, note: string) => Promise<void>;
  onAddPhotos: (
    orderId: string,
    files: File[],
    kind: EvidenceKind,
    deviceId: string | null,
  ) => Promise<void>;
  onUpdatePhotoCaption: (orderId: string, photoId: string, caption: string) => Promise<void>;
  onRemovePhoto: (orderId: string, photoId: string) => Promise<void>;
  onUndoRemovePhoto: (orderId: string) => Promise<void>;
  onSubmitForReview: (orderId: string) => Promise<void>;
  onApprove: (orderId: string) => Promise<void>;
  onRequestCorrection: (
    orderId: string,
    note: string,
    targetDeviceIds: string[],
    targetCheckIds: string[],
  ) => Promise<boolean>;
  onGenerateCloseout: (orderId: string) => Promise<void>;
};

export default function FieldBridgeView({
  workOrders,
  recordsByOrderId,
  selectedOrderId,
  previews,
  activeRole,
  busy,
  notice,
  removedPhoto,
  onSelectOrder,
  onToggleCheck,
  onToggleDevice,
  onUpdateNote,
  onAddPhotos,
  onUpdatePhotoCaption,
  onRemovePhoto,
  onUndoRemovePhoto,
  onSubmitForReview,
  onApprove,
  onRequestCorrection,
  onGenerateCloseout,
}: Props) {
  const [subTab, setSubTab] = useState<SubTab>(
    activeRole === "project_manager" ? "review" : "field",
  );
  const [step, setStep] = useState(0);
  const [lightboxPhotoId, setLightboxPhotoId] = useState<string | null>(null);

  const activeOrder =
    workOrders.find((w) => w.id === selectedOrderId) ?? workOrders[0];
  const record = activeOrder ? recordsByOrderId[activeOrder.id] : undefined;

  if (!activeOrder || !record) {
    return <p className="os-empty-note">No work order available in Field Bridge.</p>;
  }

  return (
    <div className="os-stack">
      <div className="os-field-subbar">
        <div className="os-subtabs" role="tablist" aria-label="Field execution stages">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "field"}
            className={subTab === "field" ? "is-active" : ""}
            onClick={() => setSubTab("field")}
          >
            Technician Install
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "review"}
            className={subTab === "review" ? "is-active" : ""}
            onClick={() => setSubTab("review")}
          >
            PM Operational Review
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "closeout"}
            className={subTab === "closeout" ? "is-active" : ""}
            onClick={() => setSubTab("closeout")}
          >
            Digital Closeout Record
          </button>
        </div>
        <span className="os-mono-count">
          APPROVAL HERE UNLOCKS MILESTONE BILLING REVIEW IN FINANCE
        </span>
      </div>

      {subTab === "field" && (
        <TechnicianWorkspace
          workOrders={workOrders}
          activeOrder={activeOrder}
          record={record}
          previews={previews}
          step={step}
          setStep={setStep}
          saveLabel="Synced to GTS Field + GTS OS IndexedDB"
          notice={notice}
          removedPhoto={removedPhoto}
          busy={busy}
          onSelectOrder={onSelectOrder}
          onToggleCheck={(checkId) => void onToggleCheck(activeOrder.id, checkId)}
          onToggleDevice={(deviceId, noteOverride) =>
            void onToggleDevice(activeOrder.id, deviceId, noteOverride)
          }
          onUpdateNote={(note) => void onUpdateNote(activeOrder.id, note)}
          onAddPhotos={(files, kind, deviceId) =>
            onAddPhotos(activeOrder.id, files, kind, deviceId)
          }
          onUpdatePhotoCaption={(photoId, caption) =>
            void onUpdatePhotoCaption(activeOrder.id, photoId, caption)
          }
          onRemovePhoto={(photoId) => void onRemovePhoto(activeOrder.id, photoId)}
          onUndoRemovePhoto={() => void onUndoRemovePhoto(activeOrder.id)}
          onEnlargePhoto={(photoId) => setLightboxPhotoId(photoId)}
          onSubmitForReview={() => onSubmitForReview(activeOrder.id)}
          onOpenReview={() => setSubTab("review")}
          onOpenCloseout={() => setSubTab("closeout")}
        />
      )}

      {subTab === "review" && (
        <ManagerReviewDesk
          workOrders={workOrders}
          recordsByOrderId={recordsByOrderId}
          selectedOrderId={activeOrder.id}
          previews={previews}
          busy={busy}
          notice={notice}
          onSelectOrder={onSelectOrder}
          onEnlargePhoto={(photoId) => setLightboxPhotoId(photoId)}
          onApprove={onApprove}
          onRequestCorrection={onRequestCorrection}
          onOpenCloseout={(id) => {
            onSelectOrder(id);
            setSubTab("closeout");
          }}
          onOpenField={(id) => {
            onSelectOrder(id);
            setSubTab("field");
          }}
        />
      )}

      {subTab === "closeout" && (
        <CloseoutDocument
          workOrders={workOrders}
          activeOrder={activeOrder}
          record={record}
          previews={previews}
          busy={busy}
          onSelectOrder={onSelectOrder}
          onGenerateCloseout={onGenerateCloseout}
          onOpenReview={() => setSubTab("review")}
          onOpenWorkspace={() => setSubTab("field")}
        />
      )}

      <EvidenceLightbox
        items={record.evidence}
        previews={previews}
        devices={record.devices}
        activeId={lightboxPhotoId}
        onClose={() => setLightboxPhotoId(null)}
        onSelect={(id) => setLightboxPhotoId(id)}
      />
    </div>
  );
}
