const assert = require("node:assert/strict");
const test = require("node:test");
const prismaPath = require.resolve("../src/config/prisma");
require(prismaPath);
const prisma = {
  $transaction: async () => { throw new Error("Unexpected transaction"); },
  organization: { findUnique: async () => { throw new Error("Unexpected tenant lookup"); } },
};
require.cache[prismaPath].exports = prisma;
const router = require("../src/routes/employeeRoutes");

function handler(path) {
  const route = router.stack.find((layer) => layer.route?.path === path).route;
  return route.stack.at(-1).handle;
}

function response() {
  return {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("legacy exit requires the controlled workflow without writing employee records", async (t) => {
  const transaction = t.mock.method(prisma, "$transaction", async () => {
    throw new Error("Legacy exit must not start a transaction");
  });
  const res = response();
  await handler("/:employeeNumber/exit")({
    auth: { organizationId: "fictional" },
    params: { employeeNumber: "E001" },
    body: { exitStatus: "TERMINATED", exitDate: "2026-01-01", reason: "Synthetic" },
  }, res);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, "CONTROLLED_EXIT_WORKFLOW_REQUIRED");
  assert.equal(transaction.mock.callCount(), 0);
});

test("confirmation preserves Zermatt review and validates other tenants' effective dates", async (t) => {
  t.mock.method(prisma.organization, "findUnique", async ({ where }) => ({
    slug: where.id === "fictional-zermatt" ? "zermatt-liquor-limited" : "fictional-standard",
  }));
  const confirm = handler("/:employeeNumber/confirm");
  const params = { employeeNumber: "E001" };
  const controlled = response();
  await confirm({ auth: { organizationId: "fictional-zermatt" }, params, body: {} }, controlled);
  assert.equal(controlled.statusCode, 409);
  assert.equal(controlled.body.code, "PROBATION_REVIEW_REQUIRED");

  const standard = response();
  await confirm({ auth: { organizationId: "fictional-standard" }, params, body: {} }, standard);
  assert.equal(standard.statusCode, 400);
  assert.equal(standard.body.code, "EFFECTIVE_DATE_REQUIRED");
});
