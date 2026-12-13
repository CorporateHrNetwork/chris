"use strict";
/**
 * Employee-level evidence ledger: actual approved payroll months are distinct
 * from imported source periods. Never distribute aggregated historical amounts.
 */
const XLSX=require("xlsx");
const { COMPONENTS }=require("./consolidatedStatutoryReportService");
const moneyKeys=COMPONENTS.filter(x=>x!=="otherEmployeeDeductions"&&x!=="otherEmployerContributions");
function safeText(v){
  if(v===null||v===undefined)return "";
  const s=String(v);
  return /^[\s]*[=+@-]/.test(s)?"'"+s:s;
}
function monthOf(period,year){
  const s=String(period||"").trim().toUpperCase();
  if(new RegExp("^"+year+"-(0[1-9]|1[0-2])$").test(s)) return s;
  const words=["JANUARY","FEBRUARY","MARCH","APRIL","MAY","JUNE","JULY","AUGUST","SEPTEMBER","OCTOBER","NOVEMBER","DECEMBER"];
  const m=words.findIndex(x=>s===x+" "+year);
  return m<0?null:year+"-"+String(m+1).padStart(2,"0");
}
function ledgerRecord(row,identity){
  const out={
    "Employee Number":safeText(row.employeeNo),
    "Employee Name":safeText(row.employeeName),
    "Verified CHRiS Employee ID":safeText(row.employeeId),
    "Identity Status":identity,
    "Branch at Source Period":safeText(row.branch)||"UNVERIFIED",
    "Department":safeText(row.department),
    "Original Source Period":safeText(row.period),
    "Data Source":row.sourceType,
    "Source Record ID":safeText(row.sourceId),
    "Remittance Evidence":"NOT VERIFIED BY THIS REPORT",
  };
  for(const k of moneyKeys)out[k]=row[k]??null;
  return out;
}
function buildEmployeeEvidenceWorkbook(report,{mode="PREVIEW",throughMonth="2026-11"}={}){
  if(!report||!Array.isArray(report.rows)||!report.organizationId)throw Error("Source-scoped report required");
  const book=XLSX.utils.book_new();
  const monthly=[],historical=[],issues=[],sourceKeys=new Set();
  for(const row of report.rows){
    const key=row.sourceType+"|"+row.sourceId;
    if(sourceKeys.has(key))throw Error("Duplicate source record in employee ledger: "+key);
    sourceKeys.add(key);
    if(row.sourceType==="APPROVED_PAYROLL"){
      if(row.payrollStatus!=="APPROVED")throw Error("Unapproved payroll is not an employee ledger source");
      const m=monthOf(row.period,report.year);
      if(!m || row.period!==m)throw Error("Approved payroll line lacks a valid individual month");
      if(m>throughMonth)continue;
      const x=ledgerRecord(row,row.employeeId?"PAYROLL EMPLOYEE ID":"EMPLOYEE ID MISSING");
      monthly.push({"Payroll Month":m,...x,"Record Basis":"ACTUAL APPROVED PAYROLL LINE"});
      if(!row.branch)issues.push({type:"APPROVED_PAYROLL_BRANCH_UNVERIFIED",sourceId:safeText(row.sourceId),employeeNumber:safeText(row.employeeNo),period:m});
    }else if(row.sourceType==="HISTORICAL_IMPORT"){
      const m=monthOf(row.period,report.year);
      const identified=Boolean(row.employeeId);
      const x=ledgerRecord(row,identified?"HR VERIFIED MATCH":"IDENTITY NOT YET VERIFIED");
      historical.push({"Explicit Historical Month":m||"NOT SPECIFIED",
        ...x,"Record Basis":m?"ORIGINAL SINGLE MONTH SOURCE":"ORIGINAL AGGREGATED SOURCE PERIOD",
        "Monthly Allocation":"NONE - amounts retained exactly as recorded"});
      if(!identified && row.identityDisposition!=="EXITED_HISTORICAL")issues.push({type:"HISTORICAL_IDENTITY_REVIEW_REQUIRED",sourceId:safeText(row.sourceId),employeeNumber:safeText(row.employeeNo),period:safeText(row.period)});
    }
  }
  function add(name,rows){XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet(rows.length?rows:[{"Status":"No source records"}]),name);}
  add("Read Me",[
    {Item:"Reporting year",Value:report.year},
    {Item:"Data status",Value:mode==="PREVIEW"?"UNVERIFIED SOURCE PREVIEW - NOT CERTIFIED":"REVIEWED SOURCE RECORDS - NOT A PAYMENT RECEIPT"},
    {Item:"Approved monthly payroll lines",Value:monthly.length},
    {Item:"Historical individual source rows",Value:historical.length},
    {Item:"Scope through",Value:throughMonth},
    {Item:"Monthly view rule",Value:"Only actual approved individual payroll months. No estimated January-September allocation."},
    {Item:"Historical view rule",Value:"Original source period retained. A record labelled '9 Months' is NOT nine monthly records."},
    {Item:"Identity rule",Value:"Do not merge historical records by employee name or legacy number without HR verified identity."},
    {Item:"Branch rule",Value:"Missing payroll-period branch remains UNVERIFIED; current employee branch cannot substitute."},
    {Item:"Statutory rule",Value:"Recorded liabilities do not establish actual remittance."},
    {Item:"Figures",Value:"Not a complete January-November month-by-month salary series where historical source is aggregated."}
  ]);
  add("Actual Monthly Payroll",monthly);
  add("Historical Source Periods",historical);
  add("Review Exceptions",issues);
  return {workbook:book,counts:{approvedMonthlyLines:monthly.length,historicalIndividualRows:historical.length,exceptions:issues.length}};
}
module.exports={monthOf,buildEmployeeEvidenceWorkbook};
