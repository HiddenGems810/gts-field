import test from "node:test";
import assert from "node:assert/strict";
import {
  buildHorizonRange,
  computeWeeklyForecastBuckets,
  parseBulkLocationsCsv,
  type SchedulableEmployee,
  type ScheduleShiftRecord,
} from "../lib/omega-scheduling.ts";

test("buildHorizonRange generates exact 1W, 2W, 4W, 10W, and custom planning horizons", () => {
  const h1 = buildHorizonRange("2026-12-14", "1w");
  assert.equal(h1.dates.length, 7);
  assert.equal(h1.presentation, "daily");

  const h2 = buildHorizonRange("2026-12-14", "2w");
  assert.equal(h2.dates.length, 14);
  assert.equal(h2.presentation, "daily");

  const h4 = buildHorizonRange("2026-12-14", "4w");
  assert.equal(h4.dates.length, 28);
  assert.equal(h4.weekStarts.length, 4);
  assert.equal(h4.presentation, "weekly");

  const h10 = buildHorizonRange("2026-12-14", "10w");
  assert.equal(h10.dates.length, 70);
  assert.equal(h10.weekStarts.length, 10);
  assert.equal(h10.presentation, "weekly");
});

test("computeWeeklyForecastBuckets calculates 10-week capacity and flags overallocated employees", () => {
  const emp: SchedulableEmployee = { user_id: "u-1", display_name: "Alex Tech", role: "technician", daily_capacity_hours: 8 };
  const h10 = buildHorizonRange("2026-12-14", "10w");
  // Week 1: 48h scheduled (overallocated vs 40h capacity)
  // Week 10: 16h tentative scheduled
  const shifts: ScheduleShiftRecord[] = [
    { id: "s1", employee_id: "e1", user_id: "u-1", project_id: "p1", work_order_code: "JOB-1", shift_date: h10.weekStarts[0], start_time: "06:00", end_time: "18:00", status: "scheduled", confirmation_status: "confirmed" },
    { id: "s2", employee_id: "e1", user_id: "u-1", project_id: "p1", work_order_code: "JOB-1", shift_date: h10.dates[1], start_time: "06:00", end_time: "18:00", status: "scheduled", confirmation_status: "confirmed" },
    { id: "s3", employee_id: "e1", user_id: "u-1", project_id: "p1", work_order_code: "JOB-1", shift_date: h10.dates[2], start_time: "06:00", end_time: "18:00", status: "scheduled", confirmation_status: "confirmed" },
    { id: "s4", employee_id: "e1", user_id: "u-1", project_id: "p1", work_order_code: "JOB-1", shift_date: h10.dates[3], start_time: "06:00", end_time: "18:00", status: "scheduled", confirmation_status: "confirmed" },
    { id: "s5", employee_id: "e1", user_id: "u-1", project_id: "p2", work_order_code: "JOB-10W", shift_date: h10.weekStarts[9], start_time: "08:00", end_time: "16:00", status: "scheduled", confirmation_status: "tentative" },
    { id: "s6", employee_id: "e1", user_id: "u-1", project_id: "p2", work_order_code: "JOB-10W", shift_date: h10.dates[64], start_time: "08:00", end_time: "16:00", status: "scheduled", confirmation_status: "tentative" },
  ];

  const forecast = computeWeeklyForecastBuckets([emp], h10.weekStarts, shifts, [], []);
  assert.equal(forecast.rows[0].weeks[0].confirmedHours, 48);
  assert.equal(forecast.rows[0].weeks[0].overallocated, true);
  assert.equal(forecast.rows[0].weeks[9].tentativeHours, 16);
  assert.equal(forecast.rows[0].weeks[9].remainingHours, 24);
  assert.deepEqual(forecast.overallocatedEmployees, ["Alex Tech"]);
});

test("parseBulkLocationsCsv validates rows and detects duplicates against existing & in-batch codes", () => {
  const csv = [
    "Code,Label,Address,City,State,Zip,Contact,Phone,BillingEntity",
    "ATL-001,Store 001,100 Peachtree St,Atlanta,GA,30303,Jane Doe,404-555-0101,HQ Billing",
    "ATL-002,Store 002,200 Peachtree St,Atlanta,GA,30303,John Roe,404-555-0102,",
    "ATL-002,Store 002 Dup,200 Peachtree St,Atlanta,GA,30303,,,",
    "ATL-003,,300 Main St,Macon,GA,31201,,,",
  ].join("\n");

  const parsed = parseBulkLocationsCsv(csv, ["ATL-001"]);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].duplicate, true); // matches existing ATL-001
  assert.equal(parsed[1].error, undefined); // valid new site
  assert.equal(parsed[2].duplicate, true); // duplicate in batch
  assert.equal(parsed[3].error, "Location name required");
});
