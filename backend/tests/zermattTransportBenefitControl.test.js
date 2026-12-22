const test=require('node:test'),assert=require('node:assert/strict'),XLSX=require('xlsx');
const c=require('../src/services/zermattTransportBenefitControl');
const d=require('../src/services/zermattMidmonthDomain');
const employee={id:'e',employeeNumber:'Z1',employeeName:'Fixture Employee',employmentType:'Full-Time',hireDate:'2020-01-01',status:'ACTIVE'};
const base=()=>d.buildLine({employee,salary:{fullMonthlyGross:200000},periodMonth:'2026-11',unpaid:10000,overpaid:5000});
test('Head HR approves benefits for external workflow without altering regular payroll approval stages',()=>{
 assert.equal(c.benefitTransition('DRAFT','HEAD_HR_APPROVE',['HEAD_HR']),'APPROVED');
 assert.equal(c.benefitTransition('REJECTED','HEAD_HR_APPROVE',['HEAD_HR']),'APPROVED');
 assert.throws(()=>c.benefitTransition('DRAFT','HEAD_HR_APPROVE',['PAYROLL_AUDITOR']),/assigned HEAD HR/);
 assert.throws(()=>c.benefitTransition('DRAFT','AUDIT_APPROVE',['PAYROLL_AUDITOR']),/external benefit/);
 assert.throws(()=>c.benefitTransition('PAID','HEAD_HR_APPROVE',['HEAD_HR']));
 assert.equal(c.benefitTransition('AUDIT_REVIEW','RETURN_TO_DRAFT',['HEAD_HR']),'DRAFT');
 assert.equal(c.benefitTransition('APPROVED','CONFIRM_PAYMENT',['CHIEF_ACCOUNTANT']),'PAID');
 assert.throws(()=>c.benefitTransition('APPROVED','CONFIRM_PAYMENT',['HEAD_HR']),/CHIEF ACCOUNTANT/);
 assert.equal(d.transition('DRAFT','SUBMIT',['HEAD_HR']),'AUDIT_REVIEW');
 assert.throws(()=>d.transition('DRAFT','HEAD_HR_APPROVE',['HEAD_HR']));
});
test('benefit inputs add approved amounts once and preserve capped overpayment recovery',()=>{
 const result=c.applyInputs(base(),{extraDays:2,phDays:1,bonus:1000,overtimePhPay:2000});
 assert.equal(result.netPay,58000);
 const capped=c.applyInputs({...base(),previousOverpaid:80000},{extraDays:2,phDays:1,bonus:1000,overtimePhPay:2000});
 assert.equal(capped.overpaidDeduction,63000);
 assert.equal(capped.overpaidRemaining,17000);
 assert.equal(capped.netPay,0);
 const counts=c.applyInputs(base(),{extraDays:2,phDays:1});
 assert.equal(counts.netPay,base().netPay,'Reference day counts do not create guessed pay');
 for(const input of [{bonus:-1},{overtimePhPay:1.001},{extraDays:-1},{phDays:Infinity}])assert.throws(()=>c.normalizeInputs(input));
});
test('authoritative export has all 23 columns in order and keeps AccountNO as text',()=>{
 assert.deepEqual(c.HEADERS,['S/No','Location','EmployeeNO','FullName','Position','Department','EmploymentType','Gross Salary','End of the Month','Mid-Month','Payable Days','No Of Extra Day(S)','No Of Ph Day(S)','Bonus','Overtime Pay','Public Holiday Pay','Previous Month Short Payment','Previous Month Outstanding','Previous Month Overpayment','Net','AccountNO','Remark/Notes','Hire / Exit in Period']);
 const s=c.applyInputs({...base(),location:'Fixture Branch',position:'Fixture Position',department:'Fixture Department',paymentDetails:{accountNumber:'0012345678'}},{extraDays:2,phDays:1,bonus:1000,overtimePhPay:2000});
 const r=c.buildRegister([{snapshot:s,netPay:s.netPay}]);
 assert.deepEqual(r.rows[0],[1,'Fixture Branch','Z1','Fixture Employee','Fixture Position','Fixture Department','Full-Time',200000,150000,50000,15,2,1,1000,'','',10000,0,5000,58000,'0012345678','Previously recorded combined overtime/PH pay: NGN 2000.00','']);
 const w=XLSX.utils.book_new();
 const {appendRegisterSheets}=require('../src/services/payrollRegisterExport');
 appendRegisterSheets(w,{...r,branchIndex:1,employeeIndex:2,masterName:'Register'});
 const loaded=XLSX.read(XLSX.write(w,{type:'buffer',bookType:'xlsx'}),{type:'buffer'});
 assert.equal(loaded.Sheets.Register.U2.v,'0012345678');assert.equal(loaded.Sheets.Register.U2.t,'s');
 for(const name of ['Register','Fixture Branch']) {
  assert.equal(loaded.Sheets[name].K1.v,'Payable Days');
  assert.equal(loaded.Sheets[name].K2.v,15);
  assert.equal(loaded.Sheets[name].K2.t,'n');
 }
});


test('prior-month corrections replace ledger totals, reset to ledger, and apply once on repeated recalculation',()=>{
 const input={previousShortPayment:20000,previousOverpayment:90000,bonus:1000,overtimePhPay:2000};
 const corrected=c.applyInputs(base(),input);
 assert.equal(corrected.netPay,0);assert.equal(corrected.overpaidRemaining,17000);
 assert.equal(corrected.ledgerPreviousUnpaid,10000);assert.equal(corrected.ledgerPreviousOverpaid,5000);
 assert.deepEqual(c.applyInputs(corrected,input),corrected);
 const reset=c.applyInputs(corrected,{previousShortPayment:'',previousOverpayment:''});
 assert.equal(reset.previousUnpaid,10000);assert.equal(reset.previousOverpaid,5000);assert.equal(reset.netPay,55000);
 const zero=c.applyInputs(corrected,{previousShortPayment:0,previousOverpayment:0});
 assert.equal(zero.netPay,50000);assert.equal(zero.previousUnpaid,0);assert.equal(zero.previousOverpaid,0);
 assert.throws(()=>c.normalizeInputs({previousOverpayment:-1}));
 assert.throws(()=>c.normalizeInputs({previousShortPayment:2.001}));
 const row=c.buildRegister([{snapshot:corrected,netPay:corrected.netPay}]).rows[0];
 assert.equal(row[16],20000);assert.equal(row[17],0);assert.equal(row[18],90000);assert.equal(row[19],0);
});

test('worked days use end-month gross and round each amount before adding to net',()=>{
 const input={calculateFromDays:true,extraDays:2,phDays:1,bonus:1000,previousShortPayment:2000,previousOverpayment:3000};
 const result=c.applyInputs(base(),input);
 assert.equal(result.overtimePay,17307.69);
 assert.equal(result.publicHolidayPay,11538.46);
 assert.equal(result.netPay,78846.15);
 assert.deepEqual(c.applyInputs(base(),result.benefitInputs),result);
 assert.deepEqual(c.buildRegister([{snapshot:result,netPay:result.netPay}]).rows[0].slice(14,16),[17307.69,11538.46]);
});

test('TSP ignores legacy onboarding overrides and counts hire and exit dates inclusively',()=>{
 const periodMonth='2026-11';
 const salary={fullMonthlyGross:150000,tspPercentage:10};
 const leaver={...employee,hireDate:'2026-11-07',exitDate:'2026-11-09',status:'TERMINATED'};
 const line=d.buildLine({employee:leaver,salary,periodMonth});
 c.applyPeriodProration(line,leaver,salary,periodMonth);
 assert.equal(line.currentEntitlement,7500);
 const row=c.buildRegister([{snapshot:line}]).rows[0];
 assert.equal(row[c.HEADERS.indexOf("Payable Days")],3);
 assert.match(row[21],/Mid-Month prorated: 3\/15 eligible days/);
 assert.match(row[21],/Hired 2026-11-07.*Exited 2026-11-09/);
});

test('previous month outstanding adds once, is separate from arrears and overpayment, and is exported',()=>{
 const initial=c.applyInputs(base(),{previousMonthOutstanding:12500});
 assert.equal(initial.previousUnpaid,10000,'Existing ledger arrears remain separate');
 assert.equal(initial.benefitInputs.previousMonthOutstanding,12500);
 assert.equal(initial.netPay,67500);
 assert.deepEqual(c.applyInputs(initial,initial.benefitInputs),initial,'Recalculation never duplicates outstanding');
 const cleared=c.applyInputs(initial,{previousMonthOutstanding:0});
 assert.equal(cleared.netPay,55000,'Clearing outstanding restores baseline');
 assert.equal(c.applyInputs(base(),{previousMonthOutstanding:''}).netPay,55000);
 assert.throws(()=>c.normalizeInputs({previousMonthOutstanding:-1}));
 assert.throws(()=>c.normalizeInputs({previousMonthOutstanding:1.001}));
 const row=c.buildRegister([{snapshot:initial,netPay:initial.netPay}]).rows[0];
 assert.equal(row[c.HEADERS.indexOf('Previous Month Outstanding')],12500);
 assert.equal(row[c.HEADERS.indexOf('Previous Month Short Payment')],10000);
 assert.equal(row[c.HEADERS.indexOf('Net')],67500);
 const capped=c.applyInputs({...base(),previousOverpaid:80000},{previousMonthOutstanding:12500});
 assert.equal(capped.overpaidDeduction,72500,'Outstanding is available for recovery under existing overpayment cap');
 assert.equal(capped.overpaidRemaining,7500);
 assert.equal(capped.netPay,0);
});

test('payable days preserve zero entitlement and leave unavailable legacy counts blank',()=>{
 const column=c.HEADERS.indexOf('Payable Days');
 const rows=c.buildRegister([
  {snapshot:{...base(),allocation:null,currentEntitlement:0}},
  {snapshot:{...base(),allocation:{normalMidMonth:0,eligibleDays:15},currentEntitlement:0}},
  {snapshot:{...base(),allocation:null,currentEntitlement:50000}},
 ]).rows;
 assert.deepEqual(rows.map(row=>row[column]),[0,0,'']);
});

test('manual payable days recalculate net, support zero, and restore automatic days when cleared',()=>{
 const automatic=base();
 const manual=c.applyInputs(automatic,{payableDays:8.5});
 assert.equal(manual.currentEntitlement,28333.33);
 assert.equal(manual.netPay,33333.33);
 assert.equal(c.buildRegister([{snapshot:manual,netPay:manual.netPay}]).rows[0][c.HEADERS.indexOf('Payable Days')],8.5);
 assert.deepEqual(c.applyInputs(manual,manual.benefitInputs),manual);
 assert.equal(c.applyInputs(manual,{payableDays:0}).currentEntitlement,0);
 assert.equal(c.applyInputs(manual,{payableDays:''}).currentEntitlement,50000);
 const cutoff=c.applyLastPayableDate(manual,'2026-11-10','2026-11');
 assert.equal(cutoff.allocation.eligibleDays,10);
 assert.throws(()=>c.applyInputs(cutoff,{payableDays:11}),/cannot exceed the 10 eligible days/);
 assert.throws(()=>c.applyInputs(automatic,{payableDays:16}),/cannot exceed 15/);
 assert.throws(()=>c.applyInputs({...automatic,allocation:null},{payableDays:1}),/cannot exceed the 0 eligible days/);
});

test('January draft must balance before approval, regardless of legacy input',()=>{
 const salary={fullMonthlyGross:200000,tspPercentage:0.07};
 const periodMonth='2027-01';
 const line=d.buildLine({employee,salary,periodMonth});
 c.applyPeriodProration(line,employee,salary,periodMonth);
 assert.equal(line.currentEntitlement,50000);
 assert.equal(line.allocation.endMonthGross,150000);
 const saved={employeeId:employee.id,snapshot:structuredClone(line),netPay:'50000.00'};
 c.assertDraftAllocations([saved],[line]);
 saved.snapshot.allocation.normalMidMonth=140;
 assert.throws(()=>c.assertDraftAllocations([saved],[line]),/Refresh/);
 assert.throws(()=>c.assertDraftAllocations([],[line]),/coverage/);
});
