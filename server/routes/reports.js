const express = require('express');
const router = express.Router();
const { query } = require('../config/database');
const { verifyToken, isAdminOrHr } = require('../middleware/auth');
const { istDateString, istTimeString, istMonth, istYear, dateOnly } = require('../utils/date');

router.get('/dashboard', verifyToken, isAdminOrHr, async (req, res) => {
    try {
        const today = istDateString();
        const now = istTimeString();
        
        const [totalEmp, presentToday, absentToday, pendingLeaves, departments, lateToday, todayRows, pendingProfileUpdates] = await Promise.all([
            query("SELECT COUNT(*) as count FROM employees WHERE status = 'active' AND role != 'admin'"),
            query("SELECT COUNT(*) as count FROM attendance WHERE date = $1 AND status IN ('present', 'late', 'half-day') AND employee_id IN (SELECT id FROM employees WHERE role != 'admin')", [today]),
            query(
                `SELECT COUNT(*) as count FROM employees
                WHERE status = 'active' AND role != 'admin'
                AND NOT EXISTS (SELECT 1 FROM holidays WHERE date = $1)
                AND (
                    id IN (
                        SELECT employee_id FROM attendance
                        WHERE date = $1 AND status = 'absent'
                        AND (remarks IS NULL OR remarks NOT LIKE 'On leave%')
                    )
                    OR (
                        id NOT IN (SELECT employee_id FROM attendance WHERE date = $1)
                        AND $2 > COALESCE((SELECT setting_value FROM company_settings WHERE setting_key = 'office_end_time'), '18:30:00')
                    )
                )`,
                [today, now]
            ),
            query("SELECT COUNT(*) as count FROM leave_applications WHERE status = 'pending'"),
            query("SELECT COUNT(*) as count FROM departments"),
            query("SELECT COUNT(*) as count FROM attendance WHERE date = $1 AND status = 'late' AND employee_id IN (SELECT id FROM employees WHERE role != 'admin')", [today]),
            query(
                `SELECT a.id, a.employee_id, a.check_in, a.check_out, a.status, a.check_in_location,
                 e.first_name, e.last_name, e.employee_id as emp_id, d.name as department_name
                 FROM attendance a
                 JOIN employees e ON a.employee_id = e.id
                 LEFT JOIN departments d ON e.department_id = d.id
                 WHERE a.date = $1 AND e.role != 'admin'
                 ORDER BY a.check_in DESC, e.first_name`,
                [today]
            ),
            query("SELECT COUNT(*) as count FROM profile_update_requests WHERE status = 'pending'")
        ]);
        
        res.json({
            success: true,
            stats: {
                totalEmployees: parseInt(totalEmp.rows[0].count),
                presentToday: parseInt(presentToday.rows[0].count),
                absentToday: parseInt(absentToday.rows[0].count),
                pendingLeaves: parseInt(pendingLeaves.rows[0].count),
                totalDepartments: parseInt(departments.rows[0].count),
                lateToday: parseInt(lateToday.rows[0].count),
                pendingProfileUpdates: parseInt(pendingProfileUpdates.rows[0].count)
            },
            todayAttendance: todayRows.rows
        });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.get('/employees', verifyToken, isAdminOrHr, async (req, res) => {
    try {
        const result = await query(
            `SELECT d.name as department, COUNT(e.id) as count 
            FROM employees e 
            JOIN departments d ON e.department_id = d.id 
            WHERE e.status = 'active' AND e.role != 'admin'
            GROUP BY d.name ORDER BY d.name`
        );
        res.json({ success: true, report: result.rows });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

router.get('/attendance', verifyToken, isAdminOrHr, async (req, res) => {
    try {
        const { month, year } = req.query;
        const m = String(month || istMonth()).padStart(2, '0');
        const y = String(year || istYear());
        const result = await query(
            `SELECT a.status, COUNT(*) as count 
            FROM attendance a 
            WHERE to_char(a.date, 'MM') = $1 AND to_char(a.date, 'YYYY') = $2 
            GROUP BY a.status`,
            [m, y]
        );
        res.json({ success: true, report: result.rows });
    } catch (error) {
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   GET /api/reports/employee-monthly
// @desc    Per-employee report, MONTH-WISE (default: the last 2 months).
//          For every employee and every month in the range: the attendance
//          split (present / late / half day / absent / on leave / WFH), the
//          number of daily work logs, and the work assigned / completed in
//          that month - plus the employee's MOST RECENT check-in / check-out
//          details and their latest daily work log, so the "employee report"
//          answers "what have they been doing?" without leaving the page.
//
// @access  Private (Admin/HR)
router.get('/employee-monthly', verifyToken, isAdminOrHr, async (req, res) => {
    try {
        const months = Math.min(Math.max(parseInt(req.query.months, 10) || 2, 1), 6);
        const now = new Date();
        // The month list: the current month first, then going back.
        const range = [];
        for (let i = 0; i < months; i++) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            range.push({ year: d.getFullYear(), month: d.getMonth() + 1 });
        }
        const from = `${range[range.length - 1].year}-${String(range[range.length - 1].month).padStart(2, '0')}-01`;
        const to = `${range[0].year}-${String(range[0].month).padStart(2, '0')}-${String(new Date(range[0].year, range[0].month, 0).getDate()).padStart(2, '0')}`;

        const [empRes, attRes, logRes, asgRes, leaveRes] = await Promise.all([
            query(`SELECT e.id, e.employee_id, e.first_name, e.last_name, e.email, e.phone,
                          e.status, d.name AS department_name, des.name AS designation_name
                     FROM employees e
                     LEFT JOIN departments d ON d.id = e.department_id
                     LEFT JOIN designations des ON des.id = e.designation_id
                    WHERE e.status = 'active' AND e.role != 'admin'
                    ORDER BY e.first_name, e.last_name`),
            query(`SELECT a.employee_id, to_char(a.date, 'YYYY-MM') AS ym, a.date, a.check_in, a.check_out,
                          a.status, a.check_in_location, a.remarks
                     FROM attendance a
                    WHERE a.date >= $1::date AND a.date <= $2::date
                    ORDER BY a.date DESC, a.check_in DESC NULLS LAST`, [from, to]),
            query(`SELECT dw.employee_id, to_char(dw.work_date, 'YYYY-MM') AS ym, dw.work_date, dw.title, dw.description
                     FROM daily_work_logs dw
                    WHERE dw.work_date >= $1::date AND dw.work_date <= $2::date
                    ORDER BY dw.work_date DESC, dw.id DESC`, [from, to]),
            query(`SELECT wa.assigned_to AS employee_id,
                          to_char(wa.assigned_at, 'YYYY-MM') AS assigned_ym,
                          to_char(wa.completed_at, 'YYYY-MM') AS completed_ym
                     FROM work_assignments wa
                    WHERE (wa.assigned_at >= $1::date AND wa.assigned_at < ($2::date + INTERVAL '1 day'))
                       OR (wa.completed_at >= $1::date AND wa.completed_at < ($2::date + INTERVAL '1 day'))`, [from, to]),
            query(`SELECT la.employee_id, to_char(la.start_date, 'YYYY-MM') AS ym, la.total_days
                     FROM leave_applications la
                    WHERE la.status = 'approved' AND la.end_date >= $1::date AND la.start_date <= $2::date`, [from, to])
        ]);

        const keyOf = (m) => `${m.year}-${String(m.month).padStart(2, '0')}`;
        const employees = empRes.rows.map(e => {
            const months = {};
            range.forEach(m => {
                months[keyOf(m)] = {
                    year: m.year, month: m.month,
                    present: 0, late: 0, half_day: 0, absent: 0, leave: 0, wfh: 0,
                    work_logs: 0, assigned: 0, completed: 0
                };
            });
            return Object.assign({}, e, { months, latest_attendance: null, latest_work_log: null });
        });
        const byId = new Map(employees.map(e => [e.id, e]));

        attRes.rows.forEach(r => {
            const emp = byId.get(r.employee_id);
            if (!emp) return;
            const m = emp.months[r.ym];
            if (!m) return;
            const st = r.status;
            if (st === 'present') m.present++;
            else if (st === 'late') m.late++;
            else if (st === 'half-day') m.half_day++;
            else if (st === 'absent') m.absent++;
            else if (st === 'wfh') m.wfh++;
            // The most recent check-in / check-out details for this employee.
            if (!emp.latest_attendance) {
                emp.latest_attendance = {
                    date: dateOnly(r.date),
                    check_in: r.check_in,
                    check_out: r.check_out,
                    status: st,
                    location: r.check_in_location || null,
                    remarks: r.remarks || null
                };
            }
        });

        logRes.rows.forEach(r => {
            const emp = byId.get(r.employee_id);
            if (!emp) return;
            const m = emp.months[r.ym];
            if (m) m.work_logs++;
            if (!emp.latest_work_log) {
                emp.latest_work_log = { date: dateOnly(r.work_date), title: r.title, description: r.description };
            }
        });

        asgRes.rows.forEach(r => {
            const emp = byId.get(r.employee_id);
            if (!emp) return;
            if (r.assigned_ym && emp.months[r.assigned_ym]) emp.months[r.assigned_ym].assigned++;
            if (r.completed_ym && emp.months[r.completed_ym]) emp.months[r.completed_ym].completed++;
        });

        leaveRes.rows.forEach(r => {
            const emp = byId.get(r.employee_id);
            if (!emp) return;
            const m = emp.months[r.ym];
            if (m) m.leave += parseInt(r.total_days || 0, 10) || 0;
        });

        res.json({
            success: true,
            months: range.map(m => ({ year: m.year, month: m.month, key: keyOf(m) })),
            from, to,
            employees
        });
    } catch (error) {
        console.error('Employee monthly report error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// @route   GET /api/reports/work-assignments
// @desc    Work assignment report: status summary, per-employee, per-project,
//          plus the 10 most recent assignments.
// @access  Private (Admin)
router.get('/work-assignments', verifyToken, isAdminOrHr, async (req, res) => {
    try {
        // Optional month range (?months=2 -> the current month and the one
        // before it). An assignment belongs to the range when it was ASSIGNED
        // in it or COMPLETED in it - the same rule the per-employee monthly
        // report uses, so the two never disagree.
        const months = Math.min(Math.max(parseInt(req.query.months, 10) || 0, 0), 12);
        let rangeFilter = '';
        let rangeParams = [];
        if (months > 0) {
            const now = new Date();
            const from = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
            const to = new Date(now.getFullYear(), now.getMonth() + 1, 0);
            rangeFilter = ` AND ((wa.assigned_at >= $1::date AND wa.assigned_at <= $2::date)
                             OR (wa.completed_at >= $1::date AND wa.completed_at <= $2::date))`;
            rangeParams = [dateOnly(from), dateOnly(to)];
        }
        const openFilter = `wa.status IN ('assigned','in_progress','blocked')`;
        const [byStatus, byEmployee, byProject, recent] = await Promise.all([
            query(`SELECT wa.status, COUNT(*)::int as count FROM work_assignments wa WHERE 1=1${rangeFilter} GROUP BY wa.status`, rangeParams),
            query(
                `SELECT at2.id AS employee_ref, at2.employee_id, at2.first_name, at2.last_name,
                        SUM(CASE WHEN ${openFilter} THEN 1 ELSE 0 END)::int as open_count,
                        SUM(CASE WHEN wa.status = 'completed' THEN 1 ELSE 0 END)::int as completed_count,
                        COUNT(*)::int as total
                 FROM work_assignments wa
                 JOIN employees at2 ON at2.id = wa.assigned_to
                 WHERE 1=1${rangeFilter}
                 GROUP BY at2.id, at2.employee_id, at2.first_name, at2.last_name
                 ORDER BY open_count DESC, at2.first_name`, rangeParams
            ),
            query(
                `SELECT COALESCE(p.name, 'No project') as project,
                        COUNT(*)::int as total,
                        SUM(CASE WHEN ${openFilter} THEN 1 ELSE 0 END)::int as open_count,
                        SUM(CASE WHEN wa.status = 'completed' THEN 1 ELSE 0 END)::int as completed_count
                 FROM work_assignments wa
                 LEFT JOIN projects p ON p.id = wa.project_id
                 WHERE 1=1${rangeFilter}
                 GROUP BY p.id, p.name
                 ORDER BY total DESC`, rangeParams
            ),
            query(
                `SELECT wa.id, wa.title, wa.status, wa.due_date, wa.completed_at, wa.created_at,
                        at2.id AS assignee_ref,
                        at2.first_name as assignee_first, at2.last_name as assignee_last,
                        at2.employee_id as assignee_code,
                        ab.first_name as assigner_first, ab.last_name as assigner_last,
                        COALESCE(p.name, '') as project_name
                 FROM work_assignments wa
                 JOIN employees at2 ON at2.id = wa.assigned_to
                 JOIN employees ab ON ab.id = wa.assigned_by
                 LEFT JOIN projects p ON p.id = wa.project_id
                 WHERE 1=1${rangeFilter}
                 ORDER BY wa.created_at DESC
                 LIMIT 10`, rangeParams
            )
        ]);
        res.json({
            success: true,
            report: {
                byStatus: byStatus.rows,
                byEmployee: byEmployee.rows,
                byProject: byProject.rows,
                recent: recent.rows
            }
        });
    } catch (error) {
        console.error('Work assignments report error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

module.exports = router;
