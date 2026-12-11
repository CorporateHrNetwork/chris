async function lockExitPayroll(db, organizationId) {
  await db.$queryRawUnsafe(
    "SELECT 1 FROM pg_advisory_xact_lock(hashtext($1), hashtext('zermatt_exit_payroll'))",
    organizationId
  );
}

async function assertExitPayrollCoverage(db, organizationId, runId) {
  await lockExitPayroll(db, organizationId);
  const exceptions = await db.$queryRawUnsafe(
    `SELECT e."employeeNumber"
       FROM payroll_runs r
       JOIN payroll_periods p ON p.id = r."periodId" AND p."organizationId" = r."organizationId"
       JOIN employees e ON e."organizationId" = r."organizationId"
         AND e."exitDate"::date BETWEEN p."periodStart" AND p."periodEnd"
       LEFT JOIN payroll_run_lines l ON l."runId" = r.id AND l."organizationId" = r."organizationId" AND l."employeeId" = e.id
       LEFT JOIN attendance_payroll_inputs a ON a."organizationId" = e."organizationId" AND a."employeeId" = e.id
         AND a."periodStart" = p."periodStart" AND a."periodEnd" = p."periodEnd"
       WHERE r."organizationId" = $1 AND r.id = $2
         AND NOT EXISTS (
           SELECT 1 FROM employee_lifecycle_events event
            WHERE event."organizationId" = e."organizationId" AND event."employeeId" = e.id
              AND event."eventType" = 'DEACTIVATED'
              AND event."effectiveDate"::date BETWEEN date_trunc('month', p."periodStart")::date AND p."periodEnd"
         )
         AND (
           EXISTS (
             SELECT 1 FROM employee_exit_processes x
             JOIN exit_settlements s ON s."exitProcessId" = x.id AND s."organizationId" = x."organizationId"
             WHERE x."organizationId" = e."organizationId" AND x."employeeId" = e.id AND x.status = 'COMPLETED'
               AND x."lastWorkingDay" = e."exitDate"
               AND s.status IN ('APPROVED','PAYMENT_PENDING','PARTIALLY_PAID','PAID') AND s."finalSalary" > 0
           ) IS DISTINCT FROM (l.id IS NULL)
           OR (l.id IS NOT NULL AND (
             l.details #>> '{attendance,exitProration,lastWorkingDay}' IS DISTINCT FROM e."exitDate"::date::text
             OR CASE WHEN a."workedDays" IS NULL
               THEN l.details #>> '{attendance,exitProration,source}' IS DISTINCT FROM 'EXIT_LAST_WORKING_DAY'
               ELSE l.details #>> '{attendance,exitProration,source}' IS DISTINCT FROM 'EXIT_VERIFIED_WORKED_DAYS'
                 OR (l.details #>> '{attendance,exitProration,payableDays}')::numeric IS DISTINCT FROM a."workedDays"
             END
           ))
         )
       ORDER BY e."employeeNumber"`,
    organizationId, runId
  );
  if (exceptions.length) {
    throw Object.assign(new Error(
      `Exit salary coverage needs review for ${exceptions.map(row => row.employeeNumber).join(", ")}. Recalculate payroll before proceeding.`
    ), { code: "PAYROLL_EXIT_COVERAGE_RECALCULATION_REQUIRED", statusCode: 409 });
  }
}

module.exports = { lockExitPayroll, assertExitPayrollCoverage };
