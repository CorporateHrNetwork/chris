"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const XLSX=require("xlsx");
const {buildHistoricalAssessmentWorkbook,safeCell}=require("../src/services/consolidatedStatutoryAssessmentWorkbookService");
test("all 344 historical source rows remain visible in HR assessment, never auto-approved",()=>{
 const assessments=Array.from({length:344},(_,i)=>({
  sourceId:"source:"+i,sourceSheet:i<181?"STAFF PAYE":"STAFF PENSION",
  employeeName:"Fictional Staff "+i,employeeNo:i<181?"TEST"+i:"",
  period:"9 Months",classification:i<62?"ALREADY_REVIEWED":"NAME_ONLY_REVIEW",
  candidates:i<62?[]:[{employeeNo:"FAKE"+i,employeeName:"Possible Staff "+i,matchReason:"EXACT_NAME_TOKENS"}]
 }));
 const wb=buildHistoricalAssessmentWorkbook({batchId:"test-batch",status:"PENDING_RECONCILIATION",
  summary:{total:344,reviewed:62,nameOnly:282},assessments});
 assert.deepEqual(wb.SheetNames,["HR Review Queue","Candidate Suggestions","Assessment Summary"]);
 const queue=XLSX.utils.sheet_to_json(wb.Sheets["HR Review Queue"],{defval:""});
 const candidates=XLSX.utils.sheet_to_json(wb.Sheets["Candidate Suggestions"],{defval:""});
 assert.equal(queue.length,344);
 assert.equal(candidates.length,282);
 assert.equal(queue.filter(r=>r["HR Decision"]==="PENDING").length,282);
 assert.ok(queue.every(r=>r["HR Verified Historical Branch"]===""));
 assert.ok(queue.every(r=>r["HR Verified Employee No"]===""));
 assert.ok(candidates.every(x=>x.Status.startsWith("SUGGESTION ONLY")));
 const binary=XLSX.write(wb,{type:"buffer",bookType:"xlsx"});
 assert.equal(XLSX.read(binary,{type:"buffer"}).SheetNames.length,3);
});
test("spreadsheet cell values that resemble formulas remain plain text",()=>{
 assert.equal(safeCell("=HYPERLINK(\"https://example.com\")"),"'=HYPERLINK(\"https://example.com\")");
 assert.equal(safeCell("+SUM(1,2)"),"'+SUM(1,2)");
 assert.equal(safeCell("Normal HR name"),"Normal HR name");
});
