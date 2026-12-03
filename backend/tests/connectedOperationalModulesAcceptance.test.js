const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

function read(relativePath) {
  return fs.readFileSync(path.join(__dirname, "..", "..", relativePath), "utf8");
}

describe("connected operational modules", () => {
  test("sidebar no longer marks requested module children as planned", () => {
    const sidebar = read("src/components/layout/Sidebar/Sidebar.jsx");
    const requiredPaths = [
      "/assets/register", "/assets/categories", "/assets/assignment", "/assets/transfers", "/assets/returns", "/assets/maintenance", "/assets/reports",
      "/reports/recruitment", "/reports/compensation", "/reports/benefits", "/reports/custom",
      "/workflows/approval-inbox", "/workflows/my-requests", "/workflows/templates", "/workflows/approval-chains", "/workflows/delegations", "/workflows/history",
      "/employment-types", "/employment-types/permanent", "/employment-types/contract", "/employment-types/temporary", "/employment-types/probation", "/employment-types/intern-trainee", "/employment-types/expatriate", "/employment-types/custom",
      "/training/programs", "/training/calendar", "/training/employee-training", "/training/learning-records", "/training/assessments", "/training/certifications", "/training/reports",
      "/billing", "/billing/current-plan", "/billing/subscription", "/billing/usage", "/billing/details", "/billing/history", "/billing/invoices",
      "/compensation", "/compensation/salary-structure", "/compensation/grades-levels", "/compensation/salary-bands", "/compensation/reviews", "/compensation/adjustments", "/compensation/promotions", "/compensation/bonuses-incentives", "/compensation/total-rewards",
    ];
    for (const route of requiredPaths) assert.equal((sidebar).includes(`path:\"${route}\"`), true);
  });

  test("legacy child routes are intercepted by live workspaces", () => {
    const workspace = read("src/pages/shared/PlannedWorkspace.jsx");
    assert.equal((workspace).includes('module="ASSETS"'), true);
    assert.equal((workspace).includes('module="WORKFLOWS"'), true);
    assert.equal((workspace).includes('module="TRAINING"'), true);
    assert.equal((workspace).includes('module="REPORTS"'), true);
    assert.equal((workspace).includes('module="COMPENSATION"'), true);
    assert.equal((workspace).includes('module="BILLING"'), true);
    assert.equal((workspace).includes("SalaryReviewManagement"), true);
    assert.equal((workspace).includes("EmploymentTypeManagement"), true);
  });

  test("operational backend supports connected modules", () => {
    const routes = read("backend/src/routes/operationalControlRoutes.js");
    for (const moduleName of ["ASSETS", "WORKFLOWS", "TRAINING", "REPORTS", "COMPENSATION", "BILLING"]) {
      assert.equal((routes).includes(`${moduleName}: new Set`), true);
    }
  });

  test("compensation reviews preserve the dedicated salary review control", () => {
    const workspace = read("src/pages/shared/PlannedWorkspace.jsx");
    assert.equal((workspace).includes('pathname==="/compensation/reviews"'), true);
    assert.equal((workspace).includes("<SalaryReviewManagement/>"), true);
  });
});
