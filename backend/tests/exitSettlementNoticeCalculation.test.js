const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "postgresql://chris:chris@127.0.0.1:5432/chris_test";

const {
  calculateAccount,
  noticeDaysBetween,
  resolveNoticePosition,
} = require("../src/services/exitSettlementService");

test("notice days given are the elapsed calendar days between notice and last working day", () => {
  assert.equal(noticeDaysBetween("2026-09-07", "2026-09-09"), 2);
  assert.equal(noticeDaysBetween("2026-09-07", "2026-09-07"), 0);
  assert.equal(noticeDaysBetween("2026-09-09", "2026-09-07"), 0);
});

test("notice deficiency is required notice less notice days given", () => {
  const result = resolveNoticePosition({
    noticeDate: "2026-09-07",
    lastWorkingDay: "2026-09-09",
    noticeStatus: "SERVED",
    entitledNoticeDays: 30,
  });
  assert.equal(result.entitledNoticeDays, 30);
  assert.equal(result.noticeDaysGiven, 2);
  assert.equal(result.noticeDeficiencyDays, 28);
  assert.equal(result.noticeExcessDays, 0);
});

test("waived or not-required notice does not create a deduction deficiency", () => {
  for (const status of ["WAIVED", "NOT_REQUIRED"]) {
    const result = resolveNoticePosition({
      noticeDate: null,
      lastWorkingDay: "2026-09-09",
      noticeStatus: status,
      entitledNoticeDays: 30,
    });
    assert.equal(result.noticeDeficiencyDays, 0);
    assert.equal(result.deductionWaived, true);
  }
});

test("Zermatt company notice shortfall is paid once as an employee credit", () => {
  const zero = { amount: 0 };
  const system = {
    salary: { dayRate: 1000 },
    credits: { gratuityEosb: zero, annualLeaveAllowance: zero, outstandingSalary: zero, publicHolidayDays: zero, extraDayOvertime: zero, extraHoursOvertime: zero },
    debits: { loanBalance: zero, salaryAdvance: zero },
    notice: { responsibleParty: "COMPANY", entitledNoticeDays: 14, lastWorkingDay: "2026-09-15" },
  };
  assert.equal(calculateAccount(system, { noticePayDays: 99 }).netSettlement, 14000);
  system.notice.noticeDate = "2026-09-08";
  const partial = calculateAccount(system, {});
  assert.equal(partial.credits.noticePay, 7000);
  assert.equal(partial.debits.noticeDeduction, 0);
  system.notice.noticeDate = "2026-09-01";
  assert.equal(calculateAccount(system, {}).netSettlement, 0);
  system.notice.responsibleParty = "EMPLOYEE";
  assert.equal(calculateAccount(system, {}).debits.noticeDeduction, 0);
  system.notice.noticeDate = "2026-09-08";
  assert.equal(calculateAccount(system, {}).debits.noticeDeduction, 7000);
  system.notice.noticeStatus = "WAIVED";
  assert.equal(calculateAccount(system, {}).netSettlement, 0);
});

test("unused annual leave days use the settlement day rate as a separate credit", () => {
  const zero = { amount: 0 };
  const system = {
    salary: { dayRate: 1234.57 },
    credits: { gratuityEosb: zero, annualLeaveAllowance: { amount: 5000 }, outstandingSalary: zero, publicHolidayDays: zero, extraDayOvertime: zero, extraHoursOvertime: zero },
    debits: { loanBalance: zero, salaryAdvance: zero },
  };
  const settlement = calculateAccount(system, {}, 2.5);
  assert.equal(settlement.credits.unusedAnnualLeavePay, 3086.43);
  assert.equal(settlement.credits.annualLeaveAllowance, 5000);
  assert.equal(settlement.netSettlement, 8086.43);
  assert.equal(calculateAccount(system, {}).netSettlement, 5000);
});

test("part-time employee-side notice is exempt across locations, with no stale notice deduction or manual notice credit", async () => {
  const { employeeNotice, isPartTimeExitNoticeExempt } = require("../src/services/zermattNotice");
  for (const type of ["Part-time","PART_TIME","part time"]) assert.equal(isPartTimeExitNoticeExempt(type,"RESIGNATION"),true);
  assert.equal(isPartTimeExitNoticeExempt("Full-time","RESIGNATION"),false);
  assert.equal(isPartTimeExitNoticeExempt("Part-time","TERMINATION"),false);
  for (const location of ["abj","lag","phc",null]) {
    const auth={organizationId:"synthetic",activeLocationId:location,locationScope:"ALL_LOCATIONS"};
    const db={employee:{findFirst:async ({where})=>{assert.equal(where.organizationId,"synthetic");if(location)assert.equal(where.locationId,location);return {employmentType:"Part-time",hireDate:new Date("2026-01-01")};}},
      employeeEmploymentEpisode:{findFirst:async ()=>({startDate:new Date("2026-01-01")})}};
    const result=await employeeNotice(db,auth,"employee",{exitType:"RESIGNATION",lastWorkingDay:"2026-12-25"});
    assert.equal(result.days,0);assert.equal(result.noticeStatus,"NOT_REQUIRED");assert.equal(result.exempt,true);
    const termination=await employeeNotice(db,auth,"employee",{exitType:"TERMINATION",lastWorkingDay:"2026-12-25"});
    assert.equal(termination.days,7);assert.equal(termination.exempt,undefined);
  }
  const zero={amount:0};
  const system={salary:{dayRate:1923.08},credits:{gratuityEosb:zero,annualLeaveAllowance:zero,outstandingSalary:zero,publicHolidayDays:zero,extraDayOvertime:zero,extraHoursOvertime:zero},debits:{loanBalance:zero,salaryAdvance:zero},
    notice:{employeeNoticeExempt:true,entitledNoticeDays:14,noticeStatus:"IN_PROGRESS",responsibleParty:"EMPLOYEE",lastWorkingDay:"2026-12-25"}};
  const exempt=calculateAccount(system,{noticePayDays:14});
  assert.equal(exempt.noticePosition.entitledNoticeDays,0);assert.equal(exempt.noticePosition.noticeStatus,"NOT_REQUIRED");assert.equal(exempt.noticePosition.noticeDeficiencyDays,0);
  assert.equal(exempt.debits.noticeDeduction,0);assert.equal(exempt.credits.noticePay,0);assert.equal(exempt.netSettlement,0);
  system.notice.employeeNoticeExempt=false;
  assert.equal(calculateAccount(system,{}).debits.noticeDeduction,26923.12);
});
