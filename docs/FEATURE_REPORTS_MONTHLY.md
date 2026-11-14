# FEATURE — Month-wise employee report (2026-11-14)

> **TL;DR** — The founder asked for two things in the reports: **each employee's
> report** should show their **daily work logs** and their **recent
> check-in / check-out details**, and the **Reports** screen should show the
> **last 2 months, month-wise**. Before this release the Reports page had no
> per-employee activity at all (a department pie chart + a work-assignment
> table), the attendance chart was locked to a single month, and the assignment
> report ignored dates entirely. Now a single "Reporting range" control drives
> every report on the page, and a new **Employee Activity Report** card shows,
> per employee and **per month**, the attendance split, the daily work logs and
> the work assigned/completed — with their most recent check-in/check-out and
> latest work log right in the row.

---

## 1. What was missing

| The request | Before |
|---|---|
| "each employee's report → daily work logs + recent check-in/check-out" | The employee *profile* was viewable (👁 on the Employees list) but their **activity** was not. The Reports page had **no per-employee row at all** — only a department distribution and a work-assignment table (counts, no dates). |
| "Reports → the last 2 months, month-wise" | `GET /api/reports/attendance` took one `month`+`year` and the page's chart showed that one month. `GET /api/reports/work-assignments` ignored dates completely (all-time counts). There was no range control anywhere on the page. |

## 2. What shipped

### 2.1 `GET /api/reports/employee-monthly?months=N` (new, admin/HR)

One request → the whole month-wise per-employee picture:

```jsonc
{
  "success": true,
  "months": [{ "year": 2026, "month": 11, "key": "2026-11" },
             { "year": 2026, "month": 10, "key": "2026-10" }],
  "employees": [{
    "id": 151, "employee_id": "GA0009", "first_name": "Navya", …,
    "months": {
      "2026-11": { "present": 3, "late": 1, "half_day": 0, "absent": 2,
                   "leave": 1, "wfh": 0, "work_logs": 5, "assigned": 2, "completed": 1 },
      "2026-10": { … }
    },
    "latest_attendance": { "date": "2026-11-13", "check_in": "09:30", "check_out": "18:30",
                           "status": "present", "location": "17.38,78.48" },
    "latest_work_log": { "date": "2026-11-13", "title": "Site visit", "description": "…" }
  }]
}
```

* `months` = 1–6 (default **2**): the current month first, then going back.
* The leave column counts the **approved leave days** in that month (the
  attendance table does not store leave rows, so they come from
  `leave_applications` — the same source the matrix uses).
* `assigned` / `completed` are month-wise: an assignment belongs to a month
  when it was **assigned** in it *or* **completed** in it (a long-running task
  assigned in September and finished in November shows up in November).
* `latest_attendance` / `latest_work_log` are the "recent check-in/check-out"
  and "latest daily work log" columns of the employee report.
* Scope: **admin/HR only** — it exposes the whole company at once, so a
  manager gets 403 (the per-employee drill-down
  `GET /api/employees/:id/activity` remains the tree-scoped surface for a
  manager, and an employee can still read their own row).

### 2.2 The Reports page

* **Reporting range** card at the top: *Last 1 / 2 / 3 / 6 months* (default
  **Last 2 months**). Changing it re-renders the attendance chart, the
  work-assignment report and the employee report together.
* **Employee Activity Report** card (new): one row per employee, one column
  per month in the range (attendance badges `P / L / HD / A / Lv / WFH` plus
  `n logs · n assigned · n done`), then **Recent check-in / check-out** and
  **Latest daily work log** columns. The name links to the Employee 360
  drill-down.
* **Attendance Overview** chart is now **month-wise**: one bar set per month in
  the range (a legend appears when there is more than one).
* **Work Assignments Report** now follows the same range
  (`/api/reports/work-assignments?months=N`).

### 2.3 The Employee 360 Overview tab

The drill-down's Overview now leads with the two things a manager asks for
first — **Most recent check-in / check-out** (date, in → out, hours, status,
auto-check-out marker) and the **Latest daily work logs** (3 most recent with
their description and project), each with a link into the full tab.

### 2.4 A CDN outage no longer blanks the page

Found while testing: Chart.js comes from a CDN, and when it was unavailable
the first chart loader threw — which aborted **every loader after it**, so the
new employee report never rendered at all. The chart loaders now check for the
library, show a "the charting library is unavailable" note next to the canvas,
and each loader is called through a `safe()` wrapper, so one failure can never
take the tables down with it.

## 3. Verification

**In Chromium (local hermetic stack, seeded admin + employee with two months
of attendance, a work log and an assignment):**

| Probe | Result |
|---|---|
| Reporting range selector | `Last 1 month / Last 2 months * / Last 3 months / Last 6 months` |
| The range label | `Nov 2026 \| Oct 2026` |
| The employee report header | `Employee · Nov 2026 · Oct 2026 · Recent check-in / check-out · Latest daily work log` |
| The employee row | `Uma Second (UEMP02) · Software Engineer · 1 P 1 L · 1 logs · 1 assigned · 0 done · 2 P · 0 logs · 0 assigned · 0 done · 09:30→18:30 · 2026-11-13 · present · Site visit · 2026-11-13` |
| Employee 360 → Overview | `Most recent check-in / check-out → 2026-11-13 09:30 18:30 (9h 0m) Present` + `Latest daily work logs → 2026-11-13 Site visit — Discussed the elevation with the architect.` |
| console errors | **0** (the chart library is blocked in the test sandbox; the page now degrades gracefully instead of blanking) |

**Automated** — `scripts/qa-employee-360.cjs` grew from 26 to **40 checks**:
the month-wise report covers 2 months, the employee row's month cell counts
the present / late / absent days, the daily work logs and the work assigned
in that month; the row carries the recent check-in/check-out details and the
latest daily work log; the report is admin/HR only (manager → 403, no token →
401); and the range-filtered work-assignment report still counts.

New RBAC matrix row `reports-employee-monthly`.

Full hermetic `npm run qa`: **95/95 green** (13 harnesses, 285 RBAC cell
probes, 43 DB invariants, zero leftovers). `npm run qa:inline`: 40/40.

## 4. Files touched

| File | Change |
|---|---|
| `server/routes/reports.js` | **new** `GET /employee-monthly`; `/work-assignments` gained a `?months=` range filter |
| `public/pages/admin/reports.html` | the **Reporting range** control, the **Employee Activity Report** card, the month-wise attendance chart, the range-aware assignment report, the chart-library guard + safe loaders |
| `public/pages/employee-360.html` | the Overview tab now leads with the recent check-in/check-out and the latest daily work logs |
| `scripts/qa-employee-360.cjs` | 26 → 40 checks (the month-wise report contract) |
| `qa/rbac-matrix.json` | the `reports-employee-monthly` row |
