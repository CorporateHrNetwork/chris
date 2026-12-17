const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

test("Zermatt month-end payroll guards accept either reactivation or HR days in the same period", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE organizations(id text, slug text);
      CREATE TABLE employees(id text, "organizationId" text, status text, "exitDate" timestamp);
      CREATE TABLE employee_exit_processes("organizationId" text, "employeeId" text, status text, "lastWorkingDay" timestamp);
      CREATE TABLE employee_lifecycle_events(id text, "organizationId" text, "employeeId" text, "eventType" text, "effectiveDate" timestamp, "createdAt" timestamp);
      CREATE TABLE attendance_payroll_inputs("organizationId" text, "employeeId" text, "periodStart" date, "periodEnd" date, "workedDays" numeric, "recordedByUserId" text);
      CREATE TABLE payroll_periods(id text, "organizationId" text, "periodStart" date, "periodEnd" date);
      CREATE TABLE payroll_runs(id text, "organizationId" text, "periodId" text, status text);
      CREATE TABLE payroll_run_lines(id text, "runId" text, "organizationId" text, "employeeId" text, details jsonb);
      INSERT INTO organizations VALUES ('org','zermatt-liquor-limited');
      INSERT INTO employees VALUES ('employee','org','INACTIVE',NULL);
      INSERT INTO payroll_periods VALUES ('nov','org','2026-11-01','2026-11-30');
      INSERT INTO payroll_runs VALUES ('run','org','nov','DRAFT');
      INSERT INTO employee_lifecycle_events VALUES ('d','org','employee','DEACTIVATED','2026-11-09','2026-11-23');
    `);
    for (const migration of ["20261211143000_allow_documented_exit_month_payroll", "20261218120000_allow_reactivated_and_hr_worked_days_payroll"]) {
      await db.exec(fs.readFileSync(path.join(__dirname, "../prisma/migrations", migration, "migration.sql"), "utf8"));
    }
    await db.exec(`
      CREATE TRIGGER guard_line BEFORE INSERT OR UPDATE ON payroll_run_lines FOR EACH ROW EXECUTE FUNCTION chris_guard_deactivated_payroll_line();
      CREATE TRIGGER guard_approval BEFORE UPDATE OF status ON payroll_runs FOR EACH ROW EXECUTE FUNCTION chris_guard_deactivated_payroll_approval();
      INSERT INTO employee_lifecycle_events VALUES ('r','org','employee','REACTIVATED','2026-12-01','2026-11-26');
      INSERT INTO attendance_payroll_inputs VALUES ('org','employee','2026-12-01','2026-12-31',9,'hr');
    `);
    const insert = () => db.exec("INSERT INTO payroll_run_lines VALUES ('line','run','org','employee','{}')");
    const approve = () => db.exec("UPDATE payroll_runs SET status='APPROVED' WHERE id='run'");
    await assert.rejects(insert(), /DEACTIVATED_EMPLOYEE_PAYROLL_EXCLUDED/);

    await db.exec(`UPDATE employee_lifecycle_events SET "effectiveDate"='2026-11-01' WHERE id='r'`);
    await insert();
    await approve();

    await db.exec(`
      DELETE FROM payroll_run_lines;
      DELETE FROM employee_lifecycle_events WHERE id='r';
      UPDATE payroll_runs SET status='DRAFT' WHERE id='run';
      INSERT INTO attendance_payroll_inputs VALUES ('org','employee','2026-11-01','2026-11-30',9,'hr');
    `);
    await insert();
    await db.exec(`DELETE FROM attendance_payroll_inputs WHERE "periodStart"='2026-11-01'`);
    await assert.rejects(approve(), /DEACTIVATED_EMPLOYEE_PAYROLL_EXCLUDED/);
    await db.exec(`INSERT INTO attendance_payroll_inputs VALUES ('org','employee','2026-11-01','2026-11-30',9,'hr')`);
    await approve();
  } finally {
    await db.close();
  }
});
