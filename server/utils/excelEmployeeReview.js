// Multi-sheet "per-employee monthly review" workbook (one employee + one month).
// NOT the shared single-sheet buildReportWorkbook - a full review pack.
const ExcelJS = require('exceljs');
const { dateOnly, TIMEZONE } = require('./date');

const BRAND = 'FF4F46E5', BANNER = 'FF312E81', SUBTLE = 'FFEEF2FF', BORDER = 'FFCBD5E1';

function fmtTs(d) { const x = d instanceof Date ? d : new Date(d); const o = { timeZone: TIMEZONE }; return `${x.toLocaleDateString('en-GB', { ...o, day: '2-digit', month: 'short', year: 'numeric' })} ${x.toLocaleTimeString('en-GB', { ...o, hour: '2-digit', minute: '2-digit', hour12: false })}`; }
function sheetName(s) { return String(s || 'Sheet').replace(/[\\/*?:[\]]/g, '').substring(0, 31) || 'Sheet'; }
function border(c) { c.border = { top: { style: 'thin', color: { argb: BORDER } }, left: { style: 'thin', color: { argb: BORDER } }, bottom: { style: 'thin', color: { argb: BORDER } }, right: { style: 'thin', color: { argb: BORDER } } }; }

function addSheet(wb, name, headers, rows) {
    const ws = wb.addWorksheet(sheetName(name), { views: [{ state: 'frozen', ySplit: 1 }] });
    const h = ws.getRow(1); headers.forEach((t, i) => { const c = h.getCell(i + 1); c.value = t; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } }; border(c); }); h.height = 20;
    rows.forEach((r, ri) => { const row = ws.getRow(ri + 2); headers.forEach((t, i) => { const c = row.getCell(i + 1); let v = r[i]; if (v === null || v === undefined) v = ''; c.value = v; border(c); }); });
    if (headers.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
    headers.forEach((t, i) => { let max = t.length; for (const r of rows) { const v = r[i]; const len = v === null || v === undefined ? 0 : String(v).length; if (len > max) max = len; } ws.getColumn(i + 1).width = Math.min(Math.max(max + 2, 11), 45); });
    return ws;
}

// ---- helpers for hours / breaks ----
function hm(v) { const s = String(v || '').split(':'); const h = parseInt(s[0], 10) || 0, m = parseInt(s[1], 10) || 0, sec = parseInt(s[2], 10) || 0; return h * 3600 + m * 60 + sec; }
function breakSeconds(a) { let total = 0; let log = []; try { log = JSON.parse(a.break_log || '[]'); } catch { log = []; }
    (Array.isArray(log) ? log : []).forEach(b => { if (b && b.start && b.end) total += Math.max(0, hm(b.end) - hm(b.start)); });
    if (a.break_start && !a.break_end) { const end = a.check_out ? hm(a.check_out) : hm(a.break_start); total += Math.max(0, end - hm(a.break_start)); }
    return total; }
function hoursWorked(a) { if (!a || !a.check_in || !a.check_out) return ''; const secs = Math.max(0, hm(a.check_out) - hm(a.check_in) - breakSeconds(a)); return Math.round((secs / 3600) * 100) / 100; }
function fmtTime(v) { if (!v) return ''; return String(v).slice(0, 5); }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

async function buildEmployeeMonthReviewWorkbook(d) {
    const wb = new ExcelJS.Workbook(); wb.creator = 'G-Architects HRMS'; wb.created = new Date();
    const company = d.company || 'G Architects';
    const emp = d.employee || {};
    const period = d.period || {};
    const summary = d.summary || {};
    const monthLabel = `${MONTHS[(period.month || 1) - 1] || ''} ${period.year || ''}`.trim();
    const empName = ((emp.first_name || '') + ' ' + (emp.last_name || '')).trim() || emp.employee_id || 'Employee';

    // ---- 1. Review Summary ----
    const sum = wb.addWorksheet('Review Summary');
    sum.mergeCells(1, 1, 1, 6); sum.getCell(1, 1).value = `${company} — Employee Monthly Review`; sum.getCell(1, 1).font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } }; sum.getCell(1, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BANNER } }; sum.getRow(1).height = 30;
    sum.mergeCells(2, 1, 2, 6); sum.getCell(2, 1).value = `${empName} • ${emp.employee_id || ''} • ${emp.designation_name || ''} • ${emp.department_name || ''} • ${monthLabel} • Generated ${fmtTs(new Date())}`; sum.getCell(2, 1).font = { italic: true, color: { argb: 'FF4338CA' } }; sum.getCell(2, 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SUBTLE } };
    const kv = [
        ['Employee', empName], ['Emp ID', emp.employee_id || ''], ['Department', emp.department_name || ''], ['Designation', emp.designation_name || ''], ['Role', emp.role || ''], ['Status', emp.status || ''], ['Reporting Manager', emp.reporting_manager_name || ''], ['Joining Date', emp.joining_date ? dateOnly(emp.joining_date) : ''], ['Month', monthLabel], ['Period Start', period.monthStart || ''], ['Period End', period.monthEnd || ''],
        ['Working Days', (summary.present || 0) + (summary.late || 0) + (summary.halfDay || 0) + (summary.absent || 0) + (summary.leave || 0) + (summary.wfh || 0)],
        ['Present', summary.present || 0], ['Late', summary.late || 0], ['Half Day', summary.halfDay || 0], ['Absent', summary.absent || 0], ['Leave (on-leave)', summary.leave || 0], ['WFH', summary.wfh || 0], ['Week Off', summary.weekoff || 0], ['Holiday', summary.holiday || 0],
        ['Daily Work Logs', (d.workLogs || []).length], ['Assignments (total)', (d.assignments || []).length], ['Assignments open', d.assignmentCounts ? d.assignmentCounts.open : ''], ['Assignments completed', d.assignmentCounts ? d.assignmentCounts.completed : ''], ['Assignments blocked', d.assignmentCounts ? d.assignmentCounts.blocked : ''], ['Leave applications in month', (d.leave || []).length], ['WFH in month', (d.wfh || []).length], ['Public holidays in month', (d.holidays || []).length], ['Projects', (d.projects || []).length]
    ];
    let r = 4; kv.forEach(([k, v]) => { sum.getCell(r, 1).value = k; sum.getCell(r, 1).font = { bold: true }; sum.getCell(r, 2).value = v; border(sum.getCell(r, 1)); border(sum.getCell(r, 2)); r++; });
    sum.getColumn(1).width = 30; sum.getColumn(2).width = 42;

    // ---- 2. Profile ----
    addSheet(wb, 'Profile', ['Field', 'Value'], [
        ['Emp ID', emp.employee_id || ''], ['First Name', emp.first_name || ''], ['Last Name', emp.last_name || ''], ['Email', emp.email || ''], ['Personal Email', emp.personal_email || ''], ['Phone', emp.phone || ''], ['Role', emp.role || ''], ['Status', emp.status || ''], ['Status Reason', emp.status_reason || ''], ['Joining Date', emp.joining_date ? dateOnly(emp.joining_date) : ''], ['Last Working Day', emp.last_working_day ? dateOnly(emp.last_working_day) : ''], ['Department', emp.department_name || ''], ['Designation', emp.designation_name || ''], ['Reporting Manager', emp.reporting_manager_name || ''], ['Secondary Manager', emp.secondary_reporting_manager_name || ''], ['Gender', emp.gender || ''], ['Date of Birth', emp.date_of_birth ? dateOnly(emp.date_of_birth) : ''], ['Blood Group', emp.blood_group || ''], ['Marital Status', emp.marital_status || ''], ['Qualification', emp.qualification || ''], ['Specialization', emp.specialization || ''], ['Languages', emp.languages_spoken || ''], ['Emergency Contact', emp.emergency_contact_name ? emp.emergency_contact_name + ' ' + (emp.emergency_contact || '') : (emp.emergency_contact || '')], ['Current Address', emp.address || ''], ['Permanent Address', emp.permanent_address || ''], ['Total Compensation', emp.salary ?? ''], ['Basic Salary', emp.basic_salary ?? ''], ['UAN', emp.uan_number || ''], ['PF Number', emp.pf_number || ''], ['ESI Number', emp.esi_number || ''], ['PAN', emp.pan_number || ''], ['Aadhaar', emp.aadhaar_number || ''], ['Passport', emp.passport_number || ''], ['Bank Name', emp.bank_name || ''], ['Bank Branch', emp.bank_branch || ''], ['Bank Account', emp.bank_account || ''], ['IFSC', emp.bank_ifsc || '']
    ]);

    // ---- 3. Attendance (daily grid) ----
    const attByDay = {}; (d.attendance || []).forEach(a => { const day = new Date(a.date).getDate(); attByDay[day] = a; });
    const cells = d.cells || {};
    const attRows = [];
    for (let day = 1; day <= (period.days || 31); day++) {
        const c = cells[day] || {}; const a = attByDay[day] || null; const date = `${period.year}-${String(period.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        attRows.push([day, date, new Date(date + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short' }), c.status || '', a ? fmtTime(a.check_in) : '', a ? fmtTime(a.check_out) : '', a ? fmtTime(a.break_start) : '', a ? fmtTime(a.break_end) : '', a ? Math.round(breakSeconds(a) / 60) : 0, a ? hoursWorked(a) : '', a && a.auto_checkout ? 'Yes' : '', a ? (a.checkout_miss_reason || '') : '', a ? (a.check_in_location || '') : '', a ? (a.check_out_location || '') : '', a ? (a.remarks || '') : '', a ? (a.break_log || '') : '']);
    }
    addSheet(wb, 'Attendance', ['Day', 'Date', 'Day', 'Status', 'Check In', 'Check Out', 'Break Start', 'Break End', 'Break (min)', 'Hours Worked', 'Auto Check-out', 'Miss Reason', 'Check-in Location', 'Check-out Location', 'Remarks', 'Break Log'], attRows);

    // ---- 4. Check-ins (raw attendance records) ----
    addSheet(wb, 'Check-ins', ['Date', 'Status', 'Check In', 'Check Out', 'Break Start', 'Break End', 'Break (min)', 'Hours', 'Auto Check-out', 'Miss Reason', 'Check-in Location', 'Check-out Location', 'Check-in Photo', 'Check-out Photo', 'Remarks'],
        (d.attendance || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).map(a => [a.date ? dateOnly(a.date) : '', a.status || '', fmtTime(a.check_in), fmtTime(a.check_out), fmtTime(a.break_start), fmtTime(a.break_end), Math.round(breakSeconds(a) / 60), hoursWorked(a), a.auto_checkout ? 'Yes' : '', a.checkout_miss_reason || '', a.check_in_location || '', a.check_out_location || '', a.photo_token ? 'yes' : '', a.photo_token_checkout ? 'yes' : '', a.remarks || '']));

    // ---- 5. Work Logs ----
    addSheet(wb, 'Work Logs', ['Work Date', 'Title', 'Description', 'Project', 'Unit', 'Assignment', 'Logged At', 'Updated At'],
        (d.workLogs || []).map(l => [l.work_date ? dateOnly(l.work_date) : '', l.title || '', l.description || '', l.project_name || '', l.unit_name || '', l.assignment_title || '', l.logged_at ? dateOnly(l.logged_at) : '', l.updated_at ? dateOnly(l.updated_at) : '']));

    // ---- 6. Assignments ----
    addSheet(wb, 'Assignments', ['Title', 'Status', 'Priority', 'Project', 'Unit', 'Start', 'Due', 'Assigned At', 'Started At', 'Completed At', 'Blocked Reason', 'Cancel Reason', 'Assigned By', 'Description'],
        (d.assignments || []).map(a => [a.title || '', a.status || '', a.priority || '', a.project_name || '', a.unit_name || '', a.start_date ? dateOnly(a.start_date) : '', a.due_date ? dateOnly(a.due_date) : '', a.assigned_at ? dateOnly(a.assigned_at) : '', a.started_at ? dateOnly(a.started_at) : '', a.completed_at ? dateOnly(a.completed_at) : '', a.blocked_reason || '', a.cancel_reason || '', a.assigned_by_name || '', a.description || '']));

    // ---- 7. Leave & WFH ----
    const leaveRows = (d.leave || []).map(l => ['Leave', l.leave_type_name || '', l.start_date ? dateOnly(l.start_date) : '', l.end_date ? dateOnly(l.end_date) : '', l.total_days ?? '', l.status || '', l.reason || '', l.approved_by_name || '', l.approved_at ? dateOnly(l.approved_at) : '', l.approval_remarks || '']);
    const wfhRows = (d.wfh || []).map(w => ['WFH', '', w.start_date ? dateOnly(w.start_date) : '', w.end_date ? dateOnly(w.end_date) : '', w.total_days ?? '', w.status || '', w.reason || '', w.approved_by_name || '', '', '']);
    addSheet(wb, 'Leave & WFH', ['Kind', 'Type', 'Start', 'End', 'Days', 'Status', 'Reason', 'Approved By', 'Approved On', 'Remarks'], [...leaveRows, ...wfhRows]);

    // ---- 8. Holidays ----
    addSheet(wb, 'Holidays', ['Date', 'Name', 'Description'], (d.holidays || []).map(h => [h.date ? dateOnly(h.date) : '', h.name || '', h.description || '']));

    // ---- 9. Projects ----
    addSheet(wb, 'Projects', ['Project', 'Status', 'Customer', 'Unit', 'Assigned At'], (d.projects || []).map(p => [p.name || '', p.status || '', p.customer || '', p.unit_name || '', p.assigned_at ? dateOnly(p.assigned_at) : '']));

    return wb;
}

module.exports = { buildEmployeeMonthReviewWorkbook };
