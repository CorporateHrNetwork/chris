const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"../..");
const read=p=>fs.readFileSync(path.join(root,p),"utf8");
test("Approved payroll rates cannot be overwritten and have a separate future-effective revision path",()=>{
 const service=read("backend/src/services/zermattSalaryRateControlService.js");
 assert.ok(service.includes("SALARY_RATE_APPROVED_PAYROLL_HISTORY_LOCKED"));
 assert.ok(service.includes("async function createEffectiveDatedSalaryRevision"));
 assert.ok(service.includes("SALARY_REVISION_APPROVED_MAIN_PAYROLL_LOCKED"));
 assert.ok(service.includes("SALARY_REVISION_PROTECTED_TSP_PERIOD"));
 assert.ok(service.includes("SALARY_REVISION_OVERLAPPING_RATE"));
 assert.ok(service.includes("SALARY_REVISION_FIRST_OF_MONTH_REQUIRED"));
 assert.ok(service.includes("salary rate must start") === false);
 assert.ok(service.includes('"effectiveTo"=($3::date - INTERVAL \'1 day\')::date'));
 assert.ok(service.includes('INSERT INTO public.payroll_salary_rates'));
 assert.ok(service.includes('"fullMonthlyGross"'));
 assert.ok(service.includes("allocation.endMonthGross"));
 assert.ok(service.includes("allocation.normalMidMonth"));
 assert.ok(service.includes("EFFECTIVE_DATED_SALARY_REVISION_CREATED"));
 assert.ok(service.includes("TSP_FUTURE_SALARY_BASIS_CREATED"));
 assert.ok(service.includes("markDraftRunsRecalculationRequired"));
});
test("Only assigned-branch HR may create a future-effective rate; payroll and TSP submission remain untouched",()=>{
 const routes=read("backend/src/routes/zermattHrPayrollInputRoutes.js");
 assert.ok(routes.includes('"/onboarding/salary-revision"'));
 assert.ok(routes.includes("requireEmployeeFinancialInputEditor"));
 assert.ok(routes.includes("assertSalaryRateAccess({req,rateId})"));
 const route=routes.slice(routes.indexOf('"/onboarding/salary-revision"'),routes.indexOf('router.patch(\n  "/payroll/salary-rates/:id"'));
 assert.ok(!route.includes("approvePayroll"));
 assert.ok(!route.includes("markPaid"));
});
test("Onboarding offers an explicit future-month revision with preview and clear confirmation",()=>{
 const ui=read("src/components/employees/OnboardingSalaryCorrection.jsx");
 assert.ok(ui.includes("Create new effective-dated salary allocation"));
 assert.ok(ui.includes('type="month" aria-label="New effective salary month"'));
 assert.ok(ui.includes('apiRequest("/api/onboarding/salary-revision"'));
 assert.ok(ui.includes("revisionMode ? newEffectiveFrom : selected.effectiveFrom"));
 assert.ok(ui.includes("Historical approved payroll and TSP runs remain unchanged"));
 assert.ok(ui.includes("Create effective-dated salary allocation"));
});

test("Approved November increase preserves paid midmonth and carries shortfall into December",()=>{
 const {splitSalary}=require("../src/services/zermattSalarySplit");
 const inputs={employmentType:"Full-Time",hireDate:"2025-01-01",periodMonth:"2026-11"};
 const old=splitSalary({...inputs,fullMonthlyGross:150000});
 const revised=splitSalary({...inputs,fullMonthlyGross:200000});
 assert.equal(old.midMonthPayable,37500);
 assert.equal(revised.endMonthGross,150000);
 assert.equal(revised.midMonthPayable-old.midMonthPayable,12500);
 assert.equal(revised.midMonthPayable+12500,62500);
 const service=read("backend/src/services/zermattSalaryRateControlService.js");
 assert.ok(service.includes("SALARY_REVISION_EXISTING_SHORTFALL"));
 assert.ok(service.includes("SALARY_REVISION_NEXT_TSP_EXISTS"));
 assert.ok(service.includes("INSERT INTO public.zermatt_midmonth_balances"));
});

test("Protected TSP run only blocks a non-TSP revision when that employee has an actual protected line",async()=>{
 const vm=require("node:vm");
 const {splitSalary}=require("../src/services/zermattSalarySplit");
 const serviceSource=read("backend/src/services/zermattSalaryRateControlService.js");
 async function attempt({employmentType="Part-time",lineId=null,approvedThrough="2026-11-30"}={}){
  const audits=[],writes=[];
  const rate={id:"rate",organizationId:"org",employeeId:"employee",employeeNumber:"SYN001",amount:100000,fullMonthlyGross:null,effectiveFrom:"2026-10-01",effectiveTo:null,status:"ACTIVE",currency:"NGN"};
  const tx={
   employee:{findFirst:async()=>({employeeNumber:"SYN001",employmentType,hireDate:"2026-07-17"})},
   organizationAudit:{create:async({data})=>audits.push(data)},
   $executeRawUnsafe:async(sql)=>{writes.push(sql);},
   $queryRawUnsafe:async(sql,...params)=>{
    if(sql.includes("JOIN \"employees\" e"))return [rate];
    if(sql.includes("latestApprovedPeriodEnd"))return [{approvedCount:1,latestApprovedPeriodEnd:approvedThrough}];
    if(sql.includes("LEFT JOIN public.zermatt_midmonth_lines"))return [{id:"run",periodMonth:"2026-12-01",status:"APPROVED",lineId,snapshot:null,actualPaid:null}];
    if(sql.includes("SELECT id FROM public.payroll_salary_rates"))return [];
    if(sql.includes("UPDATE public.payroll_salary_rates")){writes.push(sql);return [{effectiveTo:"2026-11-30"}];}
    if(sql.includes("INSERT INTO public.payroll_salary_rates")){writes.push(sql);return [{...rate,id:params[0],amount:params[3],fullMonthlyGross:params[4],effectiveFrom:params[6]}];}
    throw Error("Unexpected SQL: "+sql);
   },
  };
  const prisma={$transaction:async fn=>fn(tx)};
  const sandbox={module:{exports:{}},require:id=>id==="../config/prisma"?prisma:id==="./zermattSalarySplit"?{splitSalary}:id==="./payrollDraftFreshnessService"?{markDraftRunsRecalculationRequired:async()=>writes.push("draft invalidated")}:require(id)};
  vm.runInNewContext(serviceSource,sandbox);
  const result=await sandbox.module.exports.createEffectiveDatedSalaryRevision({organizationId:"org",actorUserId:"hr",rateId:"rate",input:{effectiveFrom:"2026-12-01",amount:150000,reason:"Approved salary revision"}});
  return {result,audits,writes};
 }
 const {result,audits,writes}=await attempt();
 assert.equal(result.amount,150000);assert.equal(result.allocation.endMonthGross,150000);
 assert.equal(result.allocation.normalMidMonth,0);assert.equal(result.carryForward,0);
 assert.equal(result.previousEffectiveTo,"2026-11-30");
 assert.ok(writes.includes("draft invalidated"));
 assert.ok(audits.some(row=>row.action==="EFFECTIVE_DATED_SALARY_REVISION_CREATED"));
 await assert.rejects(()=>attempt({lineId:"protected-line"}),{code:"SALARY_REVISION_PROTECTED_TSP_PERIOD"});
 await assert.rejects(()=>attempt({employmentType:"Full-Time"}),{code:"SALARY_REVISION_PROTECTED_TSP_PERIOD"});
 await assert.rejects(()=>attempt({approvedThrough:"2026-12-31"}),{code:"SALARY_REVISION_APPROVED_MAIN_PAYROLL_LOCKED"});
});
