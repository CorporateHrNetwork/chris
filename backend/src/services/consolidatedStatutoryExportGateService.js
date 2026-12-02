"use strict";
/**
 * Prevents misleading "VERIFIED" exports when mandatory year sources are absent.
 * This is a reporting gate only: payroll and statutory remittance status are unchanged.
 */
function coverageFor({organizationSlug,year,historicalRows,approvedRecords}){
  const { branchOf }=require("./consolidatedStatutoryReportService");
  const zermatt2026=organizationSlug==="zermatt-liquor-limited" && Number(year)===2026;
  const months=[...new Set((approvedRecords||[])
    .map(x=>String(x.period||"")).filter(p=>/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(p)))].sort();
  const missingApprovedBranchRows=(approvedRecords||[]).filter(x=>!branchOf(x.branch)).length;
  const needed=zermatt2026?["2026-10","2026-11","2026-12"]:[];
  const missing=needed.filter(p=>!months.includes(p));
  return {
    historicalRequired:zermatt2026,
    historicalVerifiedRows:Number(historicalRows||0),
    approvedPayrollRows:(approvedRecords||[]).length,
    missingApprovedBranchRows,
    approvedPeriods:months,
    pendingApprovedPeriods:missing,
    completeYearCoverage:zermatt2026?Number(historicalRows||0)>0&&missing.length===0:null,
  };
}
function validateVerifiedExport(coverage){
  if(coverage.historicalRequired && !coverage.historicalVerifiedRows)
    return {ready:false,code:"HISTORICAL_BATCH_NOT_VERIFIED",
      message:"The 2026 historical January–September import has not passed HR reconciliation. A verified export is not available."};
  if(!coverage.approvedPayrollRows)
    return {ready:false,code:"NO_APPROVED_PAYROLL_RECORDS",
      message:"No approved payroll records are available for this annual verified export."};
  if(Number(coverage.missingApprovedBranchRows||0)>0)
    return {ready:false,code:"APPROVED_PAYROLL_BRANCH_UNVERIFIED",
      message:`${coverage.missingApprovedBranchRows} approved payroll lines have no verified payroll-period branch. Resolve branch evidence before exporting an officially verified branch register.`};
  return {ready:true,partial:coverage.completeYearCoverage===false,
    warning:coverage.completeYearCoverage===false?
      "Partial reporting year: missing approved payroll periods must not be represented as complete.":null};
}
module.exports={coverageFor,validateVerifiedExport};
