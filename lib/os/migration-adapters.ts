import { escapeCsvCell } from "./finance-engine.ts";
import type {
  CustomerRecord,
  EmployeeRecord,
  GtsOsWorkspace,
  ImportBatchRecord,
  InvoiceRecord,
  OsRole,
  TimeEntry,
} from "./types.ts";

export type ImportSourceSystem =
  | "connecteam_timesheets"
  | "quickbooks_customers_invoices";

export type ImportRowDiagnostic = {
  rowNumber: number;
  status: "ready" | "duplicate" | "invalid";
  summary: string;
  key: string;
  parsed?: Record<string, string | number>;
};

export type MigrationDryRunPreview = {
  sourceSystem: ImportSourceSystem;
  fileName: string;
  totalRows: number;
  readyRows: ImportRowDiagnostic[];
  duplicateRows: ImportRowDiagnostic[];
  invalidRows: ImportRowDiagnostic[];
  reconciliationSummary: string;
};

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseCsvRows(text: string): { headers: string[]; rows: Array<{ rowNumber: number; cells: Record<string, string> }> } {
  const cleanText = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = cleanText.split("\n").filter((l) => l.trim().length > 0);
  if (rawLines.length < 2) {
    throw new Error("CSV must include a header row and at least one data row.");
  }
  const headers = parseCsvLine(rawLines[0]).map((h) => h.toLowerCase().trim());
  if (headers.some((h) => h.length === 0)) {
    throw new Error("Malformed CSV header contains empty column names.");
  }
  const rows: Array<{ rowNumber: number; cells: Record<string, string> }> = [];
  for (let idx = 1; idx < rawLines.length; idx += 1) {
    const values = parseCsvLine(rawLines[idx]);
    if (values.length !== headers.length) {
      throw new Error(`Row ${idx + 1} has ${values.length} columns; expected ${headers.length}.`);
    }
    const cells: Record<string, string> = {};
    headers.forEach((h, colIndex) => {
      cells[h] = values[colIndex] ?? "";
    });
    rows.push({ rowNumber: idx + 1, cells });
  }
  return { headers, rows };
}

export function previewMigrationImport(
  workspace: GtsOsWorkspace,
  sourceSystem: ImportSourceSystem,
  fileName: string,
  rawContent: string,
): MigrationDryRunPreview {
  const { headers, rows } = parseCsvRows(rawContent);
  const readyRows: ImportRowDiagnostic[] = [];
  const duplicateRows: ImportRowDiagnostic[] = [];
  const invalidRows: ImportRowDiagnostic[] = [];

  if (sourceSystem === "connecteam_timesheets") {
    const requiredCols = ["external_user_id", "employee_name", "email", "project_code", "date", "worked_minutes"];
    const missing = requiredCols.filter((c) => !headers.includes(c));
    if (missing.length > 0) {
      throw new Error(`Connecteam CSV missing required column(s): ${missing.join(", ")}`);
    }

    const seenKeys = new Set<string>();
    for (const row of rows) {
      const extUserId = row.cells.external_user_id;
      const empName = row.cells.employee_name;
      const email = row.cells.email.toLowerCase();
      const projectCode = row.cells.project_code.toUpperCase();
      const date = row.cells.date;
      const minutes = Number(row.cells.worked_minutes);
      const breakMin = Number(row.cells.break_minutes || "0");
      const key = `${email}:${projectCode}:${date}:${minutes}`;

      if (!empName || !email.includes("@") || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(minutes) || minutes <= 0 || minutes > 1440) {
        invalidRows.push({
          rowNumber: row.rowNumber,
          status: "invalid",
          key,
          summary: `Row ${row.rowNumber}: invalid employee email, date (${date}), or worked_minutes (${row.cells.worked_minutes}).`,
        });
        continue;
      }

      const projectExists = workspace.projects.some((p) => p.code.toUpperCase() === projectCode);
      if (!projectExists) {
        invalidRows.push({
          rowNumber: row.rowNumber,
          status: "invalid",
          key,
          summary: `Row ${row.rowNumber}: unknown project_code "${projectCode}". Map project before import.`,
        });
        continue;
      }

      const dupInWs = workspace.timeEntries.some((t) => {
        const emp = workspace.employees.find((e) => e.id === t.employeeId);
        return (
          emp?.email.toLowerCase() === email &&
          t.workOrderCode.toUpperCase() === projectCode &&
          t.date === date &&
          t.computedMinutes === Math.round(minutes)
        );
      });

      if (dupInWs || seenKeys.has(key)) {
        duplicateRows.push({
          rowNumber: row.rowNumber,
          status: "duplicate",
          key,
          summary: `Row ${row.rowNumber}: duplicate Connecteam time entry (${empName} · ${projectCode} · ${date}).`,
        });
        continue;
      }

      seenKeys.add(key);
      readyRows.push({
        rowNumber: row.rowNumber,
        status: "ready",
        key,
        summary: `${empName} (${extUserId}) -> ${projectCode} · ${Math.round(minutes)} min on ${date}`,
        parsed: {
          external_user_id: extUserId,
          employee_name: empName,
          email,
          project_code: projectCode,
          date,
          worked_minutes: Math.round(minutes),
          break_minutes: Math.max(0, Math.round(Number.isFinite(breakMin) ? breakMin : 0)),
        },
      });
    }
  } else {
    const requiredCols = ["qb_customer_id", "customer_name", "email", "invoice_number", "project_code", "amount_cents", "due_on"];
    const missing = requiredCols.filter((c) => !headers.includes(c));
    if (missing.length > 0) {
      throw new Error(`QuickBooks CSV missing required column(s): ${missing.join(", ")}`);
    }

    const seenInvoices = new Set<string>();
    for (const row of rows) {
      const qbCustId = row.cells.qb_customer_id;
      const custName = row.cells.customer_name;
      const email = row.cells.email.toLowerCase();
      const invNum = row.cells.invoice_number.toUpperCase();
      const projectCode = row.cells.project_code.toUpperCase();
      const amountCents = Number(row.cells.amount_cents);
      const dueOn = row.cells.due_on;
      const key = `${invNum}`;

      if (!custName || !email.includes("@") || !invNum || !Number.isFinite(amountCents) || amountCents <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) {
        invalidRows.push({
          rowNumber: row.rowNumber,
          status: "invalid",
          key,
          summary: `Row ${row.rowNumber}: malformed customer/invoice fields (${invNum}, ${row.cells.amount_cents}).`,
        });
        continue;
      }

      const projectExists = workspace.projects.some((p) => p.code.toUpperCase() === projectCode);
      if (!projectExists) {
        invalidRows.push({
          rowNumber: row.rowNumber,
          status: "invalid",
          key,
          summary: `Row ${row.rowNumber}: project "${projectCode}" not provisioned in GTS OS.`,
        });
        continue;
      }

      const dupInv = workspace.invoices.some(
        (inv) => inv.invoiceNumber.toUpperCase() === invNum,
      );
      if (dupInv || seenInvoices.has(invNum)) {
        duplicateRows.push({
          rowNumber: row.rowNumber,
          status: "duplicate",
          key,
          summary: `Row ${row.rowNumber}: invoice ${invNum} already exists in GTS Finance.`,
        });
        continue;
      }

      seenInvoices.add(invNum);
      readyRows.push({
        rowNumber: row.rowNumber,
        status: "ready",
        key,
        summary: `Customer ${custName} (${qbCustId}) · ${invNum} ($${(amountCents / 100).toFixed(2)}) -> ${projectCode}`,
        parsed: {
          qb_customer_id: qbCustId,
          customer_name: custName,
          email,
          invoice_number: invNum,
          project_code: projectCode,
          amount_cents: Math.round(amountCents),
          due_on: dueOn,
        },
      });
    }
  }

  const reconciliationSummary = `Dry-Run Verified: ${readyRows.length} ready, ${duplicateRows.length} skipped duplicates, ${invalidRows.length} invalid rows out of ${rows.length} total.`;

  return {
    sourceSystem,
    fileName,
    totalRows: rows.length,
    readyRows,
    duplicateRows,
    invalidRows,
    reconciliationSummary,
  };
}

export function commitMigrationBatch(
  workspace: GtsOsWorkspace,
  preview: MigrationDryRunPreview,
  actorName: string,
  actorRole: OsRole,
  now = new Date().toISOString(),
): { workspace: GtsOsWorkspace; batch: ImportBatchRecord } {
  const batchId = `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const createdCustomers: CustomerRecord[] = [];
  const createdEmployees: EmployeeRecord[] = [];
  const createdEntries: TimeEntry[] = [];
  const createdInvoices: InvoiceRecord[] = [];

  if (preview.sourceSystem === "connecteam_timesheets") {
    for (const row of preview.readyRows) {
      const p = row.parsed!;
      const email = String(p.email);
      const empName = String(p.employee_name);
      let emp = [...workspace.employees, ...createdEmployees].find(
        (e) => e.email.toLowerCase() === email,
      );
      if (!emp) {
        emp = {
          id: `emp-imp-${Date.now()}-${createdEmployees.length + 1}`,
          name: empName,
          email,
          role: "technician",
          title: "Imported Field Technician (Connecteam)",
          loadedHourlyCostCents: 4600,
          billableRateCents: 11500,
          active: true,
          certifications: [],
          locationConsentGranted: true,
          externalConnecteamId: String(p.external_user_id),
          importBatchId: batchId,
        };
        createdEmployees.push(emp);
      }

      const project = workspace.projects.find(
        (pr) => pr.code.toUpperCase() === String(p.project_code).toUpperCase(),
      )!;
      const mins = Number(p.worked_minutes);
      const brk = Number(p.break_minutes || 0);
      createdEntries.push({
        id: `te-imp-${Date.now()}-${createdEntries.length + 1}`,
        employeeId: emp.id,
        projectId: project.id,
        workOrderCode: project.code,
        date: String(p.date),
        clockInIso: `${p.date}T08:00:00Z`,
        breakStartedIso: null,
        breakMinutes: brk,
        clockOutIso: `${p.date}T16:30:00Z`,
        status: "submitted",
        locationPolicy: workspace.settings.locationPolicy,
        locationSummary: "Imported via Connecteam CSV adapter (pending PM review)",
        note: `Connecteam ref ${p.external_user_id}`,
        supervisorNote: "",
        reviewedBy: null,
        reviewedAt: null,
        computedMinutes: mins,
        laborCostCents: Math.round((mins / 60) * emp.loadedHourlyCostCents),
        importBatchId: batchId,
      });
    }
  } else {
    for (const row of preview.readyRows) {
      const p = row.parsed!;
      const custName = String(p.customer_name);
      const email = String(p.email);
      let customer = [...workspace.customers, ...createdCustomers].find(
        (c) => c.name.toLowerCase() === custName.toLowerCase(),
      );
      if (!customer) {
        customer = {
          id: `cust-imp-${Date.now()}-${createdCustomers.length + 1}`,
          name: custName,
          contactName: custName,
          contactEmail: email,
          billingAddress: "Imported QuickBooks Billing Profile",
          paymentTerms: "Net 30",
          taxExempt: false,
          externalQuickBooksId: String(p.qb_customer_id),
          importBatchId: batchId,
          createdAt: now,
        };
        createdCustomers.push(customer);
      }

      const project = workspace.projects.find(
        (pr) => pr.code.toUpperCase() === String(p.project_code).toUpperCase(),
      )!;
      const totalCents = Number(p.amount_cents);
      createdInvoices.push({
        id: `inv-imp-${Date.now()}-${createdInvoices.length + 1}`,
        invoiceNumber: String(p.invoice_number),
        idempotencyKey: `qb-import:${p.invoice_number}`,
        projectId: project.id,
        customerId: customer.id,
        milestoneId: "imported-legacy",
        milestoneLabel: "QuickBooks Historical Import",
        status: "issued",
        subtotalCents: totalCents,
        taxCents: 0,
        totalCents,
        paidCents: 0,
        balanceCents: totalCents,
        operationalApprovedRef: "LEGACY-QB-IMPORT",
        billingApprovedBy: `${actorName} (Migration Import)`,
        billingApprovedAt: now,
        issuedAt: now,
        dueOn: String(p.due_on),
        lines: [
          {
            id: `il-imp-${createdInvoices.length + 1}`,
            description: `QuickBooks historical balance (${p.invoice_number})`,
            quantity: 1,
            unitPriceCents: totalCents,
            amountCents: totalCents,
            taxable: false,
          },
        ],
        importBatchId: batchId,
        version: 1,
      });
    }
  }

  const batch: ImportBatchRecord = {
    id: batchId,
    sourceSystem: preview.sourceSystem,
    fileName: preview.fileName,
    importedAt: now,
    importedBy: actorName,
    createdCount:
      createdCustomers.length +
      createdEmployees.length +
      createdEntries.length +
      createdInvoices.length,
    skippedDuplicateCount: preview.duplicateRows.length,
    rejectedCount: preview.invalidRows.length,
    rolledBackAt: null,
    createdEntityIds: {
      customers: createdCustomers.map((c) => c.id),
      employees: createdEmployees.map((e) => e.id),
      timeEntries: createdEntries.map((t) => t.id),
      invoices: createdInvoices.map((i) => i.id),
    },
  };

  return {
    batch,
    workspace: {
      ...workspace,
      updatedAt: now,
      customers: [...createdCustomers, ...workspace.customers],
      employees: [...createdEmployees, ...workspace.employees],
      timeEntries: [...createdEntries, ...workspace.timeEntries],
      invoices: [...createdInvoices, ...workspace.invoices],
      importBatches: [batch, ...workspace.importBatches],
      auditEvents: [
        {
          id: `aud-${Date.now()}-imp`,
          timestamp: now,
          actorName,
          actorRole,
          domain: "migration",
          action: "migration_batch_committed",
          entityType: "import_batch",
          entityId: batch.id,
          summary: `${preview.sourceSystem}: imported ${batch.createdCount} record(s), skipped ${batch.skippedDuplicateCount} duplicate(s), rejected ${batch.rejectedCount}`,
        },
        ...workspace.auditEvents,
      ],
    },
  };
}

export function rollbackMigrationBatch(
  workspace: GtsOsWorkspace,
  batchId: string,
  actorName: string,
  actorRole: OsRole,
  now = new Date().toISOString(),
): GtsOsWorkspace {
  const batch = workspace.importBatches.find((b) => b.id === batchId);
  if (!batch || batch.rolledBackAt) {
    throw new Error("Import batch not found or already rolled back.");
  }

  const custSet = new Set(batch.createdEntityIds.customers);
  const empSet = new Set(batch.createdEntityIds.employees);
  const timeSet = new Set(batch.createdEntityIds.timeEntries);
  const invSet = new Set(batch.createdEntityIds.invoices);

  return {
    ...workspace,
    updatedAt: now,
    customers: workspace.customers.filter((c) => !custSet.has(c.id)),
    employees: workspace.employees.filter((e) => !empSet.has(e.id)),
    timeEntries: workspace.timeEntries.filter((t) => !timeSet.has(t.id)),
    invoices: workspace.invoices.filter((i) => !invSet.has(i.id)),
    importBatches: workspace.importBatches.map((b) =>
      b.id === batch.id ? { ...b, rolledBackAt: now } : b,
    ),
    auditEvents: [
      {
        id: `aud-${Date.now()}-rb`,
        timestamp: now,
        actorName,
        actorRole,
        domain: "migration",
        action: "migration_batch_rolled_back",
        entityType: "import_batch",
        entityId: batch.id,
        summary: `Rolled back batch ${batch.id} (${batch.fileName}) cleanly without losing pre-existing records.`,
      },
      ...workspace.auditEvents,
    ],
  };
}

export const SAMPLE_CONNECTEAM_CSV = [
  "external_user_id,employee_name,email,project_code,date,worked_minutes,break_minutes",
  "CT-901,Marcus Vance,mvance@gts-demo.local,DEMO-1048,2026-12-03,240,30",
  "CT-902,Jordan Ellis,jellis@gts-demo.local,DEMO-1048,2026-12-03,480,30",
  "CT-BAD,,not-an-email,DEMO-1048,2026-12-03,-20,0",
].map((row) => row.split(",").map(escapeCsvCell).join(",")).join("\n");

export const SAMPLE_QUICKBOOKS_CSV = [
  "qb_customer_id,customer_name,email,invoice_number,project_code,amount_cents,due_on",
  "QB-8801,Metro Transit Authority,ap@metro-demo.local,INV-9011,DEMO-1039,245000,2026-12-18",
  "QB-8802,Bad Row Corp,invalid-email,INV-BAD,UNKNOWN-01,0,not-a-date",
].map((row) => row.split(",").map(escapeCsvCell).join(",")).join("\n");
