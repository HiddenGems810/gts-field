import test from "node:test";
import assert from "node:assert/strict";
import { computeVisibleNavCount, getDisplayInitials } from "../lib/navigation.ts";

test("priority-plus shows all destinations when container has sufficient width", () => {
  const widths = [72, 86, 108, 70, 104, 80, 76, 102, 78]; // 9 items = 776 + 32 gap = 808px
  assert.equal(
    computeVisibleNavCount({ containerWidth: 860, itemWidths: widths, moreButtonWidth: 78, gapPx: 4 }),
    9,
  );
});

test("priority-plus moves trailing items into More BEFORE any clipping occurs", () => {
  const widths = [72, 86, 108, 70, 104, 80, 76, 102, 78];
  const visible = computeVisibleNavCount({
    containerWidth: 460,
    itemWidths: widths,
    moreButtonWidth: 78,
    gapPx: 4,
    safetyBufferPx: 14,
  });
  assert.ok(visible >= 3 && visible < 9, `Expected partial fit, got ${visible}`);
  const usedWidth =
    78 + widths.slice(0, visible).reduce((sum, w) => sum + w + 4, 0);
  assert.ok(usedWidth <= 460 - 14, `Rendered width ${usedWidth} exceeded safe budget`);
});

test("priority-plus scales gracefully to 13+ future Project Omega modules", () => {
  const widths = Array.from({ length: 13 }, () => 95);
  const visible = computeVisibleNavCount({
    containerWidth: 620,
    itemWidths: widths,
    moreButtonWidth: 82,
    gapPx: 4,
  });
  assert.equal(visible, 5);
});

test("getDisplayInitials handles single, multi-word, and long employee names", () => {
  assert.equal(getDisplayInitials("TagDesigns Admin"), "TA");
  assert.equal(getDisplayInitials("Bartholomew Montgomery-Worthington III"), "BI");
  assert.equal(getDisplayInitials("Admin"), "AD");
});
