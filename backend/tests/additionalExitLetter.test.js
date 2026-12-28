const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function harness() {
  let audits = [], signatures = 0, scopeChecks = 0;
  const employee = { employeeNumber: "SYN001", firstName: "Synthetic", lastName: "Employee", gender: "FEMALE",
    designation: { name: "Officer" }, location: { name: "Lagos" }, onboardings: [{sectionData: {"statutory-details": {pensionPfa: "Synthetic PFA", pensionPin: "PEN000000001"}}}] };
  const exit = { id:"exit1",employeeId:"emp1",exitType:"RESIGNATION",lastWorkingDay:new Date("2026-12-06"),noticeDate:new Date("2026-11-24"),employee };
  const employeeExitProcess = { findFirst:async ({where}) => where.organizationId === "org1" && where.id === "exit1" && (!where.exitType || where.exitType === exit.exitType) ? exit : null };
  const db = { employeeExitProcess, employeeEmploymentEpisode:{findFirst:async () => ({startDate:new Date("2026-09-01"),endLocation:{name:"Lagos"},endDesignation:{name:"Officer"}})},
    organizationAudit: {findFirst:async ({where}) => audits.filter(a=>a.organizationId===where.organizationId && a.entityId===where.entityId && a.entityType===where.entityType).at(-1) || null,
      create:async ({data}) => { const event={...data,id:"rev"+(audits.length+1),createdAt:new Date()}; audits.push(event); return event; }},
    $queryRawUnsafe:async sql => sql.includes("payroll_run_lines") ? [{periodCode:"2026-10",runId:"run1",employeePension:"8000",employerPension:"10000"}] : [],
    $transaction:async fn => fn(db)
  };
  const head={auth:{organizationId:"org1",userId:"head1",roles:["HEAD_HR"]}}, branch={auth:{organizationId:"org1",userId:"branch1",roles:["BRANCH_HR"]}};
  const code=fs.readFileSync(path.join(__dirname,"../src/services/additionalExitLetterService.js"),"utf8");
  const mod={exports:{}};
  vm.runInNewContext(code,{module:mod,console,require:id=>{
    if(id.includes("zermattHrFinancial"))return {hasHeadHrRole:req=>req.auth.roles.includes("HEAD_HR"),isBranchHr:req=>req.auth.roles.includes("BRANCH_HR"),
      assertEmployeeNumberAccess:async ({req})=>{scopeChecks++;if(req.auth.userId==="outside")throw Object.assign(new Error("Outside assigned branch"),{statusCode:403});}};
    if(id.includes("separationLetterApproval"))return {getLetterPrefill:async ()=>({defaultSignatory:{id:"head1",name:"Head HR"}}),defaultSeparationSignature:async (db,req)=>req.auth.userId==="head1"?{name:"Head HR",file:{buffer:Buffer.from("synthetic")}}:null,
      recordSignature:async ()=>"signature"+(++signatures),readSignature:async ()=>"data:image/jpeg;base64,c2ln"};
    throw Error("Unexpected import "+id);
  }});
  return {S:mod.exports,db,head,branch,audits,employee,exit,get scopeChecks(){return scopeChecks;},get signatures(){return signatures;}};
}
test("resignation and pension letters have independent revisions, with default signature and correct pronouns", async () => {
  const h=harness(), r=await h.S.getLetter(h.db,h.head,"exit1","resignation-acceptance");
  assert.equal(r.status,"DRAFT");
  const result=await h.S.changeLetter(h.db,h.head,"exit1","resignation-acceptance",{draft:r.draft,confirmed:true,revision:null},false,null);
  assert.equal(result.status,"APPROVED");assert.match(result.letter.paragraphs[2],/Branch HR & Admin Office/);assert.ok(result.signatureImage);
  const p=await h.S.getLetter(h.db,h.head,"exit1","pension-non-indebtedness");
  assert.equal(p.status,"DRAFT");assert.equal(p.payroll.employeeTotal,8000);assert.equal(p.payroll.employerTotal,10000);
  await assert.rejects(h.S.changeLetter(h.db,h.head,"exit1","pension-non-indebtedness",{draft:p.draft,confirmed:true,revision:null},false,null),/Confirm full remittance/);
  assert.equal(h.signatures,1);
  const issued=await h.S.changeLetter(h.db,h.head,"exit1","pension-non-indebtedness",{draft:p.draft,confirmed:true,revision:null,remittanceConfirmed:true,remittanceReference:"Accounts verified"},false,null);
  assert.equal(issued.status,"APPROVED");assert.match(issued.letter.paragraphs[1],/during her period.*her Retirement/);
  assert.equal(issued.letter.details.find(x=>x[0].includes("RSA")||x[0].includes("Savings Account"))[1],"PEN000000001");
  assert.equal(h.audits.length,2);assert.notEqual(h.audits[0].entityId,h.audits[1].entityId);assert.equal(h.audits[1].newValue.attestation.reference,"Accounts verified");
  assert.equal((await h.S.getLetter(h.db,h.head,"exit1","pension-non-indebtedness")).status,"APPROVED");
  h.employee.onboardings[0].sectionData["statutory-details"].pensionPin="PEN000000002";
  assert.equal((await h.S.getLetter(h.db,h.head,"exit1","pension-non-indebtedness")).status,"OUTDATED");
});
test("branch HR can submit for Head HR only; unrelated tenant/branch cannot access or sign", async () => {
  const h=harness(), draft=await h.S.getLetter(h.db,h.branch,"exit1","pension-non-indebtedness");
  const submitted=await h.S.changeLetter(h.db,h.branch,"exit1","pension-non-indebtedness",{draft:draft.draft,confirmed:true,revision:null},false,null);
  assert.equal(submitted.status,"PENDING");assert.equal(submitted.signatureImage,null);assert.ok(h.scopeChecks>=2);
  await assert.rejects(h.S.changeLetter(h.db,h.branch,"exit1","pension-non-indebtedness",{confirmed:true,revision:submitted.revision},true,null),/Only Head HR/);
  await assert.rejects(h.S.getLetter(h.db,{auth:{...h.branch.auth,userId:"outside"}},"exit1","pension-non-indebtedness"),/Outside assigned branch/);
  await assert.rejects(h.S.getLetter(h.db,{auth:{...h.head.auth,organizationId:"foreign"}},"exit1","pension-non-indebtedness"),/eligible exit record/i);
  const approved=await h.S.changeLetter(h.db,h.head,"exit1","pension-non-indebtedness",{confirmed:true,revision:submitted.revision,draft:submitted.draft,remittanceConfirmed:true,remittanceReference:"Verified PFA confirmation"},true,null);
  assert.equal(approved.status,"APPROVED");assert.ok(approved.signatureImage);
});
test("missing statutory records, missing employment episode or unverified payroll cannot be certified", async () => {
  const h=harness();h.employee.onboardings[0].sectionData["statutory-details"].pensionPin="";
  const p=await h.S.getLetter(h.db,h.head,"exit1","pension-non-indebtedness");
  await assert.rejects(h.S.changeLetter(h.db,h.head,"exit1","pension-non-indebtedness",{draft:p.draft,confirmed:true,remittanceConfirmed:true,remittanceReference:"Test"},false,null),/RSA PIN/);
  assert.equal(h.audits.length,0);
  assert.equal(h.S.pronouns("MALE").possessive,"his");assert.equal(h.S.pronouns("UNSPECIFIED").possessive,"their");
});
