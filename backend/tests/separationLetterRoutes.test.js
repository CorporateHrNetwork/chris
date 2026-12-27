const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("separation-letter routes call their approval service and use letter-specific errors", async () => {
  const handlers = new Map();
  const router = { use() {} };
  for (const method of ["get", "post", "patch", "delete"]) {
    router[method] = (url, ...chain) => handlers.set(method + " " + url, chain.at(-1));
  }
  const noop = (_req, _res, next) => next();
  const multer = Object.assign(() => ({ single: () => noop, array: () => noop, fields: () => noop }), {
    diskStorage: () => ({}), memoryStorage: () => ({}),
  });
  const deps = {
    express: { Router: () => router }, multer,
    fs: { mkdirSync() {} }, path,
    "../middleware/authMiddleware": { requireAuth: noop, requirePermission: () => noop },
    "../services/separationLetterApprovalService": {
      getSeparationLetter: async (_db, _req, id) => {
        if (id === "fault") throw new Error("Synthetic service failure");
        return { status: "DRAFT", exitId: id };
      },
      pendingSeparationLetters: async () => ({ visible: true, rows: [] }),
      changeSeparationLetter: async (_db, _req, id, _body, approve) => ({ exitId: id, status: approve ? "APPROVED" : "PENDING" }),
    },
  };
  const source = fs.readFileSync(path.join(__dirname, "../src/routes/exitRoutes.js"), "utf8");
  vm.runInNewContext(source, {
    require: id => deps[id] ?? {}, module: { exports: {} }, process,
    console: { error() {} },
  }, { filename: "exitRoutes.js" });

  async function call(route, id = "synthetic-exit") {
    let status = 200;
    let data;
    const res = { status(value) { status = value; return this; }, json(value) { data = value; } };
    await handlers.get(route)({ params: { id }, body: {}, is: () => false }, res);
    return { status, data };
  }
  const draft = await call("get /:id/separation-letter");
  assert.equal(draft.status, 200);
  assert.equal(draft.data.data.status, "DRAFT");
  assert.equal((await call("get /separation-letters/pending")).data.data.visible, true);
  assert.equal((await call("post /:id/separation-letter/submit")).data.data.status, "PENDING");
  assert.equal((await call("post /:id/separation-letter/approve")).data.data.status, "APPROVED");
  const failure = await call("get /:id/separation-letter", "fault");
  assert.equal(failure.status, 500);
  assert.equal(failure.data.code, "SEPARATION_LETTER_OPERATION_FAILED");
});

