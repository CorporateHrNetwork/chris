const assert = require("node:assert/strict");
const { noticeTerms, employeeNotice } = require("../src/services/zermattNotice");
for (const [at, days] of [["2021-04-30",1],["2021-05-01",7],["2023-01-30",7],
  ["2023-01-31",14],["2026-01-30",14],["2026-01-31",28],["2028-01-31",29],
  ["2026-04-01",30],["2026-05-01",31]]) {
  assert.equal(noticeTerms("2021-01-31", at).days, days);
}
assert.equal(noticeTerms("2024-12-01","2026-11-30","2026-12-15").days,7);
assert.equal(noticeTerms("2024-12-01",null,"2026-12-15").days,14);
assert.ok(noticeTerms("2026-01-01","2026-11-26","2026-11-24").error);
assert.ok(noticeTerms("2026-01-01","2025-12-31").error);
(async () => {
  const db = {
    employee: { findFirst: async ({where}) => where.locationId === "A" ? { hireDate: "2015-01-01" } : null },
    employeeEmploymentEpisode: { findFirst: async () => ({ startDate: "2026-11-01" }) },
  };
  const check = activeLocationId => employeeNotice(db, { activeLocationId, organizationId: "z" }, "id", { lastWorkingDay: "2026-12-01" });
  assert.equal((await check("A")).days, 1);
  assert.ok((await check("B")).error);
})().catch(e => { console.error(e); process.exitCode = 1; });
