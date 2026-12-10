export type DailyReportPdfPayload = {
  technicianName: string;
  jobReference: string;
  workDate: string;
  hoursWorked: number;
  workSummary: string;
  issuesConcerns: string;
  materialsNeeded: string;
  signatureName: string;
  submittedAt: string;
  origin: string;
};

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function buildDailyReportHtml(payload: DailyReportPdfPayload): string {
  const submittedLabel = new Date(payload.submittedAt).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Daily Job Report — ${esc(payload.jobReference)} — ${esc(payload.workDate)}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 32px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #162118; background: #fff; }
    .sheet { max-width: 780px; margin: 0 auto; border: 1px solid #cad6cb; border-radius: 8px; overflow: hidden; }
    .head { display: flex; align-items: center; justify-content: space-between; padding: 20px 24px; background: #0e1610; color: #f3f7f2; }
    .head img { height: 28px; width: auto; }
    .head small { display: block; font-size: 11px; letter-spacing: .12em; color: #95d98a; text-transform: uppercase; }
    .body { padding: 24px; display: grid; gap: 18px; }
    h1 { margin: 0; font-size: 22px; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; padding: 14px; background: #f4f7f3; border-radius: 6px; border: 1px solid #d7e2d7; }
    .grid span { display: block; font-size: 10px; letter-spacing: .09em; color: #526255; text-transform: uppercase; }
    .grid strong { font-size: 14px; color: #162118; }
    .box { border-top: 1px solid #d7e2d7; padding-top: 14px; }
    .box h2 { margin: 0 0 6px; font-size: 11px; letter-spacing: .1em; color: #526255; text-transform: uppercase; }
    .box p { margin: 0; font-size: 13.5px; line-height: 1.6; white-space: pre-wrap; }
    .sig { display: flex; align-items: flex-end; justify-content: space-between; padding: 16px; background: #f4f7f3; border-radius: 6px; border: 1px solid #cad6cb; }
    .sig-name { font-family: Georgia, serif; font-style: italic; font-size: 22px; color: #1a3b1e; }
    .foot { padding: 12px 24px; border-top: 1px solid #d7e2d7; display: flex; justify-content: space-between; font-size: 11px; color: #5b6a5e; }
    @media print { body { padding: 0; } .sheet { border: 0; } .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <img src="${esc(payload.origin)}/brand/gts-field-wordmark.png" alt="Georgia Technology Systems" />
      <div style="text-align:right">
        <small>Signed Daily Job Report</small>
        <strong>${esc(payload.jobReference)}</strong>
      </div>
    </div>
    <div class="body">
      <h1>Daily Job Report</h1>
      <div class="grid">
        <div><span>Technician</span><strong>${esc(payload.technicianName)}</strong></div>
        <div><span>Work Date</span><strong>${esc(payload.workDate)}</strong></div>
        <div><span>Hours Logged</span><strong>${payload.hoursWorked.toFixed(2)} hrs</strong></div>
      </div>
      <div class="box">
        <h2>Work Performed</h2>
        <p>${esc(payload.workSummary)}</p>
      </div>
      <div class="box">
        <h2>Outstanding Issues or Concerns</h2>
        <p>${esc(payload.issuesConcerns.trim() || "None reported.")}</p>
      </div>
      <div class="box">
        <h2>Additional Materials Required</h2>
        <p>${esc(payload.materialsNeeded.trim() || "None requested.")}</p>
      </div>
      <div class="sig">
        <div>
          <span style="display:block;font-size:10px;letter-spacing:.09em;color:#526255;text-transform:uppercase;">Electronic Technician Signature</span>
          <div class="sig-name">${esc(payload.signatureName)}</div>
        </div>
        <div style="text-align:right;font-size:11px;color:#526255;">
          Submitted ${esc(submittedLabel)}
        </div>
      </div>
    </div>
    <div class="foot">
      <span>Georgia Technology Systems · Internal Operations Record</span>
      <button class="no-print" onclick="window.print()" style="cursor:pointer;padding:6px 12px;border:1px solid #2e6d34;background:#e4f1e1;color:#17391a;border-radius:4px;">Save / Print PDF</button>
    </div>
  </div>
</body>
</html>`;
}

export function openDailyReportPdf(payload: DailyReportPdfPayload): void {
  const popup = window.open("", "_blank", "noopener,noreferrer");
  if (!popup) return;
  popup.document.open();
  popup.document.write(buildDailyReportHtml(payload));
  popup.document.close();
}
