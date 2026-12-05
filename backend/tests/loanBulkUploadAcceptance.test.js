const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const XLSX = require("xlsx");

const root = path.resolve(__dirname, "..", "..");
const read = (relativePath) => fs.readFileSync(path.resolve(root, relativePath), "utf8");
const { templateBuffer, prepareLoanWorkbook, importOpeningLoans } = require("../src/services/loanBulkImportService");
const { buildAmortizationSchedule } = require("../src/services/loanProfileService");

test("ZERMATT Loans preserve controlled Excel opening-balance import under the revised operating policy", () => {
  const routes = read("backend/src/routes/loanRoutes.js");
  const service = read("backend/src/services/loanBulkImportService.js");
  const loansUi = read("src/pages/Loans.jsx");
  const bulkUi = read("src/pages/LoanBulkUpload.jsx");
  const profile = read("backend/src/services/loanProfileService.js");

  for (const route of [
    'router.get("/bulk/template"',
    'router.post("/bulk/preview"',
    'router.post("/bulk/import"',
  ]) {
    assert.ok(routes.includes(route), `missing loan bulk route: ${route}`);
  }
  assert.ok(routes.includes('requirePermission("payroll.manage")'), "opening loan bulk upload must require payroll.manage");
  assert.ok(routes.includes('upload.single("file")'), "bulk loan preview/import must accept controlled Excel upload");

  for (const control of [
    "prepareLoanWorkbook",
    "importOpeningLoans",
    "LOAN_IMPORT_VALIDATION_FAILED",
    "Likely duplicate of existing loan",
    "Opening recovered before CHRiS",
    "validateLoanPurpose({ organizationId, purpose: purposeRaw, prismaClient })",
    "ACTIVE loan cannot be imported for payroll recovery",
  ]) {
    assert.ok(service.includes(control), `missing loan import control: ${control}`);
  }

  assert.ok(service.includes("rows.every((row) => row.valid)") === false, "service should not pretend preview-state logic lives inside import service");
  assert.ok(service.includes("prismaClient.$transaction"), "financial loan import must be atomic");
  assert.ok(service.includes('action: "LOAN_BULK_OPENING_IMPORT"'), "bulk import must be audited");
  assert.ok(service.includes("Interest Rate must be blank or 0"), "ZERMATT bulk import must reject non-zero interest");

  const workbook = XLSX.read(templateBuffer(), { type: "buffer" });
  assert.ok(workbook.SheetNames.includes("Instructions"));
  assert.ok(workbook.SheetNames.includes("Loans"));
  assert.ok(workbook.SheetNames.includes("Loan Policies"));
  const policyRows = XLSX.utils.sheet_to_json(workbook.Sheets["Loan Policies"], { header: 1 });
  assert.equal(policyRows.length, 9, "template must contain heading plus eight ZERMATT loan policies");
  assert.ok(policyRows.slice(1).every((row) => Number(row[1]) === 0), "all ZERMATT template policies must be 0% interest");

  assert.ok(loansUi.includes("Opening Loan Upload"), "Loans dashboard must expose the legacy/opening-balance import action distinctly from new approved-loan recording");
  assert.ok(loansUi.includes("Maintain legacy/opening payroll balances"), "Opening Loan Upload must be described as a historical balance tool");
  assert.ok(loansUi.includes("setShowBulkUpload(true)"), "Opening Loan Upload must be clickable from Loans");
  assert.ok(bulkUi.includes("Validate / Preview"), "bulk workflow must preview before import");
  assert.ok(bulkUi.includes("Import Validated Workbook"), "bulk workflow must expose explicit import action");
  assert.ok(bulkUi.includes("preview?.importAllowed"), "UI must block import until all rows validate");
  assert.ok(bulkUi.includes("Download CHRiS Template"), "bulk workflow must provide a reusable Excel template");

  const openingSchedule = buildAmortizationSchedule({
    principalAmount: 350000,
    installmentAmount: 50000,
    recoveryStartDate: "2026-01-01",
    openingRecoveredAmount: 100000,
    recoveries: [],
  });
  assert.equal(openingSchedule.length, 7);
  assert.equal(openingSchedule[0].status, "PAID");
  assert.equal(openingSchedule[1].status, "PAID");
  assert.equal(openingSchedule[2].status, "PENDING");
  assert.ok(profile.includes("openingRecoveredAmount"), "loan profile must distinguish opening recovery from CHRiS payroll history");
  assert.ok(profile.includes("payrollRecoveredAmount"), "loan profile must separately expose CHRiS payroll recoveries");
  assert.ok(openingSchedule.slice(0, 2).every((entry) => entry.paymentSource === "LEGACY_OPENING_BALANCE_FALLBACK"));
  assert.ok(openingSchedule.every((entry) => entry.paymentSource !== "APPROVED_PAYROLL"), "opening balance cannot fabricate approved payroll history");

  console.log("PASS: ZERMATT controlled opening-loan bulk upload gate passed.");
});

test("opening-loan preview validates tenant, policy, interest and the recovered balance before writes", async () => {
  const organizationId = "fictional-zermatt";
  const common = {
    "Employee Number": "SYN001", "Loan Type": "Staff Loan", "Principal Amount": 100000,
    "Outstanding Balance": 60000, "Amount Already Recovered": 40000,
    "Monthly Installment": 10000, "Status": "ACTIVE", "Application Date": "2026-08-11",
    "Disbursed Date": "2026-08-12", "Recovery Start Date": "2026-09-01",
  };
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
    { ...common, "Source Reference": "VALID" },
    { ...common, "Loan Type": "Private policy", "Source Reference": "BAD-POLICY" },
    { ...common, "Employee Number": "SYN-OTHER-TENANT", "Source Reference": "BAD-TENANT" },
    { ...common, "Amount Already Recovered": 20000, "Interest Rate": 5, "Source Reference": "BAD-BALANCE" },
  ]), "Loans");
  const prismaClient = {
    organization: { async findUnique({ where }) {
      assert.equal(where.id, organizationId);
      return { slug: "zermatt-liquor-limited" };
    } },
    employee: { async findMany({ where }) {
      assert.equal(where.organizationId, organizationId);
      return [{ id: "employee", employeeNumber: "SYN001", status: "ACTIVE", firstName: "Fictional" }];
    } },
    async $queryRawUnsafe(sql, tenant) {
      assert.match(sql, /WHERE l\."organizationId"=\$1/);
      assert.equal(tenant, organizationId);
      return [];
    },
    async $transaction() { assert.fail("Invalid rows must block the write transaction"); },
  };
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
  const [valid, policy, otherTenant, mismatched] = await prepareLoanWorkbook({ organizationId, buffer, prismaClient });
  assert.equal(valid.valid, true);
  assert.equal(valid.input.outstandingAmount, 60000);
  assert.equal(valid.input.recoveredAmount, 40000);
  assert.match(policy.errors.join(" "), /approved ZERMATT loan policy/);
  assert.match(otherTenant.errors.join(" "), /not found in this organization/);
  assert.match(mismatched.errors.join(" "), /zero-interest/);
  assert.match(mismatched.errors.join(" "), /does not reconcile/);
  await assert.rejects(
    importOpeningLoans({ organizationId, prismaClient, rows: [valid, policy, otherTenant, mismatched] }),
    { code: "LOAN_IMPORT_VALIDATION_FAILED" },
  );
});
