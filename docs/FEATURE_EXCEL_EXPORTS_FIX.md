# FEATURE — Reports→Excel fixes + Employee Daily Work Logs export (2026-11-29)

**Request (Telugu-roman → English):** "there are many errors in the Reports → Excel-converted reports; read the code, prepare a plan, fix everything without missing anything; AND add employee daily work logs to Excel." No production writes. Implemented on branch `fix/reports-excel-and-daily-worklogs`; nothing pushed; hermetic QA used.

## 1. Root causes found (from the prior findings pass) and what was fixed

### `server/utils/excel.js` (shared builder for every `/export`)
- **`type:'number'` was written as TEXT.** No `case 'number'` in the `switch`; `default`→`String`. It broke numeric sorting/filtering AND `TOTAL` `SUM(...)`. **Fixed:** `case 'number'` → numeric `cell.value=Number(raw)||…`, `numFmt '#,##0.##'`. (`money`/`percent` already numeric.) **Verified empirically.**
- **`TOTAL` `SUM` over text = 0.** Now works because numeric columns are numeric. `money` totals unchanged. `TOTAL` range correct. No total when `rows.length===0`. `percent`/`status` not totaled.
- **`type:'date'` used `new Date(raw)`.** node-postgres `DATE`→local-midnight; `'YYYY-MM-DD'`→UTC-midnight; serial had a time component; repo's `dateOnly()` wasn't used. **Fixed:** `type:'date'` → `dateOnly(raw)` + `new Date(Date.UTC(y,m-1,d))`, `numFmt dd-mm-yyyy`. `type:'datetime'` `new Date(raw)`. `numFmt dd-mm-yyyy hh:mm`.
- **`fmtTimestamp` ("Generated …") used server-local `new Date()`,** not office `TIMEZONE`. **Fixed** to `TIMEZONE` (default `Asia/Kolkata`).
- **`sendWorkbook` `Content-Disposition: filename="…"`, no `RFC5987`, no escaping, `undefined` names.** **Fixed:** ASCII-safe `filename="…"` + `filename*=UTF-8''…`, strip `\r\n"\`, `undefined`-safe. (NB `downloadWithAuth` still ultimately uses the client name; server name now correct + parseable.)
- (By design, not a bug: `0.0"%"` literal `%` + value `50`, not Excel `0.0%`+`0.5`; `money Number(raw)||0`, empty→blank; `STATUS_FONT_COLORS`; `safeSheet`; `₹`; UTF‑8. `logAudit` is fire-and-forget, can't `await`.)

### `public/js/auth.js` `downloadWithAuth`
- **Always `a.download=client-passed`, ignored `Content-Disposition`.** **Fixed:** parse `filename*`(RFC5987)+`filename`, prefer server, fall back to passed, then `download`.
- **`public/pages/admin/reports.html` used `new Date().toISOString().split('T')[0]`** (UTC → previous‑day filename on IST) and `new Date().getFullYear()/getMonth()`. **Fixed:** `getTodayIST()`; `attYear`; **`exportReportSalary` uses `attMonth`.**

### `GET /api/employees/export` (Employee Master)
- **`WHERE e.id <> $1` excluded `MAIN_ADMIN_ID=1`.** **Fixed:** no `id` filter; include root admin + all statuses + roles.
- **`@access Private (Admin)` + `// admin-only` + `Confidential - admin only` but `verifyToken, isAdminOrHr`.** **Fixed label.** **Kept `isAdminOrHr`.** ⚠️ *Product decision:* sheet contains `salary`, `PAN`, `Aadhaar`, `passport`, `bank_account`, `bank_ifsc`, `uan/pf/esi`; restrict to `isAdmin` if those must be admin‑only. (HR already reads employees + payroll‑view.)
- **filename server-local** → `istDateString()`. **`pgErrorResponse`.** 

### `GET /api/attendance/export` (Attendance Report) — biggest fix
Replaced inline tally with **`buildEmployeeMonthCells` + `summariseMonthCells`** (same builder as `GET /api/attendance/monthly`):
- **Recorded `absent`/`holiday`/`weekoff`/`wfh` were counted as PRESENT** (`if(!st)absent; else present++`). `attendance.status CHECK(present,absent,half-day,late,holiday,weekoff,wfh)`. **Fixed.**
- **Declared `holidays` ignored; `holidayish_weekoff_sat_worked` unused.** **Fixed:** query `holidays`(`is_active=1`,`date` range); `holidaySet`; holiday not counted as absent + excluded from working days; `holiday` column added.
- **`wfh` divergence.** Was counting approved `wfh_requests`, `attendance.status='wfh'`→present; matrix uses `attendance.status='wfh'`. **Fixed** to match matrix. (`wfh_days`.) NOTE removing `wfh_requests` query.
- **Weekoff ordering** (`weekoff` before `leave`/`wfh`; `st` checks before `weekoff`). **Fixed** via shared builder.
- **`today` server-local.** **Fixed:** `istDateString()` office-timezone.
- **Approved-leave `monthlyLeaveQuota` paid-vs-LOP** was dropped (all approved counted paid-like). **Fixed** (`leaveClass` paid/lop `wcfg.monthlyLeaveQuota`); `leave_days`=paid, `absent_days`=non-leave-absent + LOP, `Absent (LOP)`; `working_days` excludes `weekoff`+`holiday`+`upcoming`.
- **`month`/`year` not validated; `month=13`→`monthNames[12]`=undefined + `undefined.xlsx` + full all-absent sheet.** **Fixed:** `month`1–12 + `year`1900–2999 → **400**; `month=0` no longer `||`→current. `undefined` filename can't occur.
- **`@access Private (Admin)`→`(Admin or HR)`.** `pgErrorResponse`. (active, non-admin.)

### `GET /api/payroll/export` (Salary Register)
- **frontend `exportReportSalary()` ignored `attMonth`.** **Fixed** (`attMonth` + `attYear`; matches `reports.html` note).
- **`month=parseInt||new Date().getMonth()+1`, `year=…getFullYear()`, server-local, not `istMonth/istYear`.** **Fixed:** `istMonth()/istYear()`, `month`1–12 + `year`→**400**, `undefined` can't occur.
- **`pgErrorResponse`.** (Reads `payroll` table only; **not recalculated**; `payroll.month CHECK 1-12`. If payroll isn't generated for `month/year`, empty. **Production currently has no generated `payroll` rows**; generate payroll first. Confirm.) `payment_date DATE`; money numeric. `monthNames[month-1]`.

### `GET /api/leave/export` (Leave Register)
- **`pgErrorResponse`.** 
- **Year filter `to_char(start_date,'YYYY')=$1` only.** **Fixed:** `OR to_char(end_date,'YYYY')=$1` so leave **spanning New Year** appears. (`total_days` is the full `INT`, not the in‑year portion.) 
- (No `approved_at` column exists; `applied_on=created_at`. `status` filter `all`. `JOIN employees`. `total_days INT`. `pgErrorResponse`.) frontend `getTodayIST().slice(0,4)`,`attYear`,`status=all`.
- NOTE year not clamped (`parseInt||istYear`). 

### `GET /api/onboarding/export` (Onboarding/Offboarding)
- **`COALESCE(string_agg…,'All tasks completed')` → `total_tasks==0` showed `All tasks completed` + `progress=0`.** **Fixed:** `CASE WHEN COUNT(t.id)=0 THEN 'No tasks assigned' ELSE 'All tasks completed'`. `pgErrorResponse`. (`type:'number'` fixed globally.) `/export[?type=offboarding]` supported; Reports page exposes onboarding. `employee_processes in_progress/completed`; `process_tasks pending/done`. `started_at/completed_at`. `joining_date`. `status`. **`@access Private (Admin)`+`isAdminOrHr`** (unchanged; note).
- filename `istDateString` server + client `getTodayIST()`. 

### `GET /api/daily-work-logs/export` — NEW (Employee Daily Work Logs → Excel)
- `verifyToken, isAdminOrHr` (org-wide admin/HR). **NOT `blockAdminSelfService`** (AGENTS §6: daily-work-logs exception). **Registered before `GET /:id`.** Uses shared `LOG_SELECT` + `applyDateFilters`. 
- `GET /api/daily-work-logs/export[?start_date=&end_date=&work_date=&employeeId=]`. `YYYY-MM-DD`. `employeeId` int→400. **No row cap** (nothing missed; "old records" appear). 
- Sheet **Daily Work Logs**; columns `Emp ID, Employee Name, Department, Work Date(date), Title, Description, Project, Unit, Assignment, Assigned By, Logged At(datetime), Updated At(datetime)`. `work_date` `dateOnly`. `logged_at/updated_at`. joins `projects`,`project_units`,`work_assignments`,`employees`(`lg`),`employees`(`ab` assigner),`departments`. `daily_work_logs` `UNIQUE(employee_id,work_date,title)`. `pgErrorResponse`. `logAudit data.export`. IST `.xlsx`. 
- `daily_work_logs` schema has **no `hours`/`category`/`status`.**
- **Frontend:** added `Daily Work Logs` button. 

### `qa/rbac-matrix.json`
- Added `daily-work-logs-export` (`GET /api/daily-work-logs/export`, `isAdminOrHr`, admin+hr allow / others 403).

### `public/sw.js`
- `CACHE_NAME` `garchitects-hrms-v20`→`v21`. 

## 2. Explicitly NOT changed (by design / not a code bug; flagged)
- **Salary data is read from `payroll`, not recalculated.** Empty if payroll not generated. **Production `payroll` has no generated rows.** Not a "fix"; generate payroll. 
- **`isAdminOrHr` vs admin-only.** Kept; corrected comments. Admin‑only PAN/Aadhaar/bank+salary + `isAdmin` = product decision. (Employee `isAdminOrHr` already exposes those.) 
- **`attendance.status` `half-day`** (not `half_day`). `half_day` only in summary. 
- **`leave_applications` `ON DELETE CASCADE`.** `approved_at` absent. `total_days INT`. `JOIN employees`. 
- **`holidays.date`,`is_active`,`name`.** 
- **`type:'percent'`.** `0.0"%"`. 
- **`MAIN_ADMIN_ID=1`.** kept for other routes. 
- **Not** rebuilding `GET /api/attendance/monthly`'s server-local `today` (only Excel `/export` uses IST; matrix itself uses server-local `today`). **Not** pushing to `master` (would auto‑deploy production); **not** any DB schema change; **not** any production write. 
- **`pgErrorResponse` `logAudit`** order unchanged (logAudit can't throw; a later `sendWorkbook` failure still logged). `sendWorkbook` inside `try`. 

## 3. Verification
- `node --check` all changed server + client files. `scripts/check-inline-js.cjs`. `node JSON.parse rbac`. 
- `npm run qa:inline`. 
- `npm run qa` (hermetic `npm run qa` full: discover + regression + RBAC + DB invariants, own PG on 5433 + app; **no production**). Results in session. 
- Standalone `buildReportWorkbook()` re-opened with ExcelJS: `type:'number'`→Number, `SUM` totals, `dateOnly`+UTC date cell, `0.0"%"`, `₹`, `Content-Disposition`. 
- No source data modified; no production writes. 

## 4. Recommended next (not done)
- Consider `isAdmin` for Employee Master sensitive columns. `approved_at` on leave. leave-spanning `total_days` split. Clamp leave `year`. `key`... `org` `company_id`. Full `summariseMonthCells` for paid-LOP parity already used. 

## 5. Follow-ups shipped (this pass)
- **Employee Master tightened to isAdmin.** GET /api/employees/export now erifyToken, isAdmin (was isAdminOrHr); @access/subtitle restored admin-only; sensitive PAN/Aadhaar/bank+salary admin-only.
- **leave_applications.approved_at (TIMESTAMP) added** � additive, non-destructive migration on ALL THREE layers (server/schema.sql, server/index.js startup ALTER TABLE � ADD COLUMN IF NOT EXISTS, schemaRepair/unWithSchemaRepair). **Not applied to production.** Set in PUT /api/leave/approve/:id (pproved_at=NOW() on approve / NULL on reject; pproved_at = \NOW()\/\NULL\` JS literal � no \ reuse ? no Postgres \ type inference conflict). Leave Register gains Approved On (pproved_on); pplied_on=created_at.
- **Leave-spanning 	otal_days.** 	otal_days is full application (business days); added days_in_year (calendar-day overlap of start_date..end_date in year) + pplied_on. year filter 	o_char(start_date,'YYYY')=\ OR to_char(end_date,'YYYY')=\.
- **Fixed two pre-existing qa-* harness date flakes** (not app bugs): qa-wfh-tickets 	oday=new Date().toISOString().slice(0,10)?next non-weekoff working day (was UTC-Sunday rejected by POST /api/wfh/apply); qa-db-invariants 
ovYm=curYear-11?next month (POST /api/leave/apply rejects start_date<today). **
pm run qa hermetic 96/96.**
