# Page Override — Master Schedule & Long-Range Manpower (`/workspace/pipeline?section=schedule`)

- **Density:** `8` (High operational clarity without crowding)
- **Benchmark:** GTS Connecteam operational recordings (People × Days matrix + Slide-Over Shift Drawer + Live Attendance + Weekly Timesheets).
- **Mandatory Layout Rules:**
  - Short horizons (`Day`, `1W`, `2W`): Detailed People × Days grid (`min-width: 120px` per day column).
  - Extended horizons (`4W`, `10W`, `Month`, `Custom`): Compressed People × Weekly Capacity grid (`min-width: 142px` per week column — NEVER shrink text to cram 10 weeks into 76px cells!).
  - Sticky left employee column (`position: sticky; left: 0; z-index: 3;`) and sticky date/week header row (`position: sticky; top: 0; z-index: 2;`) inside `.sched-matrix-wrap` (`overflow-x: auto; max-height: 70vh;`).
  - Calendar scrolling MUST remain strictly contained inside `.sched-matrix-wrap` — zero document-level or header overflow.
