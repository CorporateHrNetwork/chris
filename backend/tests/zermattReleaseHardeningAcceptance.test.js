const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..", "..");
const read = (relativePath) => fs.readFileSync(path.resolve(root, relativePath), "utf8");

test("Leave Allowance uses scheduled regular pay, independent of historic reference and prorated actual pay", () => {
  const { calculateLeaveAllowanceFromPayrollLine, eligibilityForPeriod } = require("../src/services/zermattLeaveAllowanceService");
  const line = {
    grossPay: 120000,
    details: {
      scheduledMonthlyGross: 250000,
      structuredGross: 250000,
      salaryStructure: { basic: 125000 },
      referenceMonthlyGross: 900000,
    },
  };
  const calculated = calculateLeaveAllowanceFromPayrollLine(line);
  assert.equal(calculated.monthlyBasicSalary, 125000);
  assert.equal(calculated.annualBasicSalary, 1500000);
  assert.equal(calculated.leaveAllowance, 150000);
  assert.equal(calculated.ratePercent, 10);
  assert.equal(calculateLeaveAllowanceFromPayrollLine({ grossPay: 120000, details: {} }), null);
  const period = { hireDate: "2026-09-18", periodStart: "2027-09-01", periodEnd: "2027-09-30" };
  assert.equal(eligibilityForPeriod({ ...period, employmentType: "Full-Time" }).eligible, true);
  assert.equal(eligibilityForPeriod({ ...period, employmentType: "Part-time" }).eligible, false);

  const routes = read("backend/src/routes/zermattLeaveAllowanceRoutes.js");
  for (const [action, handler] of [["preview", "previewLeaveAllowanceReferenceWorkbook"], ["import", "importLeaveAllowanceReferenceWorkbook"]]) {
    const route = routes.slice(routes.indexOf(`"/benefits/leave-allowance/reference-${action}"`));
    assert.match(route, /^"[^"]+",\s*zermattOnly,\s*requirePermission\("payroll.manage"\)/);
    assert.match(route, new RegExp(handler + "\\(\\{\\s*organizationId: req\\.auth\\.organizationId"));
  }
});

test("exact payroll component identity and correction controls remain intact", () => {
  const inputUi = read("src/pages/payroll/PayrollComponentsManaged.jsx");
  const payrollUi = read("src/pages/payroll/PayrollIntegratedManaged.jsx");
  const routes = read("backend/src/routes/payrollRoutes.js");
  assert.ok(inputUi.includes("onEdit={editVariableInput}"));
  assert.ok(inputUi.includes("onDelete={deleteVariableInput}"));
  assert.ok(inputUi.includes("scrollIntoView"));
  assert.ok(routes.includes('router.delete("/variable-inputs/:id"'));
  assert.ok(routes.includes('router.delete("/deduction-plans/:id"'));
  assert.ok(payrollUi.includes("payrollLineComponentLabel"));
  assert.ok(!payrollUi.includes('PayslipLedgerRow label="Other Deductions"'));
  assert.ok(!payrollUi.includes('PayslipLedgerRow label="Other Earnings"'));
});

test("Employment Level reselection uses active catalogue and correct API contract", () => {
  const profile = read("src/components/employees/EmployeeProfile.jsx");
  assert.ok(profile.includes('apiRequest("/api/employees/career/employment-levels")'));
  assert.match(profile, /const submittedLevelEffectiveFrom = submittedField\("employmentLevelEffectiveDate", employmentLevelForm\.effectiveDate\)/);
  assert.match(profile, /effectiveFrom: submittedLevelEffectiveFrom/);
  assert.ok(profile.includes('method: "PUT"'));
  assert.ok(profile.includes(".join(\" — \")"));
});

test("loan pause/reactivation controls are available at account and installment level", () => {
  const loans = read("src/pages/Loans.jsx");
  const profile = read("src/pages/LoanProfile.jsx");
  const routes = read("backend/src/routes/loanRoutes.js");
  const service = read("backend/src/services/loanProfileService.js");
  assert.ok(loans.includes("Unpause Loan"));
  assert.ok(profile.includes("reactivateInstallment"));
  assert.ok(profile.includes('row.status === "PAUSED"'));
  assert.match(profile, /row\.status === "PAUSED"\s*\? <button[^\n]*onClick=\{\(\) => reactivateInstallment\(row\)\}[^\n]*"Unpause"/);
  assert.ok(routes.includes("/:id/amortization/reactivate"));
  assert.ok(service.includes("reactivatePausedLegacyInstallment"));
  assert.ok(service.includes('"REACTIVATED"'));
});

test("payslip and exit controls retain hardened behavior", () => {
  const payrollUi = read("src/pages/payroll/PayrollIntegratedManaged.jsx");
  const exitService = read("backend/src/services/exitRegisterService.js");
  assert.ok(payrollUi.includes('document.createElement("iframe")'), "payslip printing must use hidden same-origin iframe");
  assert.ok(!payrollUi.includes('window.open("", "_blank")'), "popup print path must not return");
  assert.ok(exitService.includes("employeeExitProcess"));
  assert.ok(exitService.includes('status: "COMPLETED"'));
  assert.ok(exitService.includes("completedAt"));
});

console.log("PASS: Zermatt release hardening acceptance gate passed.");

