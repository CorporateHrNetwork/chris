const test = require("node:test");
const assert = require("node:assert/strict");
const { eligible, listSettlementDeductionComponents, resolveSettlementDeductionComponents } = require("../src/services/exitSettlementDeductionComponents");
const catalogue = [{ code: "DED-BBSB", name: "Beer Barn Sales Bill" }, { code: "DED-COOP", name: "Cooperative Dues" }];
const error = (code, message, statusCode) => Object.assign(new Error(message), { code, statusCode });
const entry = { componentCode: "DED-BBSB", amount: "1500.25", reference: "Bill #123", confirmed: true };
test("lists active entered-amount deductions from the organization and excludes dedicated recovery fields", async () => {
  const rows = await listSettlementDeductionComponents({ $queryRawUnsafe: async (sql, org) => {
    assert.equal(org, "org-1"); assert.match(sql, /"organizationId"=\$1/);
    assert.match(sql, /'DEDUCTION'/); assert.match(sql, /'ACTIVE'/); assert.match(sql, /'ENTERED_AMOUNT'/);
    return [...catalogue, { code: "DED-PPO", name: "Previous Payroll Over-pay" }, { code: "CUSTOM", name: "Salary Advance" }];
  } }, "org-1");
  assert.deepEqual(rows, catalogue);
  assert.equal(eligible({ code: "OTHER", name: "Loan Balance" }), false);
});
test("resolves catalogue names and exact verified amounts; legacy requests remain empty", () => {
  assert.deepEqual(resolveSettlementDeductionComponents(undefined, catalogue, error), []);
  assert.deepEqual(resolveSettlementDeductionComponents(JSON.stringify([{ ...entry, name: "fake" }]), catalogue, error), [{ ...entry, name: "Beer Barn Sales Bill", amount: 1500.25 }]);
});
test("rejects unknown, duplicate, reserved, invalid and unconfirmed recoveries", () => {
  for (const rows of [[{ ...entry, componentCode: "OTHER-ORG" }], [entry, entry], [{ ...entry, componentCode: "DED-PPO" }], [{ ...entry, amount: -5 }], [{ ...entry, amount: true }], [{ ...entry, reference: "" }], [{ ...entry, confirmed: false }]]) {
    assert.throws(() => resolveSettlementDeductionComponents(rows, catalogue, error), { code: "INVALID_SETTLEMENT_DEDUCTION_COMPONENT" });
  }
});
