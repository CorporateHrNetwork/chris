const test = require("node:test");
const assert = require("node:assert/strict");
const { liveJob } = require("../src/services/zermattLiveJobDescription");
test("saved JD follows designation, department and current reporting title",()=>{
  const job=liveJob({name:"New name", code:"ROLE", department:{name:"Finance"}, reportsToDesignation:{name:"Lead"},
    description:"Old name\nWork as Old name at HQ\nReports to: Previous\nResponsibilities:\n- Check invoices\nSkills and knowledge:\n- Record keeping\nObserve limits."});
  assert.equal(job.rolePurpose,"Work as New name at HQ");
  assert.deepEqual(job.responsibilities,["Check invoices"]);
  assert.deepEqual(job.competencies,["Record keeping"]);
  assert.equal(job.reportsTo,"Lead");
  assert.equal(job.function,"Finance");
});
test("missing profiles are visibly flagged and saved text takes priority",()=>{
  for (const code of ["FIN-FA","PROC-HP"]) {
    const job=liveJob({code});
    assert.match(job.documentStatus,/Working draft/);
    assert.ok(job.responsibilities.length>=4);
    assert.deepEqual(liveJob({code,description:"Replacement duties"}).responsibilities,["Replacement duties"]);
  }
});