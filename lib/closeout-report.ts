import { CHECKLIST, type EvidenceItem } from "./field-state.ts";

export type CloseoutReportInput = {
  workOrderCode: string;
  siteName: string;
  siteLocation: string;
  scope: string;
  recordId: string;
  technicianName: string;
  reviewerName: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  closedAt: string | null;
  checked: string[];
  fieldNote: string;
  managerNote: string;
  sitePlanLabel: string;
  evidence: EvidenceItem[];
  origin: string;
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatDate(value: string | null): string {
  if (!value) return "Not recorded";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function formatKind(kind: string): string {
  if (kind === "device") return "Installed Device";
  if (kind === "coverage") return "Camera Coverage";
  if (kind === "verification") return "Verification";
  return kind;
}

export function buildCloseoutReportHtml(input: CloseoutReportInput): string {
  const safeCode = escapeHtml(input.workOrderCode || "GTS-FIELD");
  const safeSite = escapeHtml(input.siteName || "Project Site");
  const safeLocation = escapeHtml(input.siteLocation || "Not recorded");
  const safeScope = escapeHtml(input.scope || "Not recorded");
  const safeTech = escapeHtml(input.technicianName || "Assigned Technician");
  const safeReviewer = escapeHtml(input.reviewerName || "Project Manager");
  const safeNote = escapeHtml(input.fieldNote.trim() || "No field note recorded.");
  const safeManagerNote = input.managerNote.trim() ? escapeHtml(input.managerNote.trim()) : "";
  const safePlan = escapeHtml(input.sitePlanLabel || "No site plan required");
  const safeRecordId = escapeHtml(input.recordId.slice(0, 8).toUpperCase());
  const logoSrc = `${escapeHtml(input.origin)}/brand/gts-field-wordmark.png`;

  const checklistRows = CHECKLIST.map((item, idx) => {
    const passed = input.checked.includes(item.id);
    return `
      <tr>
        <td class="num">${String(idx + 1).padStart(2, "0")}</td>
        <td>
          <strong>${escapeHtml(item.title)}</strong>
          <div class="sub">${escapeHtml(item.detail)}</div>
        </td>
        <td class="cat">${escapeHtml(item.group)}</td>
        <td class="status ${passed ? "pass" : "miss"}">${passed ? "VERIFIED" : "INCOMPLETE"}</td>
      </tr>
    `;
  }).join("");

  const evidenceCards = input.evidence.length
    ? input.evidence
        .map((item) => {
          const safeCaption = escapeHtml(item.caption || item.name);
          const safeKind = escapeHtml(formatKind(item.kind));
          const safeUrl = item.imageUrl && /^https?:\/\//i.test(item.imageUrl) ? escapeHtml(item.imageUrl) : "";
          return `
            <figure class="photo-card">
              ${
                safeUrl
                  ? `<div class="photo-frame"><img src="${safeUrl}" alt="${safeCaption}" /></div>`
                  : `<div class="photo-frame placeholder"><span>Photo stored in private archive</span></div>`
              }
              <figcaption>
                <span class="photo-kind">${safeKind}</span>
                <strong>${safeCaption}</strong>
              </figcaption>
            </figure>
          `;
        })
        .join("")
    : `<p class="empty-copy">No site evidence photos were attached to this record.</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Closeout Report · ${safeCode} · ${safeSite}</title>
  <style>
    @page { size: letter; margin: 0.55in; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #f4f6f3;
      color: #151c16;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 24px;
      background: #142217;
      color: #edf3ec;
      border-bottom: 1px solid #283c2c;
    }
    .toolbar-copy { font-size: 13px; color: #c7d4c8; }
    .toolbar-actions { display: flex; gap: 10px; }
    .toolbar button {
      border: 0;
      border-radius: 5px;
      padding: 9px 16px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-print { background: #7ae568; color: #0c180e; }
    .btn-close { background: transparent; color: #dce6dd; border: 1px solid #3c5441 !important; }
    .sheet {
      max-width: 820px;
      margin: 28px auto 48px;
      background: #ffffff;
      border: 1px solid #d5ddd6;
      border-radius: 6px;
      padding: 40px 44px;
      box-shadow: 0 10px 30px rgba(15, 28, 18, 0.06);
    }
    .header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 20px;
      padding-bottom: 20px;
      border-bottom: 2px solid #18271b;
    }
    .brand img { height: 34px; width: auto; filter: invert(1) contrast(1.1); }
    .brand-sub {
      margin-top: 6px;
      font-size: 10px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #5b6a5e;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .doc-meta { text-align: right; }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 3px;
      background: #e6f6e3;
      color: #1e6220;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .doc-meta p { margin: 6px 0 0; font-size: 11px; color: #4c5a4f; }
    .hero { padding: 22px 0 18px; }
    .kicker {
      font-size: 10px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #2f7a32;
      font-weight: 700;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .hero h1 { margin: 6px 0 4px; font-size: 26px; line-height: 1.15; letter-spacing: -0.02em; }
    .hero .address { margin: 0; font-size: 14px; color: #4a594d; }
    .facts {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 14px;
      padding: 16px 0;
      border-top: 1px solid #d9e1da;
      border-bottom: 1px solid #d9e1da;
    }
    .fact span {
      display: block;
      font-size: 9px;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #627165;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      margin-bottom: 4px;
    }
    .fact strong { font-size: 12.5px; color: #151c16; font-weight: 600; }
    .section { margin-top: 24px; break-inside: avoid; }
    .section-title {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 10px;
      padding-bottom: 6px;
      border-bottom: 1px solid #dfe6e0;
    }
    .section-title h2 {
      margin: 0;
      font-size: 11px;
      letter-spacing: 0.11em;
      text-transform: uppercase;
      color: #28362a;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .section-title span {
      font-size: 10px;
      color: #2f7a32;
      font-weight: 700;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .scope-box, .note-box {
      padding: 12px 14px;
      background: #f7faf7;
      border: 1px solid #e1e9e2;
      border-radius: 4px;
      font-size: 13px;
      line-height: 1.55;
      color: #1f2a21;
      white-space: pre-wrap;
    }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th {
      text-align: left;
      padding: 8px 6px;
      border-bottom: 1.5px solid #263529;
      font-size: 9px;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #556458;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    td { padding: 9px 6px; border-bottom: 1px solid #e6ece7; vertical-align: top; }
    td.num { width: 34px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #67766a; font-size: 11px; }
    td .sub { margin-top: 2px; font-size: 11px; color: #5b6a5e; }
    td.cat { width: 110px; font-size: 10px; text-transform: uppercase; color: #5b6a5e; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    td.status { width: 92px; text-align: right; font-weight: 700; font-size: 10px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    td.status.pass { color: #1e6c22; }
    td.status.miss { color: #9c2b23; }
    .photo-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
    }
    .photo-card {
      margin: 0;
      border: 1px solid #dce4dd;
      border-radius: 4px;
      overflow: hidden;
      background: #fafcfa;
      break-inside: avoid;
    }
    .photo-frame {
      aspect-ratio: 4 / 3;
      background: #141a15;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .photo-frame img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .photo-frame.placeholder { color: #9aa89c; font-size: 11px; padding: 12px; text-align: center; }
    .photo-card figcaption { padding: 9px 11px; display: grid; gap: 3px; }
    .photo-kind {
      font-size: 9px;
      text-transform: uppercase;
      letter-spacing: 0.09em;
      color: #2f7a32;
      font-weight: 700;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .photo-card strong { font-size: 12px; color: #1c261e; font-weight: 500; word-break: break-word; }
    .footer {
      margin-top: 28px;
      padding-top: 14px;
      border-top: 1px solid #d5ddd6;
      display: flex;
      justify-content: space-between;
      gap: 12px;
      font-size: 10px;
      color: #5e6d61;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .empty-copy { font-size: 12px; color: #5b6a5e; margin: 6px 0 0; }
    @media print {
      body { background: #ffffff; }
      .toolbar { display: none !important; }
      .sheet { margin: 0; border: 0; border-radius: 0; box-shadow: none; padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-copy">Client-ready Closeout Report · Use <strong>Save as PDF</strong> in the print dialog to share with the client.</div>
    <div class="toolbar-actions">
      <button type="button" class="btn-print" onclick="window.print()">Save as PDF / Print</button>
      <button type="button" class="btn-close" onclick="window.close()">Close</button>
    </div>
  </div>
  <article class="sheet">
    <header class="header">
      <div class="brand">
        <img src="${logoSrc}" alt="GTS Field" onerror="this.style.display='none'" />
        <div class="brand-sub">Georgia Technology Systems · Field Operations</div>
      </div>
      <div class="doc-meta">
        <span class="badge">Approved &amp; Closed</span>
        <p>Work Order: <strong>${safeCode}</strong></p>
        <p>Record ID: ${safeRecordId}</p>
      </div>
    </header>

    <section class="hero">
      <div class="kicker">Installation Closeout Report</div>
      <h1>${safeSite}</h1>
      <p class="address">${safeLocation}</p>
    </section>

    <section class="facts">
      <div class="fact"><span>Assigned Technician</span><strong>${safeTech}</strong></div>
      <div class="fact"><span>Approved By</span><strong>${safeReviewer}</strong></div>
      <div class="fact"><span>Submitted</span><strong>${escapeHtml(formatDate(input.submittedAt))}</strong></div>
      <div class="fact"><span>Finalized</span><strong>${escapeHtml(formatDate(input.closedAt))}</strong></div>
    </section>

    <section class="section">
      <div class="section-title"><h2>Installation Scope &amp; Plan</h2><span>${safePlan}</span></div>
      <div class="scope-box">${safeScope}</div>
    </section>

    <section class="section">
      <div class="section-title"><h2>Installation Verification Checklist</h2><span>${input.checked.length} / ${CHECKLIST.length} VERIFIED</span></div>
      <table>
        <thead>
          <tr><th>#</th><th>Check</th><th>Area</th><th style="text-align:right">Status</th></tr>
        </thead>
        <tbody>${checklistRows}</tbody>
      </table>
    </section>

    <section class="section">
      <div class="section-title"><h2>Technician Handoff Note</h2></div>
      <div class="note-box">${safeNote}</div>
      ${
        safeManagerNote
          ? `<div style="margin-top:12px"><div class="section-title"><h2>Project Manager Review Note</h2></div><div class="note-box">${safeManagerNote}</div></div>`
          : ""
      }
    </section>

    <section class="section">
      <div class="section-title"><h2>Site Evidence Photos</h2><span>${input.evidence.length} PHOTO${input.evidence.length === 1 ? "" : "S"}</span></div>
      <div class="photo-grid">${evidenceCards}</div>
    </section>

    <footer class="footer">
      <span>IMMUTABLE CLOSEOUT RECORD · GTS FIELD</span>
      <span>FINALIZED ${escapeHtml(formatDate(input.closedAt)).toUpperCase()}</span>
    </footer>
  </article>
  <script>
    window.addEventListener("load", () => {
      setTimeout(() => { window.print(); }, 250);
    });
  </script>
</body>
</html>`;
}

export function openCloseoutReport(input: CloseoutReportInput): void {
  const html = buildCloseoutReportHtml(input);
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const popup = window.open(url, "_blank");
  if (!popup) {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${input.workOrderCode || "gts-field"}-closeout-report.html`;
    anchor.click();
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
