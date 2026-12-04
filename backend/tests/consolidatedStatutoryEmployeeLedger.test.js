"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),XLSX=require("xlsx");
const {buildConsolidatedReport}=require("../src/services/consolidatedStatutoryReportService");
const {buildEmployeeEvidenceWorkbook,monthOf}=require("../src/services/consolidatedStatutoryEmployeeLedgerService");
function report(records){return buildConsolidatedReport({organizationId:"tenant-z",year:2026,records:records.map((r,i)=>({organizationId:"tenant-z",year:2026,
sourceId:"source"+i,employeeNo:"ZLL"+i,employeeName:"Fictional Employee "+i,...r}))});}
test("approved October and November lines stay individual monthly facts; no draft included",()=>{
 const r=report([
 {sourceType:"APPROVED_PAYROLL",payrollStatus:"APPROVED",period:"2026-10",grossSalary:123,netSalary:98,employeeId:"id-1",branch:null},
 {sourceType:"APPROVED_PAYROLL",payrollStatus:"APPROVED",period:"2026-11",grossSalary:140,netSalary:107,employeeId:"id-1",branch:"Lagos"},
 {sourceType:"APPROVED_PAYROLL",payrollStatus:"DRAFT",period:"2026-10",grossSalary:5000}
 ]);
 const {workbook,counts}=buildEmployeeEvidenceWorkbook(r);
 const monthly=XLSX.utils.sheet_to_json(workbook.Sheets["Actual Monthly Payroll"]);
 assert.equal(monthly.length,2);assert.deepEqual(monthly.map(x=>x["Payroll Month"]),["2026-10","2026-11"]);
 assert.deepEqual(monthly.map(x=>x.grossSalary),[123,140]);
 assert.equal(monthly[0]["Branch at Source Period"],"UNVERIFIED");
 assert.equal(counts.exceptions,1);
});
test("Jan-Sep aggregate historical row is retained once, never spread into monthly estimates",()=>{
 const r=report([
 {sourceType:"HISTORICAL_IMPORT",period:"9 Months",grossSalary:900,paye:45,employeeId:null,branch:null},
 {sourceType:"HISTORICAL_IMPORT",period:"JANUARY 2026",pensionEmployee:100,pensionEmployer:125,employeeId:"id-1",branch:"Abuja"},
 {sourceType:"APPROVED_PAYROLL",payrollStatus:"APPROVED",period:"2026-10",grossSalary:1000,employeeId:"id-1"}
 ]);
 const {workbook,counts}=buildEmployeeEvidenceWorkbook(r);
 const hist=XLSX.utils.sheet_to_json(workbook.Sheets["Historical Source Periods"]);
 const monthly=XLSX.utils.sheet_to_json(workbook.Sheets["Actual Monthly Payroll"]);
 assert.equal(hist.length,2);assert.equal(monthly.length,1);
 assert.equal(hist[0]["Explicit Historical Month"],"NOT SPECIFIED");
 assert.equal(hist[0]["Original Source Period"],"9 Months");
 assert.equal(hist[0]["Monthly Allocation"],"NONE - amounts retained exactly as recorded");
 assert.equal(hist[1]["Explicit Historical Month"],"2026-01");
 assert.equal(counts.historicalIndividualRows,2);
});
test("historical name alone never creates verified employee link",()=>{
 const r=report([{sourceType:"HISTORICAL_IMPORT",period:"5 Months",grossSalary:300,employeeName:"A Single Name",employeeNo:"TEST"}]);
 const x=XLSX.utils.sheet_to_json(buildEmployeeEvidenceWorkbook(r).workbook.Sheets["Historical Source Periods"])[0];
 assert.equal(x["Identity Status"],"IDENTITY NOT YET VERIFIED");
 assert.equal(x["Verified CHRiS Employee ID"],"");
});
test("Excel formula-shaped employee names cannot execute formulas",()=>{
 const r=report([{sourceType:"HISTORICAL_IMPORT",period:"9 Months",employeeName:"=HYPERLINK(\"https://x.test\")",paye:100}]);
 const workbook=buildEmployeeEvidenceWorkbook(r).workbook;
 const written=XLSX.read(XLSX.write(workbook,{type:"buffer",bookType:"xlsx"}),{type:"buffer"});
 const x=XLSX.utils.sheet_to_json(written.Sheets["Historical Source Periods"])[0];
 assert.ok(x["Employee Name"].startsWith("'=HYPERLINK"));
});
test("source-period lookup does not guess dates from aggregate month count",()=>{
 assert.equal(monthOf("9 Months",2026),null);
 assert.equal(monthOf("JANUARY 2026",2026),"2026-01");
 assert.equal(monthOf("2026-11",2026),"2026-11");
 assert.equal(monthOf("SEPTEMBER 2025",2026),null);
});
test("duplicate source rows are rejected to avoid overstated totals",()=>{
 const r=report([{sourceType:"HISTORICAL_IMPORT",period:"9 Months",sourceId:"same"},{sourceType:"HISTORICAL_IMPORT",period:"9 Months",sourceId:"same"}]);
 // report core deduplicates; ledger also defends against directly supplied duplicate rows.
 const duplicate={...r,rows:[r.rows[0],r.rows[0]]};
 assert.throws(()=>buildEmployeeEvidenceWorkbook(duplicate),/Duplicate source record/);
});
