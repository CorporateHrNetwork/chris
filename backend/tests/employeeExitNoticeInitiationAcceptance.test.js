const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..", "..");
const frontend = fs.readFileSync(path.join(root, "src/pages/EmployeeExits.jsx"), "utf8");
const routes = fs.readFileSync(path.join(root, "backend/src/routes/exitRoutes.js"), "utf8");
const service = fs.readFileSync(path.join(root, "backend/src/services/exitSettlementService.js"), "utf8");
const schema = fs.readFileSync(path.join(root, "backend/prisma/schema.prisma"), "utf8");

test("exit initiation captures entitled notice period beside notice dates", () => {
  assert.ok(frontend.includes('label="Entitled Notice Period (Days)"'));
  assert.ok(frontend.includes('setExitField("entitledNoticeDays"'));
  assert.ok(frontend.includes("NOTICE PERIOD ANALYSIS"));
  assert.ok(frontend.includes("Automatic Notice Position"));
  assert.ok(frontend.includes("Notice Days Given"));
  assert.ok(frontend.includes("Deficiency"));
  assert.ok(frontend.includes("Excess"));
});

test("notice preview synchronizes the three inputs immediately", () => {
  assert.ok(frontend.includes("function calculateNoticePreview"));
  assert.ok(frontend.includes("exitForm.noticeDate"));
  assert.ok(frontend.includes("exitForm.lastWorkingDay"));
  assert.ok(frontend.includes("exitForm.entitledNoticeDays"));
  assert.ok(frontend.includes("Math.max(0, required - daysGiven)"));
});

test("exit API validates and stores notice entitlement", () => {
  assert.ok(routes.includes("entitledNoticeDaysRaw"));
  assert.ok(routes.includes("entitledNoticeDays,"));
  assert.ok(routes.includes("Enter the employee's entitled notice period in days."));
  assert.ok(schema.includes("entitledNoticeDays         Int?"));
});

test("settlement pulls notice entitlement from the exit process instead of asking HR again", () => {
  assert.ok(service.includes("exit.entitledNoticeDays ?? null"));
  assert.ok(service.includes("system.notice?.entitledNoticeDays"));
  assert.equal(frontend.includes('setSettlementField("entitledNoticeDays"'), false);
  assert.ok(frontend.includes("The saved deficiency flows automatically into the Exit Settlement Account"));
});

test("all Zermatt exit types use the date-derived entitlement, not manually entered days", async () => {
  const { employeeNotice, noticeTerms } = require("../src/services/zermattNotice");
  assert.ok(frontend.includes('const autoNotice = profile?.organization?.slug === "zermatt-liquor-limited";'));
  assert.ok(routes.includes("if (usesSeparateExitWorkflow(req)) {\n        const terms = await employeeNotice"));
  assert.ok(routes.includes("entitledNoticeDays = terms.days"));
  assert.ok(frontend.includes("readOnly={autoNotice}"));
  assert.ok(frontend.includes("waitingForNotice"));
  const dates = [
    ["2026-01-01","2026-01-01",1],
    ["2026-01-01","2026-04-01",1],
    ["2026-01-01","2026-04-02",7],
    ["2024-01-01","2025-12-31",7],
    ["2024-01-01","2026-01-01",14],
    ["2021-02-01","2026-02-01",28],
    ["2021-01-31","2026-01-31",28],
    ["2020-12-01","2026-12-01",31],
    ["2021-04-01","2026-04-01",30],
  ];
  for (const [start,at,expected] of dates) assert.equal(noticeTerms(start,at,at).days,expected);
  assert.equal(noticeTerms("2026-01-01","2026-04-01","2026-04-02").days,1);
  assert.equal(noticeTerms("2026-01-01",null,"2026-04-02").days,7);
  assert.ok(noticeTerms("2026-01-01","2026-04-03","2026-04-02").error);
  for (const exitType of ["RESIGNATION","TERMINATION","RETIREMENT","END_OF_CONTRACT","REDUNDANCY","JOB_ABANDONMENT","OTHER"]) {
    for (const activeLocationId of [null,"branch"]) {
      const db={
        employee:{findFirst:async ({where})=>{
          assert.equal(where.organizationId,"org");
          if(activeLocationId) assert.equal(where.locationId,activeLocationId);
          return {employmentType:"Full-Time",hireDate:new Date("2020-01-01")};
        }},
        employeeEmploymentEpisode:{findFirst:async ()=>({startDate:new Date("2026-02-10")})},
      };
      const terms=await employeeNotice(db,{organizationId:"org",activeLocationId,locationScope:"ALL_LOCATIONS"},"emp",{exitType,lastWorkingDay:"2026-12-13"});
      assert.equal(terms.days,7,"current employment episode applies for "+exitType);
    }
  }
});
