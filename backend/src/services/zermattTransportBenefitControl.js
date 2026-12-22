const {cents,invalid}=require('./zermattMidmonthDomain');
const {dateOnly}=require('./zermattSalarySplit');
const HEADERS=['S/No','Location','EmployeeNO','FullName','Position','Department','EmploymentType','Gross Salary','End of the Month','Mid-Month','Payable Days','No Of Extra Day(S)','No Of Ph Day(S)','Bonus','Overtime Pay','Public Holiday Pay','Previous Month Short Payment','Previous Month Outstanding','Previous Month Overpayment','Net','AccountNO','Remark/Notes','Hire / Exit in Period'];
function normalizeInputs(input={}) {
 const days=value=>{const n=Number(value||0);if(!Number.isFinite(n)||n<0||!Number.isSafeInteger(Math.round(n*10000))||Math.abs(n*10000-Math.round(n*10000))>0.0001)invalid('Days must be non-negative with at most four decimal places.',400);return n;};
 const payableDays=input.payableDays==null||input.payableDays===''?null:days(input.payableDays);
 if(payableDays>15)invalid('TSP Payable Days cannot exceed 15.',400);
 return {...(payableDays!==null?{payableDays}:{}),...(input.lastPayableDate?{lastPayableDate:dateOnly(input.lastPayableDate)}:{}),...(input.calculateFromDays===true?{calculateFromDays:true}:{}),extraDays:days(input.extraDays),phDays:days(input.phDays),bonus:cents(input.bonus||0)/100,overtimePhPay:cents(input.overtimePhPay||0)/100,previousShortPayment:input.previousShortPayment==null||input.previousShortPayment===''?null:cents(input.previousShortPayment)/100,previousMonthOutstanding:input.previousMonthOutstanding==null||input.previousMonthOutstanding===''?0:cents(input.previousMonthOutstanding)/100,previousOverpayment:input.previousOverpayment==null||input.previousOverpayment===''?null:cents(input.previousOverpayment)/100};
}
function restorePayableDays(line) {
 return line.payableDaysBase?{...line,...line.payableDaysBase,payableDaysBase:undefined}:line;
}
function applyLastPayableDate(line,value,periodMonth) {
 line=restorePayableDays(line);
 const cutoff=value?dateOnly(value):null;
 if(cutoff&&!cutoff.startsWith(periodMonth+'-'))invalid('Last payable date must be in the selected benefit month.',400);
 const base=line.cutoffBase||{allocation:line.allocation,currentEntitlement:line.currentEntitlement,periodMovement:line.periodMovement};
 if(!cutoff)return {...line,...base,cutoffBase:undefined};
 if(!base.allocation)invalid('A salary basis is required for TSP proration.',400);
 const last=periodMonth+'-15';
 const start=line.hireDate>periodMonth+'-01'?line.hireDate:periodMonth+'-01';
 const cutoffDays=start>last||cutoff<start?0:Math.min(15,Number(cutoff.slice(8)))-Number(start.slice(8))+1;
 const eligibleDays=Math.min(base.allocation.eligibleDays,cutoffDays);
 const currentEntitlement=Math.round(cents(base.allocation.normalMidMonth)*eligibleDays/15)/100;
 return {...line,cutoffBase:base,currentEntitlement,
  allocation:{...base.allocation,eligibleDays,midMonthPayable:currentEntitlement},
  periodMovement:[base.periodMovement,'TSP last payable day '+cutoff+' (inclusive)'].filter(Boolean).join(' · ')};
}
function applyInputs(line,input) {
 const benefitInputs=normalizeInputs(input);
 line=restorePayableDays(line);
 if(benefitInputs.payableDays!==undefined){
  const allocation=line.allocation;
  const max=allocation?.normalMidMonth>0?allocation.eligibleDays:0;
  if(benefitInputs.payableDays>max)invalid(`TSP Payable Days cannot exceed the ${max} eligible days for this employee and period.`,400);
  const currentEntitlement=Math.round(cents(allocation?.normalMidMonth||0)*benefitInputs.payableDays/15)/100;
  line={...line,payableDaysBase:{allocation,currentEntitlement:line.currentEntitlement},currentEntitlement,
   allocation:allocation?{...allocation,eligibleDays:benefitInputs.payableDays,midMonthPayable:currentEntitlement}:null};
 }
 let overtimePay=null,publicHolidayPay=null;
 if(benefitInputs.calculateFromDays){
  const gross=Number(line.allocation?.endMonthGross||0);
  if((benefitInputs.extraDays||benefitInputs.phDays)&&!(gross>0))invalid('An End of the Month gross salary is required to calculate worked days.',400);
  overtimePay=Math.round(gross/26*benefitInputs.extraDays*150)/100;
  publicHolidayPay=Math.round(gross/26*benefitInputs.phDays*200)/100;
  benefitInputs.overtimePhPay=(cents(overtimePay)+cents(publicHolidayPay))/100;
 }
 const ledgerPreviousUnpaid=line.ledgerPreviousUnpaid??line.previousUnpaid;
 const ledgerPreviousOverpaid=line.ledgerPreviousOverpaid??line.previousOverpaid;
 const previousUnpaid=benefitInputs.previousShortPayment??ledgerPreviousUnpaid;
 const previousOverpaid=benefitInputs.previousOverpayment??ledgerPreviousOverpaid;
 const available=cents(line.currentEntitlement)+cents(previousUnpaid)+cents(benefitInputs.previousMonthOutstanding)+cents(benefitInputs.bonus)+cents(benefitInputs.overtimePhPay);
 if(!Number.isSafeInteger(available))invalid('Benefit total is too large to calculate safely.',400);
 const recovered=Math.min(cents(previousOverpaid),available);
 return {...line,overtimePay,publicHolidayPay,ledgerPreviousUnpaid,ledgerPreviousOverpaid,previousUnpaid,previousOverpaid,benefitInputs,overpaidDeduction:recovered/100,overpaidRemaining:(cents(previousOverpaid)-recovered)/100,netPay:(available-recovered)/100};
}
function bankDetailIssues(details) {
 const bank=details||{};
 const accountNumber=String(bank.accountNumber||'').trim();
 return [
  !String(bank.bankName||'').trim()&&'Bank name missing',
  !String(bank.accountName||'').trim()&&'Account name missing',
  !accountNumber?'Account number missing':!/^\d{10}$/.test(accountNumber)&&'Account number must contain exactly 10 digits',
 ].filter(Boolean);
}
function requiresBankDetails(details) {
 return bankDetailIssues(details).length>0;
}
function withImpactNote(snapshot,note) {
 const impactNotes=[...new Set([...(snapshot.impactNotes||[]),String(note).trim()])];
 return {...snapshot,impactNotes};
}
function applyPeriodProration(line,employee,salary,periodMonth) {
 const hire=dateOnly(employee.hireDate);
 const exit=employee.exitDate?dateOnly(employee.exitDate):null;
 const first=periodMonth+'-01',last=periodMonth+'-15';
 const movements=[];
 if(hire.startsWith(periodMonth+'-'))movements.push('Hired '+hire);
 if(exit?.startsWith(periodMonth+'-'))movements.push('Exited '+exit+' (last payable day, inclusive)');
 line.periodMovement=movements.join(' · ');
 const allocation=line.allocation;
 if(!allocation)return;
 const active=['ACTIVE','PROBATION','LEAVE','SUSPENDED'].includes(employee.status);
 const eligible=active||Boolean(exit&&exit>=first);
 const days=eligible&&(!exit||exit>=first)
  ? Math.max(0,allocation.eligibleDays-Math.max(0,exit&&exit<last?15-Number(exit.slice(8,10)):0))
  : 0;
 // Only prorate the standard amount supplied by splitSalary.
 const normalMidMonth=cents(allocation.normalMidMonth);
 if(cents(allocation.endMonthGross)+normalMidMonth!==cents(allocation.fullMonthlyGross))
  invalid('Salary split does not balance. Review the employee salary basis.');
 line.currentEntitlement=Math.round(normalMidMonth*days/15)/100;
 line.allocation={...allocation,eligibleDays:days,midMonthPayable:line.currentEntitlement};
}
function assertDraftAllocations(saved,expected) {
 const byId=new Map(expected.map(row=>[row.employeeId,row]));
 for(const row of saved){
  const line=byId.get(row.employeeId);
  const a=row.snapshot?.allocation;
  const b=line?.allocation;
  if(!line || Boolean(a)!==Boolean(b) || (b && (
   ['normalMidMonth','endMonthGross','fullMonthlyGross','midMonthPercentage'].some(key=>a[key]!==b[key]) ||
   cents(a.endMonthGross)+cents(a.normalMidMonth)!==cents(line.fullMonthlyGross) ||
   row.snapshot.fullMonthlyGross!==line.fullMonthlyGross ||
   row.snapshot.currentEntitlement!==line.currentEntitlement)) || Number(row.netPay)!==Number(line.netPay))
   invalid('TSP allocation changed for '+(line?.employeeNumber||'an employee')+'. Refresh and review the draft before approval.');
  byId.delete(row.employeeId);
 }
 if(byId.size)invalid('TSP employee coverage changed. Refresh the draft before approval.');
}
function buildRegister(lines) {
 return {headers:HEADERS,rows:lines.map((line,index)=>{
  const s=line.snapshot||{},i=normalizeInputs(s.benefitInputs),bank=s.paymentDetails||{};
  const notes=[s.eligibilityNote,s.remark,s.periodMovement,...(s.impactNotes||[])].filter(Boolean);
  const days=s.allocation?.eligibleDays;
  const payableDays=Number(s.allocation?.normalMidMonth ?? s.currentEntitlement ?? 0)===0
   ? 0 : days==null?'':Number(days);
  if(i.payableDays!==undefined)notes.push(`Manually set TSP payable days: ${i.payableDays}`);
  if(days<15&&(days>0||i.lastPayableDate))notes.push(`Mid-Month prorated: ${days}/15 eligible days`);
  if(!i.calculateFromDays&&i.overtimePhPay>0)notes.push(`Previously recorded combined overtime/PH pay: NGN ${i.overtimePhPay.toFixed(2)}`);
  return [index+1,s.location||'',s.employeeNumber||'',s.employeeName||'',s.position||'',s.department||'',s.employmentType||'',Number(s.fullMonthlyGross||0),Number(s.allocation?.endMonthGross||0),Number(s.currentEntitlement||0),payableDays,i.extraDays,i.phDays,i.bonus,s.overtimePay??'',s.publicHolidayPay??'',Number(s.previousUnpaid||0),i.previousMonthOutstanding,Number(s.previousOverpaid||0),Number(line.netPay||0),String(bank.accountNumber||''),notes.join(' · '),s.periodMovement||''];
 })};
}
function ineligibleEmployees(employees,lines,periodMonth) {
 const snapshots=new Map(lines.map(line=>[line.employeeId,line.snapshot]));
 const first=periodMonth+'-01',mid=periodMonth+'-15';
 const end=new Date(Date.UTC(Number(periodMonth.slice(0,4)),Number(periodMonth.slice(5)),0)).toISOString().slice(0,10);
 return employees.flatMap(employee=>{
  const snapshot=snapshots.get(employee.id);
  const hire=employee.hireDate?dateOnly(employee.hireDate):'';
  const exit=employee.exitDate?dateOnly(employee.exitDate):'';
  if(!hire||hire>end||exit&&exit<first)return [];
  if(!snapshot&&!exit&&!['ACTIVE','PROBATION','LEAVE','SUSPENDED'].includes(employee.status))return [];
  if(snapshot?.allocation?.eligibleDays>0&&snapshot.allocation.normalMidMonth>0)return [];
  const type=snapshot?.employmentType||employee.employmentType||'';
  let reason='';
  if(hire>mid)reason='Hired after the mid-month cutoff';
  else if(snapshot?.benefitInputs?.lastPayableDate<hire)reason='TSP cutoff precedes the hire date';
  else if(snapshot?.allocation?.eligibleDays>0&&snapshot.allocation.normalMidMonth===0)reason='Zero mid-month TSP allocation';
  else if(type&&type.toLowerCase().replace(/[\s-]+/g,'')!=='fulltime'&&!snapshot?.eligibilityNote)reason='Employment type is outside full-time TSP eligibility';
  if(!reason)return [];
  return [[employee.employeeNumber,[employee.firstName,employee.middleName,employee.lastName].filter(Boolean).join(' '),
   snapshot?.location||employee.location?.name||'',snapshot?.department||employee.department?.name||'',
   snapshot?.position||employee.designation?.name||'',type,hire,exit,reason]];
 });
}
function benefitTransition(status,action,roles) {
 const rules={
  HEAD_HR_APPROVE:{from:['DRAFT','REJECTED'],role:'HEAD_HR',to:'APPROVED'},
  REOPEN_FOR_CORRECTION:{from:['APPROVED'],role:'HEAD_HR',to:'DRAFT'},
  RETURN_TO_DRAFT:{from:['AUDIT_REVIEW','GM_APPROVAL','REJECTED'],role:'HEAD_HR',to:'DRAFT'},
  CONFIRM_PAYMENT:{from:['APPROVED'],role:'CHIEF_ACCOUNTANT',to:'PAID'},
 };
 const rule=rules[action];
 if(!rule||!rule.from.includes(status))invalid('This action is unavailable in the external benefit approval workflow.');
 if(!roles.includes(rule.role))invalid('The assigned '+rule.role.replaceAll('_',' ')+' must perform this action.',403);
 return rule.to;
}
module.exports={assertDraftAllocations,HEADERS,ineligibleEmployees,applyLastPayableDate,applyPeriodProration,withImpactNote,bankDetailIssues,requiresBankDetails,normalizeInputs,applyInputs,buildRegister,benefitTransition};

