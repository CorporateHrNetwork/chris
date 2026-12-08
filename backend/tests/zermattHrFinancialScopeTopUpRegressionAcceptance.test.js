const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { assertEmployeeNumberAccess, capabilitySnapshot } = require("../src/services/zermattHrFinancialAccessService");

const root = path.resolve(__dirname, "..", "..");
const read = (relativePath) => fs.readFileSync(path.resolve(root, relativePath), "utf8");

function includesAll(source, values, label) {
  for (const value of values) {
    assert.ok(source.includes(value), `${label}: missing ${value}`);
  }
}

test("HR financial input access checks the tenant, assigned branches, and active branch", async () => {
  const organizationId = "fictional-zermatt";
  const req = { auth: {
    organizationId,
    organization: { slug: "zermatt-liquor-limited" },
    roles: ["Branch HR & Admin Officer"],
    locationScope: "ASSIGNED_LOCATIONS",
    availableLocations: [{ id: "branch-a" }, { id: "branch-b" }],
    activeLocationId: "branch-a",
  } };
  const employeeBranches = new Map([["A001", "branch-a"], ["B001", "branch-b"], ["C001", "branch-c"]]);
  const prismaClient = { employee: { async findFirst({ where }) {
    assert.equal(where.organizationId, organizationId);
    const locationId = employeeBranches.get(where.employeeNumber);
    return locationId ? { employeeNumber: where.employeeNumber, locationId } : null;
  } } };
  const check = (request, employeeNumber) => assertEmployeeNumberAccess({ req: request, employeeNumber, prismaClient });
  assert.equal(capabilitySnapshot(req).canManageLoans, true);
  assert.equal(capabilitySnapshot(req).canDeleteEmployeeFinancialInputs, false);
  assert.equal((await check(req, " a001 ")).locationId, "branch-a");
  await assert.rejects(check(req, "B001"), { code: "HR_FINANCIAL_ACTIVE_BRANCH_MISMATCH" });
  await assert.rejects(check(req, "C001"), { code: "HR_FINANCIAL_LOCATION_ACCESS_DENIED" });
  await assert.rejects(check(req, "OTHER-TENANT"), { code: "EMPLOYEE_NOT_FOUND" });

  const headHr = { auth: { ...req.auth, roles: ["Head HR"], locationScope: "ALL_LOCATIONS", activeLocationId: null } };
  assert.equal(capabilitySnapshot(headHr).canDeleteEmployeeFinancialInputs, true);
  assert.equal((await check(headHr, "C001")).locationId, "branch-c");
});

test("ZERMATT loan top-up remains render-safe and HR financial inputs preserve branch/head-office scope", () => {
  const loansUi = read("src/pages/Loans.jsx");
  const repaymentTerms = read("src/utils/loanRepaymentTerm.js");
  includesAll(repaymentTerms, ["Number.isSafeInteger(installmentCount)", "installmentCount > MAX_REPAYMENT_MONTHS"], "kobo-precision repayment term guard");
  const access = read("backend/src/services/zermattHrFinancialAccessService.js");
  const scopeRoutes = read("backend/src/routes/activeBranchScopeRoutes.js");
  const hrRoutes = read("backend/src/routes/zermattHrPayrollInputRoutes.js");
  const financialRoutes = read("backend/src/routes/zermattFinancialSupportRoutes.js");
  const liabilityRoutes = read("backend/src/routes/payrollLiabilityEditRoutes.js");
  const financialService = read("backend/src/services/zermattFinancialSupportService.js");
  const salaryAdvanceControl = read("backend/src/services/salaryAdvanceControlService.js");
  const salaryRateControl = read("backend/src/services/zermattSalaryRateControlService.js");
  const loanControl = read("backend/src/services/zermattLoanControlService.js");
  const app = read("backend/src/app.js");

  includesAll(loansUi, [
    "MAX_REPAYMENT_MONTHS",
    "Number.isNaN(date.getTime())",
    "plan?.invalidReason",
    "const validPlan = Boolean(plan?.endMonth && !plan.invalidReason)",
    "disabled={Boolean(busy) || !validPlan || !datesInOrder || !validDateCorrection}",
    "Record Approved Top-Up",
    "New cumulative principal",
    "Revised outstanding",
    "No second loan account was created",
  ], "Loan top-up render guard");

  includesAll(access, [
    "BRANCH_HR_ROLES",
    "HEAD_HR_ROLES",
    "canManageEmployeeFinancialInputs",
    "canManageLoans",
    "canDeleteEmployeeFinancialInputs",
    "assertLocationWithinAccess",
    'req.auth?.locationScope === "ALL_LOCATIONS"',
    "availableLocations",
  ], "HR financial access model");

  // Read scoping remains centralized in Active Branch Scope; do not create a
  // second copy of branch/head-office visibility rules in the HR mutation router.
  includesAll(scopeRoutes, [
    '"/payroll/salary-rates"',
    '"/payroll/salary-advances"',
    "activeLocationId",
    "workflowLocationId",
    "payroll_salary_rates",
    "payroll_salary_advances",
    "payroll_loans",
  ], "authoritative active-branch financial read scope");

  includesAll(hrRoutes, [
    'router.get("/payroll/hr-input-capabilities"',
    '"/payroll/salary-rates"',
    '"/payroll/salary-rates/:id"',
    '"/payroll/salary-rates/:id/retire"',
    "requireEmployeeFinancialInputEditor",
    "requireHeadHrFinancialControl",
    "assertEmployeeNumberAccess",
    "assertSalaryRateAccess",
  ], "Scoped salary-rate mutation routes");

  const branchScopeMount = app.indexOf('app.use("/api", activeBranchScopeRoutes);');
  const financialMount = app.indexOf('app.use("/api", zermattFinancialSupportRoutes);');
  const hrInputMount = app.indexOf('app.use("/api", zermattHrPayrollInputRoutes);');
  assert.ok(branchScopeMount >= 0 && financialMount > branchScopeMount && hrInputMount > branchScopeMount, "Active Branch Scope must precede all HR financial write routes");

  includesAll(financialRoutes, [
    'router.post("/loans/approved-disbursed", zermattOnly, requireLoanEditor',
    'router.post("/loans/:id/top-up", zermattOnly, requireLoanEditor',
    "assertEmployeeNumberAccess",
    "assertLoanRecordAccess",
    "requireEmployeeFinancialInputEditor",
  ], "Branch-scoped financial-support recording");

  includesAll(liabilityRoutes, [
    "requireSalaryAdvanceEditor",
    "requireLoanLiabilityEditor",
    "requireSalaryAdvanceDeleteControl",
    "assertSalaryAdvanceAccess",
    "assertLoanRecordAccess",
    "assertEmployeeNumberAccess",
    'router.patch("/payroll/salary-advances/:id"',
    'router.delete("/payroll/salary-advances/:id"',
    'router.patch("/loans/:id"',
  ], "Branch edit / Head HR delete controls");

  includesAll(financialService, [
    "LOAN_APPROVED_DISBURSED_RECORDED_BY_HR",
    "LOAN_TOPUP_APPROVED_DISBURSED_MERGED_BY_HR",
    "SALARY_ADVANCE_APPROVED_DISBURSED_RECORDED_BY_HR",
    "markDraftRunsRecalculationRequired",
  ], "Financial-support audit and payroll freshness");
  includesAll(salaryAdvanceControl, [
    "SALARY_ADVANCE_DELETED_BY_HEAD_HR",
    "previousValue",
    "organizationAudit.create",
  ], "Salary Advance delete audit");
  includesAll(salaryRateControl, [
    "SALARY_RATE_CORRECTED_BY_HR",
    "SALARY_RATE_DELETED_BY_HEAD_HR",
    "previousValue",
    "organizationAudit.create",
  ], "Salary Rate audit");
  includesAll(loanControl, [
    "LOAN_DELETED_BY_HEAD_HR",
    "previousValue",
    "organizationAudit.create",
  ], "Loan delete audit");

  console.log("PASS: ZERMATT top-up render safety + branch/head-office HR financial scope gate passed.");
});
