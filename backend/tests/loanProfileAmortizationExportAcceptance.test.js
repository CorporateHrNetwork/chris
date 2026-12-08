const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..", "..");
const read = (relativePath) => fs.readFileSync(path.resolve(root, relativePath), "utf8");
const { buildAmortizationSchedule } = require("../src/services/loanProfileService");
const { exportIndividualLoan, exportBulkLoans } = require("../src/services/loanReportExportService");

test("ZERMATT loans expose zero-interest profiles, amortization and individual/bulk exports", () => {
  const policies = read("backend/src/services/loanPolicyService.js");
  const profile = read("backend/src/services/loanProfileService.js");
  const exportsService = read("backend/src/services/loanReportExportService.js");
  const routes = read("backend/src/routes/loanRoutes.js");
  const revisedRoutes = read("backend/src/routes/zermattFinancialSupportRoutes.js");
  const editRoutes = read("backend/src/routes/payrollLiabilityEditRoutes.js");
  const loansUi = read("src/pages/Loans.jsx");
  const profileUi = read("src/pages/LoanProfile.jsx");

  for (const name of [
    "Staff Loan",
    "Car Loan",
    "School Loan",
    "Accommodation Loan",
    "Building Project Loan",
    "Medical Support Loan",
    "Marriage Loan",
    "Education Loan",
  ]) {
    assert.ok(policies.includes(`"${name}"`), `missing ZERMATT loan policy: ${name}`);
  }
  assert.ok(policies.includes("interestRatePercent: 0"), "ZERMATT loan policy catalogue must be zero-interest");
  assert.ok(policies.includes("INVALID_ZERMATT_LOAN_POLICY"), "ZERMATT loan purposes must be server-validated");
  assert.ok(revisedRoutes.includes("validateLoanPurpose"), "new approved/disbursed and top-up loan records must validate ZERMATT loan purpose");
  assert.ok(editRoutes.includes("validateLoanPurpose"), "historical loan edits must validate ZERMATT loan purpose");

  for (const expected of [
    "buildAmortizationSchedule",
    "interestRatePercent: 0",
    "totalInterest: 0",
    "APPROVED_PAYROLL_OR_RECORDED_EXTERNAL_SETTLEMENT",
    "MONTH_END_FROM_RECOVERY_START",
    "historicalRecoveriesImmutable: true",
    'FROM "payroll_loan_recoveries"',
  ]) {
    assert.ok(profile.includes(expected), `loan profile/amortization control missing: ${expected}`);
  }

  const schedule = buildAmortizationSchedule({
    principalAmount: 350000,
    installmentAmount: 50000,
    recoveryStartDate: "2026-09-01",
    recoveries: [],
  });
  assert.equal(schedule.length, 7, "350,000 at 50,000 monthly must create seven installments");
  assert.equal(schedule[0].dueDate, "2026-09-30", "first recovery should be due at September month-end");
  assert.equal(schedule[6].principalAmount, 50000, "final installment should recover the remaining principal only");
  assert.equal(schedule.reduce((sum, row) => sum + row.interestAmount, 0), 0, "ZERMATT loan schedule must charge zero interest");
  assert.equal(schedule.reduce((sum, row) => sum + row.totalDeduction, 0), 350000, "planned deductions must equal principal at zero interest");

  for (const expected of [
    'router.get("/policies"',
    'router.get("/reports/export"',
    'router.get("/:id/profile"',
    'router.get("/:id/export"',
    '"xlsx", "csv", "pdf"',
  ]) {
    assert.ok(routes.includes(expected), `loan profile/export route missing: ${expected}`);
  }

  assert.ok(exportsService.includes('bookType: "xlsx"'), "Excel export must be generated");
  assert.ok(exportsService.includes('contentType: "text/csv; charset=utf-8"'), "CSV export must be generated");
  assert.ok(exportsService.includes('contentType: "application/pdf"'), "PDF export must be generated");
  assert.ok(exportsService.includes('"Loan Summary"'), "individual Excel must include Loan Summary sheet");
  assert.ok(exportsService.includes('"Amortization"'), "individual Excel must include Amortization sheet");
  assert.ok(exportsService.includes('"Recoveries"'), "individual Excel must include Recoveries sheet");
  assert.ok(exportsService.includes('"Loan Portfolio"'), "bulk Excel must include Loan Portfolio sheet");

  const sampleProfile = {
    loan: {
      loanNumber: "LN-ZLL000001-TEST",
      employeeNumber: "ZLL000001",
      employeeName: "Test Employee",
      principalAmount: 350000,
      recoveredAmount: 0,
      outstandingAmount: 350000,
      installmentAmount: 50000,
      totalRepayable: 350000,
      termMonths: 7,
      status: "ACTIVE",
      purpose: "Staff Loan",
      recoveryStartDate: "2026-09-01",
    },
    amortizationSchedule: schedule,
    recoveries: [],
  };
  for (const format of ["xlsx", "csv", "pdf"]) {
    const individual = exportIndividualLoan(sampleProfile, format);
    assert.ok(Buffer.isBuffer(individual.buffer) && individual.buffer.length > 20, `individual ${format} export must produce file bytes`);
    const bulk = exportBulkLoans([{
      loanId: "1",
      loanNumber: "LN-ZLL000001-TEST",
      employeeNumber: "ZLL000001",
      employeeName: "Test Employee",
      purpose: "Staff Loan",
      principalAmount: 350000,
      recoveredAmount: 0,
      outstandingAmount: 350000,
      installmentAmount: 50000,
      termMonths: 7,
      status: "ACTIVE",
    }], format);
    assert.ok(Buffer.isBuffer(bulk.buffer) && bulk.buffer.length > 20, `bulk ${format} export must produce file bytes`);
  }

  assert.ok(loansUi.includes("Loan Policy / Purpose"), "Loans form must expose controlled loan policy selection");
  assert.match(loansUi, /<select[^>]*value=\{form\.purpose\}[^>]*required>[\s\S]*loanPolicies\.map\(/, "Loans form must require a purpose from its policy selector");
  assert.match(loansUi, /onClick=\{\(\) => setSelectedLoanProfile\(loan\.id\)\}>View Profile</);
  assert.match(loansUi, /onClick=\{\(\) => exportBulk\("xlsx"\)\}/, "Loan Register must expose bulk XLSX export");
  assert.ok(loansUi.includes("Export CSV"), "Loan Register must expose bulk CSV export");
  assert.ok(loansUi.includes("Export PDF"), "Loan Register must expose bulk PDF export");
  assert.ok(loansUi.includes("apiDownload(`/api/loans/reports/export?format=${format}&view=${completedOnly ? \"completed\" : \"active\"}`)"), "bulk loan exports must preserve the current register");

  assert.ok(profileUi.includes("Loan Amortization Schedule"), "individual profile must display amortization schedule");
  assert.ok(profileUi.includes("Repayment History"), "individual profile must display repayment history");
  assert.ok(profileUi.includes("Next scheduled payment"), "individual profile must display next repayment");
  assert.ok(profileUi.includes("/export?format=${format}"), "individual loan report export wiring missing");

  console.log("PASS: ZERMATT loan profile, amortization and reporting gate passed.");
});
