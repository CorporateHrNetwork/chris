"use strict";
/**
 * Offline HR assessment using a dated employee snapshot.
 * Files remain on the authorized machine; output is private and suggestions only.
 */
const fs=require("node:fs");
const XLSX=require("xlsx");
const {previewHistoricalWorkbook}=require("../src/services/consolidatedStatutoryHistoricalImportService");
const {assessSources}=require("../src/services/consolidatedStatutoryBulkMatchService");
const {buildHistoricalAssessmentWorkbook}=require("../src/services/consolidatedStatutoryAssessmentWorkbookService");
function tabular(file){
 const wb=XLSX.readFile(file,{raw:true});
 return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{raw:false,defval:""});
}
function run({historical,employeeSnapshot,hrReview,output}){
 const preview=previewHistoricalWorkbook({buffer:fs.readFileSync(historical),
   organizationId:"OFFLINE_REVIEW_ONLY",year:2026});
 const users=tabular(employeeSnapshot).filter(x=>x.EmployeeNO).map((x,i)=>{
  const bits=String(x.FullName||"").trim().split(/\s+/).filter(Boolean);
  return {id:"snapshot-"+i,employeeNumber:String(x.EmployeeNO).trim(),
    firstName:bits[0]||"",middleName:bits.slice(1,-1).join(" "),lastName:bits.at(-1)||""};
 });
 const review=tabular(hrReview);
 const idsByRow=new Map(preview.records.map(x=>{
  const parts=x.sourceId.split(":");
  return [parts.at(-2)+":"+parts.at(-1),x.sourceId];
 }));
 const reviewed=[];
 for(const x of review){
  const disposition=String(x["HR Decision"]||"").trim();
  if(disposition!=="EXITED_HISTORICAL"&&disposition!=="VERIFIED")continue;
  const sheet=String(x["Source Sheet"]).trim().toUpperCase()==="PAYE"?"STAFF PAYE":"STAFF PENSION";
  const id=idsByRow.get(sheet+":"+String(x["Original Row"]).trim());
  if(!id)throw Error("Source reference missing for a reviewed HR row");
  reviewed.push(id);
 }
 if(new Set(reviewed).size!==reviewed.length)throw Error("Duplicate reviewed source records");
 if(review.length!==preview.records.length)throw Error("Historical HR review count mismatch");
 const result=assessSources(preview.records,users,reviewed);
 const wb=buildHistoricalAssessmentWorkbook({
  ...result,batchId:"OFFLINE_HR_REVIEW_2026",status:"LOCAL_REVIEW_ONLY"
 });
 XLSX.writeFile(wb,output,{bookType:"xlsx"});
 const {summary}=result;
 return {sourceRows:preview.records.length,employeeSnapshotRows:users.length,
  recordedReviewDecisions:reviewed.length,pending:summary.total-summary.reviewed,
  assessmentCounts:{exactNumberAndName:summary.exactNumberAndName,
   nameOnly:summary.nameOnly,numberOnly:summary.numberOnly,
   ambiguous:summary.ambiguous,conflict:summary.conflict,unmatched:summary.unmatched},
  outputFile:output,createdOnAuthorizedComputer:true,approvalStatus:"NONE - suggestions only"};
}
if(require.main===module){
 const [historical,employeeSnapshot,hrReview,output]=process.argv.slice(2);
 if(!historical||!employeeSnapshot||!hrReview||!output)throw Error("Four file paths required");
 console.log(JSON.stringify(run({historical,employeeSnapshot,hrReview,output}),null,2));
}
module.exports={run};
