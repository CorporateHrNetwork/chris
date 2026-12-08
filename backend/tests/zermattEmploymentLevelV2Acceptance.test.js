const assert = require("assert");
const fs = require("fs");
const path = require("path");
const test = require("node:test");

const {
  ZERMATT_EMPLOYMENT_LEVELS_V2,
  ZERMATT_V2_DESIGNATION_LEVELS,
  resolveZermattV2DesignationLevel,
  resolveZermattV2Level,
} = require("../src/config/zermattEmploymentLevelsV2");

function byCode(code) {
  const resolved = resolveZermattV2DesignationLevel({ code });
  assert.ok(resolved, `Expected ${code} to have an approved V2 mapping.`);
  return resolved;
}

assert.deepStrictEqual(
  ZERMATT_EMPLOYMENT_LEVELS_V2.map((level) => ({
    code: level.code,
    internal: level.levelNumber,
    public: level.publicLevelNumber,
    name: level.name,
    annual: level.annualLeaveDays,
  })),
  [
    { code: "L1", internal: 101, public: 1, name: "Entry / Support / Junior Officer", annual: 14 },
    { code: "L2", internal: 102, public: 2, name: "Team Leader", annual: 14 },
    { code: "L3", internal: 103, public: 3, name: "Supervisors / Officers / Executive Assistant / Executive Secretary", annual: 21 },
    { code: "L4", internal: 104, public: 4, name: "Assistant Manager", annual: 22 },
    { code: "L5", internal: 105, public: 5, name: "Junior Manager / Manager", annual: 24 },
    { code: "L6", internal: 106, public: 6, name: "Head / Senior Management", annual: 28 },
    { code: "L7", internal: 107, public: 7, name: "Executive Management", annual: 30 },
  ]
);

assert.strictEqual(ZERMATT_V2_DESIGNATION_LEVELS.length, 120);

const designationCounts = new Map();
for (const designation of ZERMATT_V2_DESIGNATION_LEVELS) {
  designationCounts.set(
    designation.publicLevelNumber,
    (designationCounts.get(designation.publicLevelNumber) || 0) + 1
  );
}
assert.deepStrictEqual(
  [1, 2, 3, 4, 5, 6, 7].map((level) => designationCounts.get(level) || 0),
  [43, 9, 45, 4, 10, 6, 3]
);

// Management-approved specific classifications.
assert.strictEqual(byCode("EXEC-PAES").levelNumber, 103);
assert.strictEqual(byCode("EXEC-EA").levelNumber, 103);
assert.strictEqual(byCode("SEC-SO").levelNumber, 103);
assert.strictEqual(byCode("AIC-HOD").levelNumber, 106);
assert.strictEqual(byCode("AIC-IA").levelNumber, 103);
assert.strictEqual(byCode("EXEC-CS").levelNumber, 106);
assert.strictEqual(byCode("EXEC-MD").levelNumber, 107);
assert.strictEqual(byCode("EXEC-GM").levelNumber, 107);
assert.strictEqual(byCode("EXEC-DGM").levelNumber, 107);

// Old V1 L3 is intentionally designation-specific, not blanket-converted.
assert.strictEqual(byCode("HRA-AST").levelNumber, 101);
assert.strictEqual(byCode("FIN-AA").levelNumber, 101);
assert.strictEqual(byCode("AIC-AA").levelNumber, 101);
assert.strictEqual(byCode("BBO-ABTL").levelNumber, 102);
assert.strictEqual(byCode("BBO-SC").levelNumber, 102);
assert.strictEqual(byCode("BBO-SSA").levelNumber, 101);
assert.strictEqual(byCode("BBO-ATL").levelNumber, 102);
assert.strictEqual(byCode("PROC-AST").levelNumber, 101);
assert.strictEqual(byCode("WHSE-SK").levelNumber, 101);
assert.strictEqual(byCode("LOG-SD").levelNumber, 101);
assert.strictEqual(byCode("SEC-SSO").levelNumber, 103);
assert.strictEqual(byCode("HKF-AHS").levelNumber, 103);
assert.strictEqual(byCode("HKF-SH").levelNumber, 101);
assert.strictEqual(byCode("ENT-IDJ").levelNumber, 101);
assert.strictEqual(byCode("ENT-MC").levelNumber, 101);
assert.strictEqual(byCode("ENT-AV").levelNumber, 101);
assert.strictEqual(byCode("ICT-AST").levelNumber, 101);

assert.strictEqual(resolveZermattV2Level(101).annualLeaveDays, 14);
assert.strictEqual(resolveZermattV2Level(103).annualLeaveDays, 21);
assert.strictEqual(resolveZermattV2Level(104).annualLeaveDays, 22);
assert.strictEqual(resolveZermattV2Level(105).annualLeaveDays, 24);
assert.strictEqual(resolveZermattV2Level(106).annualLeaveDays, 28);
assert.strictEqual(resolveZermattV2Level(107).annualLeaveDays, 30);

const serviceSource = fs.readFileSync(
  path.join(__dirname, "../src/services/zermattLeaveEntitlementService.js"),
  "utf8"
);
// V2 Annual eligibility is resolved through a helper before being assigned to
// policyData. Assert the approved values and the assignment separately rather
// than requiring the array to be inlined beside the employmentTypes property.
assert.match(serviceSource, /return \["Full-Time", "Expatriate"\];/);
assert.match(serviceSource, /employmentTypes:\s*eligibleEmploymentTypes/);
const { isAnnualEligibleEmploymentType } = require("../src/services/zermattLeaveEntitlementService");
for (const hierarchyVersion of ["V2", "V3"]) {
  assert.equal(isAnnualEligibleEmploymentType("Full-Time", hierarchyVersion), true);
  assert.equal(isAnnualEligibleEmploymentType("Expatriate", hierarchyVersion), true);
  assert.equal(isAnnualEligibleEmploymentType("Part-Time", hierarchyVersion), false);
}
assert.equal(isAnnualEligibleEmploymentType("Expatriate", "V1"), false);
assert.match(serviceSource, /V2_SENTINEL_LEVEL_NUMBER = 101/);
assert.match(serviceSource, /isZermattV2InternalLevel/);

const activationSource = fs.readFileSync(
  path.join(__dirname, "../scripts/apply-zermatt-employment-level-v2.cjs"),
  "utf8"
);
assert.match(activationSource, /process\.argv\.includes\("--apply"\)/);
assert.match(activationSource, /V1_L\$\{level\.levelNumber\}/);
assert.match(activationSource, /historicalV1EmploymentLevelsPreserved: true/);
assert.match(activationSource, /historicalV1PolicyVersionsPreserved: true/);
assert.match(activationSource, /historicalLeaveAllocationsNotRewritten: true/);
assert.match(activationSource, /NWI_GWE_TARGET_DESIGNATION = "AIC-HOD"/);
assert.match(activationSource, /ESTHER_DESIGNATION_CODE = "EXEC-PAES"/);
assert.match(activationSource, /annualEligibility: \["Full-Time", "Expatriate"\]/);
assert.match(activationSource, /isolationLevel: "Serializable"/);

console.log("PASS: ZERMATT Employment Level V2 seven-level hierarchy acceptance checks.");

test("V2-only tenants retain the historical hierarchy and V3 takes precedence once active", async () => {
  const { resolveHierarchy } = require("../src/services/zermattLeaveEntitlementService");
  const activeLevels = new Set([101]);
  const tx = { organizationEmploymentLevel: { async findUnique({ where }) {
    const { organizationId, levelNumber } = where.organizationId_levelNumber;
    assert.strictEqual(organizationId, "fictional-zermatt");
    return activeLevels.has(levelNumber) ? { code: "L1", isActive: true } : null;
  } } };
  const input = { organizationId: "fictional-zermatt", tx };
  assert.strictEqual((await resolveHierarchy(input)).version, "V2");
  activeLevels.add(201);
  assert.strictEqual((await resolveHierarchy(input)).version, "V3");
  activeLevels.delete(201);
  assert.strictEqual((await resolveHierarchy(input)).version, "V2");
});

test("a V3 employee override takes effect on its first day and expires at the exclusive end", async () => {
  const { resolveEffectiveEmploymentLevel } = require("../src/services/employeeEmploymentLevelAssignmentService");
  const base = { levelNumber: 202, code: "L2", isActive: true };
  const overrideLevel = { levelNumber: 201, code: "L1", isActive: true };
  const effectiveFrom = new Date("2026-11-17T00:00:00Z");
  const effectiveTo = new Date("2027-01-01T00:00:00Z");
  const db = {
    employee: { async findFirst({ where }) {
      assert.strictEqual(where.organizationId, "fictional-zermatt");
      return { id: "fictional-employee", designation: { careerLevel: 202, employmentLevel: base } };
    } },
    employeeEmploymentLevelAssignment: { async findFirst({ where }) {
      assert.strictEqual(where.organizationId, "fictional-zermatt");
      assert.strictEqual(where.employeeId, "fictional-employee");
      const asOf = where.effectiveFrom.lte;
      assert.strictEqual(where.OR[1].effectiveTo.gt, asOf);
      return asOf >= effectiveFrom && asOf < effectiveTo
        ? { id: "override", effectiveFrom, effectiveTo, levelNumber: 201, employmentLevel: overrideLevel }
        : null;
    } },
  };
  const resolve = (asOf) => resolveEffectiveEmploymentLevel(db, {
    organizationId: "fictional-zermatt", employeeId: "fictional-employee", asOf: new Date(asOf),
  });
  assert.strictEqual((await resolve("2026-11-16T23:59:59.999Z")).levelNumber, 202);
  assert.strictEqual((await resolve(effectiveFrom)).source, "EMPLOYEE_OVERRIDE");
  assert.strictEqual((await resolve(effectiveFrom)).levelNumber, 201);
  assert.strictEqual((await resolve(effectiveTo)).levelNumber, 202);
});
