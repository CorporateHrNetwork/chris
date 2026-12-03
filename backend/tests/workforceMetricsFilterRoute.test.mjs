import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../src/routes/analyticsRoutes.js", import.meta.url), "utf8");

test("workforce metrics forwards filters and gives the authenticated branch precedence", async () => {
  const routes = new Map();
  const calls = [];
  const router = {
    use() {},
    get(path, permission, handler) { routes.set(path, { permission, handler }); },
    post() {},
  };
  const requireAuth = () => {};
  const dependencies = {
    express: { Router: () => router },
    "../config/prisma": {},
    "../middleware/authMiddleware": { requireAuth, requirePermission: permission => permission },
    "../services/workforceAnalyticsService": {},
    "../services/workforceSnapshotService": {},
    "../services/workforceMetricsService": {
      getWorkforceMetrics: async (db, options) => {
        assert.equal(db, dependencies["../config/prisma"]);
        calls.push(options);
        return {};
      },
    },
  };
  vm.runInNewContext(source, {
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), name);
      return dependencies[name];
    },
    module: { exports: {} },
  });
  const { permission, handler } = routes.get("/workforce/metrics");
  assert.equal(permission, "employees.view");
  const res = {
    status(code) { assert.equal(code, 200); return this; },
    json(body) { assert.equal(body.status, "success"); },
  };
  const query = { departmentId: "department", locationId: "requested", status: "ACTIVE", gender: "FEMALE" };
  await handler({ auth: { organizationId: "demo" }, query }, res);
  await handler({ auth: { organizationId: "demo", activeLocationId: "assigned" }, query }, res);
  assert.deepEqual(calls.map(({ organizationId }) => organizationId), ["demo", "demo"]);
  assert.deepEqual({ ...calls[0].filters }, query);
  assert.deepEqual({ ...calls[1].filters }, { ...query, locationId: "assigned" });
});
