"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {coverageFor,validateVerifiedExport}=require("../src/services/consolidatedStatutoryExportGateService");
const base={organizationSlug:"zermatt-liquor-limited",year:2026,historicalRows:0,
 approvedRecords:[{period:"2026-10",branch:"Abuja"}]};
test("unverified January-September 2026 historical source blocks verified export",()=>{
 const result=coverageFor(base);
 assert.equal(result.historicalRequired,true);
 assert.equal(result.completeYearCoverage,false);
 assert.equal(validateVerifiedExport(result).code,"HISTORICAL_BATCH_NOT_VERIFIED");
});
test("verified historical and October approved alone are labelled partial, not complete",()=>{
 const result=coverageFor({...base,historicalRows:344});
 assert.deepEqual(result.approvedPeriods,["2026-10"]);
 assert.deepEqual(result.pendingApprovedPeriods,["2026-11","2026-12"]);
 const gate=validateVerifiedExport(result);
 assert.equal(gate.ready,true);
 assert.equal(gate.partial,true);
});
test("full verified historical and Oct-Dec approved records clears annual coverage",()=>{
 const result=coverageFor({...base,historicalRows:344,approvedRecords:[
  {period:"2026-11",branch:"Lagos"},{period:"2026-10",branch:"Abuja"},{period:"2026-12",branch:"PHC"},{period:"2026-11",branch:"Lagos"}
 ]});
 assert.equal(result.completeYearCoverage,true);
 assert.equal(validateVerifiedExport(result).partial,false);
});
test("absence of approved payroll blocks verified exports",()=>{
 const result=coverageFor({...base,historicalRows:344,approvedRecords:[]});
 assert.equal(validateVerifiedExport(result).code,"NO_APPROVED_PAYROLL_RECORDS");
});
test("missing approved payroll snapshot branches block falsely verified branch exports",()=>{
 const result=coverageFor({...base,historicalRows:344,
   approvedRecords:[{period:"2026-10",branch:null},{period:"2026-11",branch:"ABJ"}]});
 assert.equal(result.missingApprovedBranchRows,1);
 assert.equal(validateVerifiedExport(result).code,"APPROVED_PAYROLL_BRANCH_UNVERIFIED");
});
test("no approved branches can be inferred from employee location when payroll snapshot omits them",()=>{
 const result=coverageFor({...base,historicalRows:344,
   approvedRecords:[{period:"2026-10",branch:null,currentEmployeeBranch:"Lagos"}]});
 assert.equal(result.missingApprovedBranchRows,1);
 assert.equal(validateVerifiedExport(result).ready,false);
});
test("other tenants are not assigned Zermatt historical cutover",()=>{
 const result=coverageFor({...base,organizationSlug:"another-company",historicalRows:0});
 assert.equal(result.historicalRequired,false);
 assert.equal(result.completeYearCoverage,null);
 assert.equal(validateVerifiedExport(result).ready,true);
});
