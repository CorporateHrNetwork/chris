const assert = require("assert");
const fs = require("fs");
const path = require("path");
const test = require("node:test");

const provisioning = fs.readFileSync(
  path.resolve(
    __dirname,
    "../src/services/leaveEntitlementProvisioningService.js"
  ),
  "utf8"
);
const operational = fs.readFileSync(
  path.resolve(
    __dirname,
    "../src/services/leaveOperationalService.js"
  ),
  "utf8"
);
const adjustments = fs.readFileSync(
  path.resolve(
    __dirname,
    "../src/services/leaveEntitlementAdjustmentService.js"
  ),
  "utf8"
);
const routes = fs.readFileSync(
  path.resolve(__dirname, "../src/routes/leaveRoutes.js"),
  "utf8"
);
const page = fs.readFileSync(
  path.resolve(
    __dirname,
    "../../src/pages/LeaveEntitlements.jsx"
  ),
  "utf8"
);
const policies = fs.readFileSync(
  path.resolve(
    __dirname,
    "../../src/pages/LeavePolicies.jsx"
  ),
  "utf8"
);

assert.match(provisioning, /status: "ACTIVE",\s*isActive: true/);
assert.match(provisioning, /prisma\.\$transaction/);
assert.match(provisioning, /isolationLevel: "Serializable"/);
assert.match(provisioning, /leaveBalance\.upsert/);
assert.match(provisioning, /update: \{\}/);
assert.match(provisioning, /leavePolicyAudit\.create/);
assert.match(provisioning, /ENTITLEMENT_PROVISIONING/);
assert.match(provisioning, /POLICY_CONFLICT/);
assert.match(provisioning, /MULTIPLE_POLICIES_FOR_LEAVE_TYPE/);
assert.match(operational, /where:\s*\{\s*organizationId,\s*status:\s*"ACTIVE",\s*isActive:\s*true/);
assert.match(
  operational,
  /provisioningStatus:\s*projection\.hasEntitlement\s*\?\s*"PROVISIONED"\s*:\s*"NOT_PROVISIONED"/
);
assert.match(adjustments, /ENTITLEMENT_NOT_PROVISIONED/);
assert.doesNotMatch(
  adjustments,
  /if \(!balance\) \{[\s\S]*leaveBalance\.create/
);
assert.match(routes, /entitlements\/provisioning-preview/);
assert.match(routes, /entitlements\/provision/);
assert.match(
  routes,
  /requirePermission\("leave\.manage"\)/
);
assert.match(page, /Provision Entitlements/);
assert.match(page, /Confirm Provisioning/);
assert.match(page, /Existing balances and usage are preserved/);
assert.match(page, /policyIds/);
assert.match(page, /employeeNumbers/);
assert.match(policies, /Custom Policy/);
assert.match(policies, /Clone & Customize/);
assert.match(policies, /Use Policy/);

console.log(
  "PASS: controlled entitlement provisioning tests passed."
);

test("provisioning uses the entitlement matrix rule in force for the requested leave year", async () => {
  const { buildProvisioningPreview } = require("../src/services/leaveEntitlementProvisioningService");
  const date = (value) => new Date(value + "T00:00:00Z");
  const rules = [
    { effectiveFrom: date("2026-01-01"), effectiveTo: new Date("2026-06-30T23:59:59.999Z"), defaultEntitlement: 16 },
    { effectiveFrom: date("2026-07-01"), effectiveTo: null, defaultEntitlement: 21 },
  ];
  const tx = {
    employee: { findMany: async () => [{
      id: "employee", employeeNumber: "E001", designation: {
        employmentLevel: { levelNumber: 2, isActive: true },
      },
    }] },
    leavePolicy: { findMany: async () => [{
      id: "policy", leaveTypeId: "annual", leaveType: { code: "ANNUAL" },
    }] },
    leaveBalance: { findMany: async () => [{ employeeId: "employee", leaveTypeId: "annual", used: 5 }] },
    leaveRequest: { groupBy: async () => [{ employeeId: "employee", leavePolicyId: "policy", _sum: { requestedUnits: 2 } }] },
    leaveEntitlementAllocation: { findMany: async () => [] },
    leaveEntitlementMatrixRule: { findMany: async ({ where }) => {
      assert.equal(where.organizationId, "fictional");
      assert.deepEqual(where.leavePolicyId.in, ["policy"]);
      const asOf = where.effectiveFrom.lte;
      assert.equal(where.OR[1].effectiveTo.gte, asOf);
      return rules.filter((rule) => rule.effectiveFrom <= asOf && (!rule.effectiveTo || rule.effectiveTo >= asOf))
        .map((rule) => ({ ...rule, levelNumber: 2, leavePolicyId: "policy" }));
    } },
  };
  const preview = (asOf) => buildProvisioningPreview({
    organizationId: "fictional", leaveYear: 2026, tx, asOf: date(asOf), rebaseExisting: true,
  });
  const [earlier] = (await preview("2026-06-30")).rows;
  const [effective] = (await preview("2026-07-01")).rows;
  const [historical] = (await preview("2027-02-01")).rows;
  assert.equal(earlier.proposedOpeningBalance, 16);
  assert.equal(effective.proposedOpeningBalance, 21);
  assert.equal(historical.proposedOpeningBalance, 21);
  assert.equal(effective.retainedUsed, 5);
  assert.equal(effective.retainedPending, 2);
  assert.equal(effective.retainedAvailable, 14);
});
