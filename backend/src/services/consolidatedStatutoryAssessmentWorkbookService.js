"use strict";
/**
 * Offline HR decision-support export only. Candidate identities are suggestions,
 * never verified employee IDs, historical branches, payroll or remittance data.
 */
const XLSX=require("xlsx");

function safeCell(value){
  const raw=String(value??"");
  return /^[\s]*[=+@-]/.test(raw)?"'"+raw:raw;
}
function buildHistoricalAssessmentWorkbook(assessment){
  const wb=XLSX.utils.book_new();
  function sheet(name,records){
    XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(records.length?records:[{Note:"No records"}]),name);
  }
  const s=assessment.summary||{};
  const reviewRows=(assessment.assessments||[]).map(row=>({
    "Source Record ID":safeCell(row.sourceId),
    "Historical Sheet":safeCell(row.sourceSheet),
    "Historical Period":safeCell(row.period),
    "Historical Employee No":safeCell(row.employeeNo),
    "Historical Employee Name":safeCell(row.employeeName),
    "Review Classification":safeCell(row.classification),
    "Matching Candidates":row.candidates?.length||0,
    "HR Decision":row.classification==="ALREADY_REVIEWED"?"ALREADY_REVIEWED":"PENDING",
    "HR Verified Employee No":"",
    "HR Verified Historical Branch":"",
    "Evidence/HR Review Notes":"",
    "Reference":"Match suggestions do not establish historical location or approve identity"
  }));
  const candidates=(assessment.assessments||[]).flatMap(row=>(row.candidates||[]).map(c=>({
    "Source Record ID":safeCell(row.sourceId),
    "Historical Employee Name":safeCell(row.employeeName),
    "Candidate Employee No":safeCell(c.employeeNo),
    "Candidate Employee Name":safeCell(c.employeeName),
    "Match Reason":safeCell(c.matchReason),
    "Status":"SUGGESTION ONLY - HR EVIDENCE REQUIRED"
  })));
  sheet("HR Review Queue",reviewRows);
  sheet("Candidate Suggestions",candidates);
  sheet("Assessment Summary",[
    {Metric:"Report type",Value:"READ-ONLY HR IDENTITY ASSESSMENT"},
    {Metric:"Historical batch",Value:safeCell(assessment.batchId)},
    {Metric:"Batch status",Value:safeCell(assessment.status)},
    {Metric:"Total historical source rows",Value:s.total??0},
    {Metric:"Already reviewed in CHRiS",Value:s.reviewed??0},
    {Metric:"Exact number and name suggestions",Value:s.exactNumberAndName??0},
    {Metric:"Number only - review required",Value:s.numberOnly??0},
    {Metric:"Name only - review required",Value:s.nameOnly??0},
    {Metric:"Conflicting matches - review required",Value:s.conflict??0},
    {Metric:"Ambiguous matches - review required",Value:s.ambiguous??0},
    {Metric:"Unmatched - review required",Value:s.unmatched??0},
    {Metric:"Certification status",Value:"NOT CERTIFIED - assessment is not approval"},
    {Metric:"Historical branch rule",Value:"Do not assign a branch without independent HR evidence"},
    {Metric:"Source handling",Value:"No original historical financial records modified"}
  ]);
  return wb;
}
module.exports={buildHistoricalAssessmentWorkbook,safeCell};
