import type { ChecklistDefinition, EvidenceKind, RecordPhase } from "./types.ts";

export const CHECKLIST: ChecklistDefinition[] = [
  {
    id: "coverage",
    group: "Placement",
    title: "Confirm camera coverage against the approved plan",
    detail: "Check every entry, circulation path and perimeter line for a clear view.",
    requiredForApproval: true,
  },
  {
    id: "mounting",
    group: "Placement",
    title: "Secure mounts and seal all cable entries",
    detail: "Verify hardware, weather seals and strain relief at each installed position.",
    requiredForApproval: true,
  },
  {
    id: "labels",
    group: "Infrastructure",
    title: "Label camera runs at the device and head-end",
    detail: "Match field labels to the rack schedule and patch-panel port.",
    requiredForApproval: true,
  },
  {
    id: "recording",
    group: "Commissioning",
    title: "Verify live view and recording in the video platform",
    detail: "Confirm each stream is named, recording and available to the control desk.",
    requiredForApproval: true,
  },
  {
    id: "handoff",
    group: "Commissioning",
    title: "Test remote view and confirm operator handoff",
    detail: "Check the approved viewing path with the site contact before leaving.",
    requiredForApproval: true,
  },
];

export const PHASE_LABELS: Record<RecordPhase, string> = {
  work: "In progress",
  submitted: "Ready for review",
  "changes-requested": "Needs correction",
  approved: "Approved",
  closed: "Closed out",
};

export const EVIDENCE_KIND_LABELS: Record<EvidenceKind, string> = {
  coverage: "Coverage view",
  device: "Installed device",
  verification: "VMS verification",
  rack: "Head-end / rack",
};
