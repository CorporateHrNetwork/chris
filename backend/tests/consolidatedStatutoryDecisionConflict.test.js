"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {approveSourceMatch,recordExitedHistorical}=require("../src/services/consolidatedStatutoryReconciliationService");
function mock(priorDisposition){
 const source={sourceId:"hash:STAFF PAYE:8",employeeNo:"ZLL001",employeeName:"Verified Person",period:"9 Months"};
 const batch={organizationId:"org1",status:"PENDING_RECONCILIATION",payload:[source]};
 let writes=0;
 const db={
  $queryRawUnsafe:async(query,...args)=>{
   if(query.includes('SELECT "id","organizationId","reportYear","status","payload"'))return [batch];
   if(query.includes('SELECT "status" FROM "consolidated_statutory_import_batches"'))return [{status:batch.status}];
   if(query.includes('SELECT "identityDisposition" FROM "consolidated_statutory_import_matches"'))
    return priorDisposition?[{identityDisposition:priorDisposition}]:[];
   if(query.includes('INSERT INTO "consolidated_statutory_import_matches"')){writes++;return [];}
   throw Error("Unexpected test query");
  },
  employee:{findFirst:async()=>({id:"e1",employeeNumber:"ZLL001",firstName:"Verified",lastName:"Person"})},
  organizationLocation:{findFirst:async()=>({id:"loc1",name:"Abuja",code:"ABJ"})},
  organizationAudit:{create:async()=>{}},
  $transaction:async cb=>cb(db)
 };
 return {db,getWrites:()=>writes};
}
test("single exited decision cannot overwrite a reviewed employee match",async()=>{
 const {db,getWrites}=mock("MATCHED_EMPLOYEE");
 await assert.rejects(()=>recordExitedHistorical({organizationId:"org1",batchId:"b1",
  sourceId:"hash:STAFF PAYE:8",reviewNote:"HR subsequently claims person is exited",
  actorUserId:"hr",prismaClient:db}),e=>e.code==="REVIEW_DECISION_CONFLICT");
 assert.equal(getWrites(),0);
});
test("single employee match cannot overwrite a reviewed historical exit",async()=>{
 const {db,getWrites}=mock("EXITED_HISTORICAL");
 await assert.rejects(()=>approveSourceMatch({organizationId:"org1",batchId:"b1",
  sourceId:"hash:STAFF PAYE:8",employeeId:"e1",locationId:"loc1",
  reviewNote:"Employee number checked against archived HR file",
  actorUserId:"hr",prismaClient:db}),e=>e.code==="REVIEW_DECISION_CONFLICT");
 assert.equal(getWrites(),0);
});
