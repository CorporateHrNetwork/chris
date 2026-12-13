"use strict";
/**
 * Reproducible isolated PostgreSQL test replay using original authorized inputs.
 * In-memory PGlite ONLY. No production/staging DB connection or personal data upload.
 */
const fs=require("node:fs");
const path=require("node:path");
const XLSX=require("xlsx");
const {PGlite}=require("@electric-sql/pglite");
const {previewHistoricalWorkbook}=require("../src/services/consolidatedStatutoryHistoricalImportService");
const {stageHistoricalImport}=require("../src/services/consolidatedStatutoryImportBatchService");
const {recordExitedHistoricalBulk,reviewSummary,verifyHistoricalBatch,verifiedHistoricalRecords}=require("../src/services/consolidatedStatutoryReconciliationService");
const {buildConsolidatedReport}=require("../src/services/consolidatedStatutoryReportService");
function rows(filepath){
 const book=XLSX.readFile(filepath);
 return XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{defval:"",raw:false});
}
async function run({historical,review}){
 const buffer=fs.readFileSync(historical);
 const source=previewHistoricalWorkbook({buffer,organizationId:"ISOLATED-ZERMATT-TEST",year:2026});
 const queue=rows(review);
 const byKey=new Map(source.records.map(r=>[r.sourceId.split(":").at(-2)+":"+r.sourceId.split(":").at(-1),r]));
 const selected=queue.filter(x=>x["HR Decision"]==="EXITED_HISTORICAL");
 const sourceIds=[];
 for(const x of selected){
  const sheet=x["Source Sheet"]==="PAYE"?"STAFF PAYE":"STAFF PENSION";
  const match=byKey.get(sheet+":"+x["Original Row"]);
  if(!match)throw Error("Confirmed exit source row was not found in historical workbook");
  if(String(match.employeeName).trim()!==String(x["Historical Employee Name"]).trim())throw Error("Historical employee identity mismatch");
  sourceIds.push(match.sourceId);
 }
 if(new Set(sourceIds).size!==selected.length)throw Error("Duplicate source rows in HR exited decision queue");
 const db=new PGlite();
 try{
  await db.exec('CREATE TABLE "organizations" ("id" TEXT PRIMARY KEY); INSERT INTO "organizations" VALUES (\'ISOLATED-ZERMATT-TEST\');');
  await db.exec('CREATE TABLE "employees" ("id" TEXT PRIMARY KEY,"organizationId" TEXT NOT NULL,UNIQUE("organizationId","id"));');
  await db.exec('CREATE TABLE "organization_locations" ("id" TEXT PRIMARY KEY,"organizationId" TEXT NOT NULL,UNIQUE("organizationId","id"));');
  for(const name of ["20261124110000_consolidated_statutory_historical_import","20261124114500_consolidated_statutory_reviewed_matches"]){
   await db.exec(fs.readFileSync(path.join(__dirname,"../prisma/migrations",name,"migration.sql"),"utf8"));
  }
  const audits=[];
  const client={
   $queryRawUnsafe:async(sql,...params)=>(await db.query(sql,params)).rows,
   $transaction:async cb=>db.transaction(async tx=>cb({
      ...client,$queryRawUnsafe:async(sql,...params)=>(await tx.query(sql,params)).rows,
      organizationAudit:{create:async({data})=>{audits.push(data);return {id:"audit"};}},
   })),
   organizationAudit:{create:async({data})=>{audits.push(data);return {id:"audit"};}}
  };
  const staged=await stageHistoricalImport({organizationId:"ISOLATED-ZERMATT-TEST",actorUserId:"TEST_HR",
   year:2026,buffer,originalFilename:"historical-private.xlsx",prismaClient:client});
  if(staged.importedRows!==344)throw Error("Unexpected historical source row count");
  const bulk=await recordExitedHistoricalBulk({organizationId:"ISOLATED-ZERMATT-TEST",actorUserId:"TEST_HR",
   batchId:staged.batchId,sourceIds,reviewNote:"HR confirmed that these former employees have no current employee numbers",
   prismaClient:client});
  const summary=await reviewSummary({organizationId:"ISOLATED-ZERMATT-TEST",batchId:staged.batchId,prismaClient:client});
  if(summary.reviewed!==selected.length||summary.unresolved.length!==344-selected.length)throw Error("Exit decisions and pending counts do not reconcile");
  if(summary.canVerify)throw Error("Unsafe: incomplete batch allowed verification");
  let verifyBlocked=false;
  try{await verifyHistoricalBatch({organizationId:"ISOLATED-ZERMATT-TEST",batchId:staged.batchId,actorUserId:"TEST_HR",prismaClient:client});}
  catch(e){verifyBlocked=e.code==="RECONCILIATION_INCOMPLETE";}
  if(!verifyBlocked)throw Error("Unsafe: verification did not block incomplete reviews");
  const empty=await verifiedHistoricalRecords({organizationId:"ISOLATED-ZERMATT-TEST",year:2026,prismaClient:client});
  if(empty.length)throw Error("Unsafe: unverified historical records entered official verified report");
  const originalTotals=buildConsolidatedReport({organizationId:"ISOLATED-ZERMATT-TEST",year:2026,records:source.records}).totals;
  const expected={grossSalary:175524868.12,paye:6305163.04,pensionEmployee:8554745.81,pensionEmployer:10693432.26};
  for(const [key,value] of Object.entries(expected))if(Math.abs(originalTotals[key]-value)>0.02)throw Error("Source financial total mismatch: "+key);
  const exitIds=new Set(sourceIds);
  const exitTotals=buildConsolidatedReport({organizationId:"ISOLATED-ZERMATT-TEST",year:2026,
   records:source.records.filter(x=>exitIds.has(x.sourceId))}).totals;
  const result={status:"PASS",isolatedDatabase:true,sourceRows:source.records.length,
    reviewFileRows:queue.length,exitRecords:bulk.recorded,remainingUnreviewed:summary.unresolved.length,
    canVerify:summary.canVerify,verificationBlocked:verifyBlocked,verifiedReportRows:empty.length,
    auditEvents:audits.length,sourceTotals:expected,exitedSubsetTotals:{
      grossSalary:exitTotals.grossSalary,paye:exitTotals.paye,pensionEmployee:exitTotals.pensionEmployee,
      pensionEmployer:exitTotals.pensionEmployer},postedToPayroll:false};
  return result;
 }finally{await db.close();}
}
if(require.main===module)run({historical:process.argv[2],review:process.argv[3]})
 .then(x=>console.log(JSON.stringify(x,null,2))).catch(e=>{console.error("TEST FAILED:",e.message);process.exitCode=1;});
module.exports={run};
