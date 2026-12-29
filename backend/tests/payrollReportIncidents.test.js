const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const XLSX=require('xlsx');
const I=require('../src/services/payrollReportIncidentService');
const run={id:'run',periodId:'period',periodCode:'2026-10',status:'DRAFT'};
function line(id,days=24){return {employeeId:id,employeeNumber:'ZLL'+id,employeeName:'Synthetic '+id,baseSalary:57000,allowances:43000,deductions:3000,advanceRecovery:2000,loanRecovery:1000,grossPay:100000,netPreview:94000,details:{attendance:{standardDays:26,payableDays:days,notes:'Verified absence',source:'ATTENDANCE_PAYROLL_INPUT'},organizationSnapshot:{locationName:id==='1'?'Abuja':'Lagos'},structuredGross:days/26*100000,scheduledMonthlyGross:100000,salaryStructure:{basic:57000},customAllowances:[{code:'OT',name:'Overtime',value:5000,quantity:2,remarks:'Approved extra shift',reference:'HR-01'}],customDeductions:[{code:'DED',name:'Deduction',value:3000,remarks:'Approved incident deduction'}],leaveAllowance:{amount:4000},payrollNoteSalaryOverride:{noteId:'override',monthlyGross:100000}}};}
function workbookHarness(){const router={use(){},get(){},post(){},put(){},patch(){},delete(){}};const multer=()=>({single:()=>()=>{}});multer.memoryStorage=()=>({});const sandbox={module:{exports:{}},Buffer,process,console,require:id=>{
 if(id==='express')return {Router:()=>router};if(id==='multer')return multer;if(id==='xlsx')return XLSX;if(id==='../services/payrollReportIncidentService')return I;if(id==='../services/payrollMonthlyHrReports')return require('../src/services/payrollMonthlyHrReports');if(id==='../services/payrollSupplementaryReportService')return require('../src/services/payrollSupplementaryReportService');if(id==='../services/excelNativeChartService')return {...require('../src/services/excelNativeChartService'),addNativeExcelCharts:b=>b};if(id==='../middleware/authMiddleware')return {requireAuth:()=>{},requirePermission:()=>()=>{}};return {};
 }};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/routes/payrollRoutes.js'),'utf8')+'\nmodule.exports.testWorkbook=payrollExternalWorkbook;',sandbox);return sandbox.module.exports.testWorkbook;}
test('fewer and more worked days include expected, actual, difference, recorded reason and gross effect',()=>{
 const rows=I.buildIncidents({run,lines:[line('1',24),line('2',28)]});const fewer=rows.find(i=>i.category==='FEWER WORKED DAYS'),more=rows.find(i=>i.category==='MORE WORKED DAYS');assert.equal(fewer.difference,-2);assert.equal(more.difference,2);assert.equal(fewer.reason,'Verified absence');assert.equal(fewer.expectedDays,26);assert.equal(more.workedDays,28);assert.ok(fewer.amount<0);assert.ok(more.amount>0);
});
test('all configured allowance/deduction incidents, loan and advance recovery, leave allowance and salary override are disclosed',()=>{
 const rows=I.buildIncidents({run,lines:[line('1')]});for(const category of ['ALLOWANCE','DEDUCTION','LOAN RECOVERY','SALARY ADVANCE RECOVERY','LEAVE ALLOWANCE','MONTHLY SALARY OVERRIDE'])assert.ok(rows.some(i=>i.category===category),category);assert.match(rows.find(i=>i.category==='ALLOWANCE').reason,/Approved extra shift/);assert.match(rows.find(i=>i.category==='ALLOWANCE').source,/HR-01/);assert.equal(rows.find(i=>i.category==='ALLOWANCE').quantity,2);
});
test('pending/rejected/other-run notes never appear as included or paid; original and reviewed descriptions remain intact',()=>{
 const sources={notes:[{id:'pending',employeeId:'1',status:'SUBMITTED',originalNote:'Reported absence'},{id:'rejected',employeeId:'1',status:'REJECTED',originalNote:'Rejected claim'},{id:'done',employeeId:'1',status:'IMPLEMENTED',originalNote:'Original',reviewedNote:'Reviewed',implementation:{runId:'run'}},{id:'old',employeeId:'1',status:'IMPLEMENTED',originalNote:'Other run',implementation:{runId:'different'}},{id:'foreign',employeeId:'outside',status:'IMPLEMENTED',originalNote:'Must not leak'}]};
 const rows=I.buildIncidents({run,lines:[line('1')],sources});assert.match(rows.find(i=>i.source==='pending').treatment,/NOT CONFIRMED/);assert.match(rows.find(i=>i.source==='rejected').treatment,/REJECTED/);assert.equal(rows.find(i=>i.source==='done').instruction,'Reviewed');assert.equal(rows.find(i=>i.source==='done').treatment,'IMPLEMENTED FOR THIS RUN');assert.match(rows.find(i=>i.source==='old').treatment,/NOT CONFIRMED/);assert.ok(!rows.some(i=>i.source==='foreign'));
});
test('later manual attendance is disclosed as requiring recalculation while run snapshot and salary totals remain unchanged',()=>{
 const lines=[line('1')];const original=JSON.stringify(lines);const rows=I.buildIncidents({run,lines,sources:{attendance:[{employeeId:'1',workedDays:20,notes:'Latest approved absence',recordedBy:'hr@example.test'}]}});const current=rows.find(i=>i.category==='WORKED DAYS INPUT CHANGED');assert.equal(current.workedDays,20);assert.match(current.treatment,/RECALCULATION REQUIRED/);assert.equal(current.amount,undefined);assert.equal(JSON.stringify(lines),original);assert.equal(rows.find(i=>i.category==='FEWER WORKED DAYS').workedDays,24);
});
test('all draft, GM review, approved and audit workbook stages include incident sheets and consolidated/branch notes without changing money',()=>{
 const build=workbookHarness();for(const stage of ['DRAFT_REVIEW','GM_REVIEW','APPROVED_PAYOUT']){
 const b=build({organization:{name:'Synthetic Organization'},run,lines:[line('1'),line('2',28)],employeeMeta:new Map(),stage,incidentSources:{notes:[{id:'note',employeeId:'1',category:'ABSENCE',originalNote:'Exact incident evidence',status:'SUBMITTED'}]}});
 const wb=XLSX.read(b,{type:'buffer'});for(const name of ['Payroll Notes & Incidents','Worked Days Exceptions','Incident Report Controls','Payroll Register'])assert.ok(wb.Sheets[name],name);
 const rows=XLSX.utils.sheet_to_json(wb.Sheets['Payroll Register']);assert.equal(rows[0]['Worked Days'],24);assert.equal(rows[0]['Days Difference'],-2);assert.equal(rows[0]['Net Pay'],94000);assert.match(rows[0]['Payroll Notes'],/Exact incident evidence/);
 const branch=wb.SheetNames.find(name=>name.startsWith('Branch - ')&&name.includes('Abuja'));assert.ok(branch);const branchRows=XLSX.utils.sheet_to_json(wb.Sheets[branch]);assert.match(branchRows[0]['Payroll Notes'],/Verified absence/);
 const exceptions=XLSX.utils.sheet_to_json(wb.Sheets['Worked Days Exceptions']);assert.equal(exceptions.length,2);assert.equal(exceptions[1]['Days Difference'],2);
 }
});
test('source retrieval binds tenant, exact period and permitted employee IDs, excluding unrelated periods and employees',async()=>{
 const queries=[];const db={$queryRawUnsafe:async(sql,...values)=>{queries.push({sql,values});return [];}};await I.loadSources(db,'org',run,[line('1')]);assert.equal(queries.length,2);for(const q of queries){assert.equal(q.values[0],'org');assert.equal(q.values[1],'period');assert.deepEqual(q.values[2],['1']);assert.match(q.sql,/ANY\(\$3::text\[\]\)/);assert.match(q.sql,/"organizationId"=\$1/);}assert.match(queries[0].sql,/n\."payrollPeriodId"=\$2/);assert.ok(!queries[0].sql.includes('IS NULL'));await I.loadSources(db,'org',run,[]);assert.equal(queries.length,2);
});
test('missing legacy attendance stays unknown; formula-like notes are text, and summaries point to complete detail if long',()=>{
 const legacy={employeeId:'1',employeeNumber:'ZLL1',details:{}};assert.equal(I.lineIncidents(legacy,run).length,0);
 const incidents=[{employeeId:'1',category:'OTHER',reason:'=1+1',treatment:'RECORDED'}];const wb=XLSX.utils.book_new();I.appendIncidentSheets(wb,incidents);assert.equal(wb.Sheets['Payroll Notes & Incidents'].N2.t,'s');assert.equal(wb.Sheets['Payroll Notes & Incidents'].N2.f,undefined);assert.match(I.summaryFor([{...incidents[0],reason:'a'.repeat(31000)}],'1'),/complete record/);
});
test('operational and payroll-notes dashboard exports share the incident append path; bulk audit uses actual Prisma field',()=>{
 for(const filename of ['reportsOperationalRoutes.js','chrisAutomationRoutes.js']){const s=fs.readFileSync(path.join(__dirname,'../src/routes/',filename),'utf8');assert.match(s,/payrollIncidents\.loadSources/);assert.match(s,/payrollIncidents\.appendIncidentSheets/);}
 const schema=fs.readFileSync(path.join(__dirname,'../prisma/schema.prisma'),'utf8');const audit=schema.match(/model OrganizationAudit \{([\s\S]*?)\n\}/)[1];const code=fs.readFileSync(path.join(__dirname,'../src/services/workedDaysBulkService.js'),'utf8');assert.match(audit,/previousValue\s+Json/);assert.match(code,/previousValue:before/);assert.ok(!code.includes('oldValue:before'));
});

test('standard payroll register retains branch and account next to net pay, without redundant identity columns',()=>{
 const build=workbookHarness(),meta=new Map([['1',{branch:'PHC BRANCH',branchCode:'PHC',accountNumber:'0123456789',bankName:'Zenith Bank',accountName:''}]]);
 const item=line('1');item.details.organizationSnapshot.locationName='PHC BRANCH';item.details.organizationSnapshot.locationCode='PHC';
 const wb=XLSX.read(build({organization:{name:'Synthetic Organization'},run,lines:[item],employeeMeta:meta,stage:'DRAFT_REVIEW'}),{type:'buffer'});
 const sheet=wb.Sheets['Payroll Register'],[headers,values]=XLSX.utils.sheet_to_json(sheet,{header:1});
 for(const h of ['Cost Centre Code','Cost Centre / Operating Unit','Email','Bank','Account Name'])assert.ok(!headers.includes(h),h);
 assert.ok(headers.includes('Branch'));assert.equal(headers.indexOf('Account Number'),headers.indexOf('Net Pay')+1);
 assert.equal(values[headers.indexOf('Account Number')],'0123456789');
 assert.equal(values[headers.indexOf('Branch')],'Port Harcourt');
 assert.equal(XLSX.utils.sheet_to_json(wb.Sheets['Account Exceptions']).length,0);
});
test('monthly reports identify actual employment events and exclude approved leave and foreign branches',()=>{
 const M=require('../src/services/payrollMonthlyHrReports'),wb=XLSX.utils.book_new();
 assert.equal(M.bankName('Zenith bank PLC'),'Zenith Bank');assert.equal(M.branchName('PHC BRANCH','PHC'),'Port Harcourt');
 const p={from:'2026-12-01',to:'2026-12-31',asOf:'2026-12-28'};
 const e=(id,start,end,loc)=>({employeeId:id,employeeNumber:id,employeeName:id,sequenceNumber:1,startDate:start,endDate:end,startLocationId:loc,endLocationId:loc,locationId:loc});
 const a=(id,status,approvedLeave,loc)=>({employeeId:id,employeeNumber:id,employeeName:id,attendanceDate:'2026-12-06',status,approvedLeave,locationId:loc});
 M.appendMonthly(wb,{period:p,scope:['lag'],locations:[{id:'lag',name:'LAGOS',code:'LAG'}],episodes:[e('hire','2026-12-02',null,'lag'),e('exit','2026-01-01','2026-12-08','lag'),e('foreign','2026-12-02',null,'abj')],attendance:[a('hire','ABSENT',false,'lag'),a('exit','PRESENT',false,'lag'),a('leave','ABSENT',true,'lag'),a('foreign','ABSENT',false,'abj')]});
 const rows=name=>XLSX.utils.sheet_to_json(wb.Sheets[name]);
 assert.equal(rows('New Hires in the Month').length,1);assert.equal(rows('Exits in the Month').length,1);assert.equal(rows('Absence Records').length,1);
 const k=rows('Monthly Workforce KPIs');assert.equal(k.length,1);assert.equal(k[0].Scope,'Lagos');assert.equal(k[0]['Labour Turnover (%)'],100);assert.equal(k[0]['Recorded Absence Rate (%)'],50);
});

test('external pension/PAYE is identifiable in incident and statutory workbook without calling it exempt or remitted',()=>{
 const l=line('1');
 l.details.statutory={employeePension:0,employerPension:0,payeTax:0,employmentTypeExemption:{exempt:true,payeExempt:true},externalStatutoryAdministration:{effectiveFrom:'2026-12-01',employeePension:true,employerPension:true,paye:true,employeePensionReference:11232,employerPensionReference:14040,remittanceVerified:false}};
 const incidents=I.buildIncidents({run,lines:[l]});
 assert.ok(incidents.some(x=>x.category==='EXTERNAL STATUTORY ADMINISTRATION'));
 assert.ok(!incidents.some(x=>x.category==='STATUTORY EXEMPTION'));
 const wb=XLSX.utils.book_new();
 require('../src/services/payrollSupplementaryReportService').appendSheets(wb,{run,rows:[{line:l,branch:'Lagos',meta:{}}]});
 assert.ok(wb.SheetNames.includes('External Statutory'));
 assert.match(wb.Sheets['External Statutory'].H2.v,/not verified/);
 assert.equal(wb.Sheets['External Statutory'].G2.v,14040);
 assert.match(wb.Sheets['PAYE - Missing Details'].K2.v,/EXTERNALLY ADMINISTERED/);
});
