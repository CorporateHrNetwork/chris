"use strict";
const XLSX = require("xlsx");
const text = v => String(v ?? "").trim();
const day = v => { if(!v)return ""; const d=new Date(v);return Number.isNaN(d.getTime())?"":d.toISOString().slice(0,10); };
const num = v => Number(v || 0);
const pct = (n,d) => d>0 ? Math.round(n/d*10000)/100 : "Unavailable";
function branchName(name,code) {
 const s=text(name),u=(s+" "+text(code)).toUpperCase();
 if(/\b(ABJ|ABUJA|HO)\b|HEAD OFFICE/.test(u))return "Abuja";
 if(/\b(LAG|LAGOS)\b/.test(u))return "Lagos";
 if(/\bPHC\b|PORT\s*HARCOURT/.test(u))return "Port Harcourt";
 return s || text(code) || "Unassigned";
}
function bankName(value) {
 const s=text(value),key=s.toUpperCase().replace(/[^A-Z0-9]/g,"");
 const aliases={ZENITH:"Zenith Bank",ZENITHBANK:"Zenith Bank",ZENITHBANKPLC:"Zenith Bank",
  GTB:"Guaranty Trust Bank",GTBANK:"Guaranty Trust Bank",GUARANTYTRUSTBANK:"Guaranty Trust Bank",GUARANTYTRUSTBANKPLC:"Guaranty Trust Bank",
  UBA:"United Bank for Africa",UNITEDBANKFORAFRICA:"United Bank for Africa",UNITEDBANKFORAFRICAPLC:"United Bank for Africa",
  FIRSTBANK:"First Bank of Nigeria",FIRSTBANKOFNIGERIA:"First Bank of Nigeria",FIRSTBANKOFNIGERIALTD:"First Bank of Nigeria",
  ACCESS:"Access Bank",ACCESSBANK:"Access Bank",ACCESSBANKPLC:"Access Bank",
  FIDELITY:"Fidelity Bank",FIDELITYBANK:"Fidelity Bank",FIDELITYBANKPLC:"Fidelity Bank",
  FCMB:"First City Monument Bank",FIRSTCITYMONUMENTBANK:"First City Monument Bank",FIRSTCITYMONUMENTBANKPLC:"First City Monument Bank",
  UNIONBANK:"Union Bank",UNIONBANKPLC:"Union Bank",WEMABANK:"Wema Bank",WEMABANKPLC:"Wema Bank",OPAY:"OPay",PALMPAY:"PalmPay"};
 return aliases[key] || s;
}
function reportPeriod(run,now=new Date()) {
 let from=day(run.periodStart), to=day(run.periodEnd);
 if(!from || !to) {
  const m=/^(\d{4})-(0[1-9]|1[0-2])$/.exec(text(run.periodCode));
  if(!m)return null;
  from=m[0]+"-01";to=new Date(Date.UTC(+m[1],+m[2],0)).toISOString().slice(0,10);
 }
 const today=new Date(now.getTime()+3600000).toISOString().slice(0,10);
 return {from,to,asOf:today<to?today:to};
}
async function loadMonthly(db,organizationId,run,locationIds=null) {
 const p=reportPeriod(run);if(!p || p.asOf<p.from)return null;
 const scope=locationIds || null;
 // Load event-date evidence, not payroll inclusion candidates. The SQL scope is
 // tenant-bound; event rows are additionally filtered by event location in build.
 const [episodes,attendance,locations]=await Promise.all([
 db.$queryRawUnsafe(`SELECT ep.id,ep."employeeId",ep."sequenceNumber",ep."startDate",ep."endDate",ep."startLocationId",ep."endLocationId",ep."startStatus",ep."endStatus",e."locationId",e."employeeNumber",concat_ws(' ',e."firstName",e."middleName",e."lastName") AS "employeeName",e."employmentType",
  x."exitType",x."financialStatus",s."netSettlement",s.status AS "settlementStatus"
  FROM employee_employment_episodes ep JOIN employees e ON e.id=ep."employeeId" AND e."organizationId"=ep."organizationId"
  LEFT JOIN LATERAL (SELECT x.* FROM employee_exit_processes x WHERE x."organizationId"=ep."organizationId" AND x."employeeId"=ep."employeeId" AND x.status='COMPLETED' AND x."cancelledAt" IS NULL AND x."lastWorkingDay"::date=ep."endDate"::date ORDER BY x."completedAt" DESC LIMIT 1) x ON true
  LEFT JOIN exit_settlements s ON s."organizationId"=ep."organizationId" AND s."exitProcessId"=x.id
  WHERE ep."organizationId"=$1 AND ep."startDate"::date<=$3::date AND (ep."endDate" IS NULL OR ep."endDate"::date>=$2::date)
  AND ($4::text[] IS NULL OR ep."startLocationId"=ANY($4) OR ep."endLocationId"=ANY($4) OR e."locationId"=ANY($4))`,organizationId,p.from,p.asOf,scope),
 db.$queryRawUnsafe(`SELECT a."employeeId",e."employeeNumber",concat_ws(' ',e."firstName",e."middleName",e."lastName") AS "employeeName",e."locationId",a."attendanceDate",a.status::text AS status,
  EXISTS(SELECT 1 FROM leave_requests l WHERE l."organizationId"=a."organizationId" AND l."employeeId"=a."employeeId" AND l.status IN ('APPROVED','ACTIVE','COMPLETED') AND l."cancelledAt" IS NULL AND a."attendanceDate"::date BETWEEN l."startDate"::date AND l."endDate"::date) AS "approvedLeave"
  FROM attendance_records a JOIN employees e ON e.id=a."employeeId" AND e."organizationId"=a."organizationId"
  WHERE a."organizationId"=$1 AND a."attendanceDate"::date BETWEEN $2::date AND $3::date AND ($4::text[] IS NULL OR e."locationId"=ANY($4))`,organizationId,p.from,p.asOf,scope),
 db.$queryRawUnsafe('SELECT id,name,code FROM organization_locations WHERE "organizationId"=$1 AND ($2::text[] IS NULL OR id=ANY($2))',organizationId,scope)
 ]);
 return {period:p,episodes,attendance,locations,scope};
}
function appendMonthly(workbook,data,lines=[],meta=new Map(),previous=null) {
 if(!data)return;
 const {period:p,episodes,attendance,locations,scope}=data;
 const labels=new Map(locations.map(l=>[l.id,branchName(l.name,l.code)]));
 const allowed=id=>!scope || scope.includes(id);
 const label=id=>labels.get(id)||"Unassigned";
 const between=d=>d && d>=p.from && d<=p.asOf;
 const hires=episodes.filter(e=>between(day(e.startDate))&&allowed(e.startLocationId));
 const exits=episodes.filter(e=>between(day(e.endDate))&&allowed(e.endLocationId));
 const recorded=attendance.filter(a=>allowed(a.locationId)&&!a.approvedLeave&&["PRESENT","ABSENT","LATE","HALF_DAY"].includes(a.status));
 const append=(name,headers,rows)=>{const ws=XLSX.utils.aoa_to_sheet([headers,...rows]);ws["!cols"]=headers.map(h=>({wch:/Interpretation|Recommendation|Method|Evidence/.test(h)?64:/Name|Branch|Scope/.test(h)?28:20}));if(rows.length)ws["!autofilter"]={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:rows.length,c:headers.length-1}})};XLSX.utils.book_append_sheet(workbook,ws,name);};
 append("New Hires in the Month",["Employee No","Employee Name","Branch","Start Date","Event","Employment Type"],hires.map(e=>[e.employeeNumber,e.employeeName,label(e.startLocationId),day(e.startDate),e.sequenceNumber>1?"Rehire":"New hire",e.employmentType]));
 append("Exits in the Month",["Employee No","Employee Name","Branch","Last Working Day","Exit Type","Evidence","Settlement Status","Net Settlement"],exits.map(e=>[e.employeeNumber,e.employeeName,label(e.endLocationId),day(e.endDate),e.exitType||e.endStatus||"Recorded end",e.exitType?"Completed exit":"Employment episode end",e.settlementStatus||"Not available",e.netSettlement==null?"":num(e.netSettlement)]));
 append("Absence Records",["Employee No","Employee Name","Branch","Attendance Date","Recorded Status"],recorded.filter(a=>a.status==="ABSENT").map(a=>[a.employeeNumber,a.employeeName,label(a.locationId),day(a.attendanceDate),a.status]));
 const lineBranch=l=>{const m=meta.get(l.employeeId)||{},s=l.details?.organizationSnapshot||{};return branchName(s.locationName||m.branch,s.locationCode||m.branchCode);};
 const groups=[...new Set([...labels.values(),...(!scope?lines.map(lineBranch):[]),...hires.map(e=>label(e.startLocationId)),...exits.map(e=>label(e.endLocationId))])].sort();
 const scopes=[...(!scope?[["Organization-wide",null]]:[]),...groups.map(b=>[b,b])];
 const kpis=[],insights=[],payroll=[],types=[];
 for(const [name,b] of scopes){
  const matches=id=>b==null || label(id)===b;
  // Episode boundary counts use start location at opening and recorded end/current location at closing.
  // Historical transfers within an episode may not be dated; branch turnover is explicitly indicative.
  const before=episodes.filter(e=>day(e.startDate)<p.from&&(!e.endDate||day(e.endDate)>=p.from)&&allowed(e.startLocationId)&&matches(e.startLocationId));
  const after=episodes.filter(e=>day(e.startDate)<=p.asOf&&(!e.endDate||day(e.endDate)>p.asOf)&&allowed(e.endLocationId||e.locationId)&&matches(e.endLocationId||e.locationId));
  const opening=new Set(before.map(e=>e.employeeId)).size,closing=new Set(after.map(e=>e.employeeId)).size;
  const h=hires.filter(e=>matches(e.startLocationId)),x=exits.filter(e=>matches(e.endLocationId)),att=recorded.filter(a=>matches(a.locationId));
  const abs=att.filter(a=>a.status==="ABSENT").length,turn=pct(x.length,(opening+closing)/2),ar=pct(abs,att.length);
  kpis.push([name,opening,closing,h.filter(e=>e.sequenceNumber===1).length,h.filter(e=>e.sequenceNumber>1).length,x.length,turn,att.length,abs,ar,b==null?"Employment episode boundary count":"Indicative; branch transfer dates may be unavailable"]);
  const cur=lines.filter(l=>b==null|| (scope?branchName(meta.get(l.employeeId)?.branch,meta.get(l.employeeId)?.branchCode)===b:lineBranch(l)===b)),prior=previous?.filter(l=>b==null||lineBranch(l)===b);
  const sum=(items,fn)=>items.reduce((a,l)=>a+num(fn(l)),0),gross=sum(cur,l=>l.grossPay),net=sum(cur,l=>l.netPreview),priorGross=prior?sum(prior,l=>l.grossPay):null;
  const deduct=sum(cur,l=>num(l.deductions)+num(l.advanceRecovery)+num(l.loanRecovery)),stat=sum(cur,l=>{const s=l.details?.statutory||{};return num(s.employerPension)+num(s.nsitfEmployer)+num(s.itfEmployerAccrual);});
  const overtime=sum(cur,l=>(l.details?.allowanceItems||l.details?.customAllowances||[]).filter(i=>/overtime|extra day|extra hours/i.test([i.name,i.label,i.code].join(" "))).reduce((a,i)=>a+num(i.value??i.amount),0));
  payroll.push([name,cur.length,gross,net,deduct,stat,overtime,priorGross??"Unavailable",priorGross==null?"Unavailable":gross-priorGross,priorGross==null?"Unavailable":pct(gross-priorGross,priorGross)]);
  const byType=new Map();for(const l of cur){const t=l.details?.organizationSnapshot?.employmentType||meta.get(l.employeeId)?.employmentType||"Unknown";const a=byType.get(t)||[0,0,0];a[0]++;a[1]+=num(l.grossPay);a[2]+=num(l.netPreview);byType.set(t,a);}
  for(const [t,a] of byType)types.push([name,t,...a]);
  insights.push([name,"Labour turnover",x.length?"Moderate":"Normal",x.length+" recorded exit(s); turnover "+turn+(typeof turn==="number"?"%":""),x.length?"Review exit reasons, retention and replacement needs.":"Monitor workforce movement."]);
  insights.push([name,"Absenteeism",!att.length?"High":abs?"Moderate":"Normal",!att.length?"No eligible daily attendance records; absence rate unavailable.":abs+" recorded absent day(s) across "+att.length+" eligible attendance records.","Reconcile rosters and approved exceptions; do not treat unrecorded days or payroll shortfalls as absence."]);
  insights.push([name,"Payroll variance",priorGross==null?"Moderate":gross!==priorGross?"Moderate":"Normal",priorGross==null?"Prior approved payroll unavailable for comparison.":"Gross change: "+(gross-priorGross).toFixed(2),"Reconcile headcount, salary revisions, allowances and deductions before submission."]);
  const negative=cur.filter(l=>num(l.netPreview)<0).length;insights.push([name,"Negative net pay",negative?"Critical":"Normal",negative+" payroll line(s) with negative net pay.","Verify recovery amounts and obtain authorized resolution before payout."]);
  const unsettled=x.filter(e=>!["PAID","CLOSED","WAIVED"].includes(e.settlementStatus));insights.push([name,"Exit settlements",unsettled.length?"High":"Normal",unsettled.length+" recorded exits without a settled status.","Review settlement register and clearance; verify obligations with Accounts."]);
 }
 append("Monthly Workforce KPIs",["Scope","Opening Headcount","Closing Headcount (as of)","New Hires","Rehires","Exits","Labour Turnover (%)","Recorded Working Days","Recorded Absent Days","Recorded Absence Rate (%)","Evidence"],kpis);
 append("Payroll Metrics",["Scope","Payroll Headcount","Gross Pay","Net Pay","Deductions & Recoveries","Employer Statutory Cost","Overtime (configured items)","Prior Approved Gross","Gross Variance","Gross Growth (%)"],payroll);
 append("Employment Type Analysis",["Scope","Employment Type","Headcount","Gross Pay","Net Pay"],types);
 append("Management Recommendations",["Scope","Metric","Criticality","Interpretation","Recommendation"],insights);
 append("Monthly Report Basis",["Metric","Method"],[["Period",p.from+" through "+p.asOf+" (payroll period ends "+p.to+")"],["Hires/exits","Employment episode start/end dates; rehires reported separately; completed exit match shown where available."],["Headcount and turnover","Distinct employees in episodes at boundaries; exits / average opening and closing headcount. Branch allocation indicative where transfers are not effective-dated."],["Absenteeism","ABSENT / recorded PRESENT, LATE, HALF_DAY and ABSENT records; approved leave excluded. Not a roster-wide absence rate where attendance is incomplete."],["Payroll","Saved run values, not a new payroll calculation. Overtime includes configured matching allowance items."],["Criticality","Indicative review priorities, not approved company thresholds. Critical = negative net pay; High = missing attendance evidence or unsettled exits; Moderate = detected movements, variance or missing prior comparison; Normal = no issue observed."],["Scope","Branch event location and current attendance location; selected-scope reports omit organization-wide totals."]]);
}
module.exports={branchName,bankName,reportPeriod,loadMonthly,appendMonthly};
