const assert = require("node:assert/strict");
const { separationAuthorities } = require("../src/services/separationAuthorities");
const { assessTerminationReadiness } = require("../src/services/terminationGovernanceService");

const branches = { ZLL000005: "Lagos", ZLL000050: "Lagos", ZLL000076: "Abuja", ZLL000029: "PHC" };
const db = { employee: {
  findFirst: async () => ({ id: "subject", locationId: "Abuja", status: "ACTIVE" }),
  findMany: async ({ where }) => {
    assert.equal(where.organizationId, "z");
    assert.equal(where.organization.slug, "zermatt-liquor-limited");
    return where.employeeNumber.in.map(n => ({ id: n, employeeNumber: n, locationId: branches[n] || "Abuja" }));
  }
} };
(async () => {
  for (const location of ["Abuja", "PHC", "Lagos", null]) {
    const rows = await separationAuthorities(db, "z", location);
    assert.deepEqual(rows.map(a => a.employeeId).sort(), [
      "ZLL000001","ZLL000002","ZLL000006","ZLL000043","ZLL000119","ZLL000339",
      ...Object.keys(branches).filter(n => branches[n] === location)
    ].sort());
  }
  const check = authorityEmployeeId => assessTerminationReadiness(db, {
    organizationId: "z", employeeId: "subject", reasonClass: "OTHER", effectiveDate: "2026-12-27", authorityEmployeeId
  });
  assert.equal((await check("ZLL000076")).ready, true);
  assert.equal((await check("ZLL000005")).ready, false);
})().catch(error => { console.error(error); process.exitCode = 1; });
