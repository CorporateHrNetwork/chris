const assert = require("node:assert/strict");
const access = require.resolve("../src/services/zermattHrFinancialAccessService");
const saved = require.cache[access];
require.cache[access] = { exports: {
  hasHeadHrRole: req => req.head,
  isBranchHr: req => req.branch,
  assertEmployeeNumberAccess: async ({req,employeeNumber}) => {
    if (req.employee !== employeeNumber) throw new Error("Out of scope");
  },
} };
const servicePath = require.resolve("../src/services/separationLetterApprovalService");
const previous = require.cache[servicePath];
delete require.cache[servicePath];
const service = require(servicePath);
if (saved) require.cache[access] = saved; else delete require.cache[access];
if (previous) require.cache[servicePath] = previous; else delete require.cache[servicePath];

(async () => {
  const auth = { organizationId: "org" };
  const head = { auth, head: true };
  const branch = { auth, branch: true, employee: "E1" };
  const db = {
    employeeExitProcess: { findFirst: async ({where}) => {
      assert.equal(where.organizationId, "org");
      assert.deepEqual(where.exitType.in, ["TERMINATION", "JOB_ABANDONMENT"]);
      return where.status.in.includes(where.id) ? {
        id: where.id, employee: {employeeNumber:"E1"}, lastWorkingDay:new Date("2026-12-15")
      } : null;
    }},
    organizationAudit: { findFirst: async () => null },
    user: { findMany: async () => [] },
    $queryRawUnsafe: async sql => {
      if (sql.includes("employee_exit_processes")) assert.match(sql,/x.status IN \('IN_PROGRESS','READY_TO_COMPLETE','COMPLETED'\)/);
      return [];
    },
  };
  for (const req of [head,branch]) {
    for (const status of ["IN_PROGRESS","READY_TO_COMPLETE","COMPLETED"]) {
      assert.equal((await service.getSeparationLetter(db,req,status)).status,"DRAFT");
    }
    await assert.rejects(service.getSeparationLetter(db,req,"CANCELLED"),{statusCode:404});
  }
  await assert.rejects(service.getSeparationLetter(db,{...branch,employee:"E2"},"READY_TO_COMPLETE"),/Out of scope/);
  assert.equal((await service.pendingSeparationLetters(db,head)).visible,true);
  assert.equal((await service.pendingSeparationLetters(db,branch)).visible,false);
})().catch(e => { console.error(e); process.exitCode = 1; });
