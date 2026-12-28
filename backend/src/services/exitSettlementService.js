const { resolvePayableDays, countScheduledExitDays, dateOnly } = require("./newHirePayrollProrationService");
const { lockExitPayroll } = require("./exitPayrollCoverageService");
const prisma = require("../config/prisma");
const { listSettlementDeductionComponents, resolveSettlementDeductionComponents } = require("./exitSettlementDeductionComponents");
const { getEosbStatement } = require("./eosbService");
const { calculateLeaveAllowance, ZERMATT_SLUG, ELIGIBLE_EMPLOYMENT_TYPE } = require("./zermattLeaveAllowanceService");
const { getActivePolicy } = require("./nigeriaPayrollComplianceService");
const { isPartTimeExitNoticeExempt } = require("./zermattNotice");

const SYSTEM_VARIABLE_CODES = {
  publicHolidayDays: { code: "ALW-PH", name: "Public Holiday Days", calculationType: "GROSS_DIV_26_X2" },
  extraDayOvertime: { code: "ALW-EDOT", name: "Extra Day Work Overtime", calculationType: "GROSS_DIV_26_X1_5" },
  extraHoursOvertime: { code: "ALW-EHOT", name: "Extra Hours Work Overtime", calculationType: "GROSS_DIV_208_X1_25" },
};

function settlementError(code, message, statusCode = 409, details) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

function money(value) {
  const result = Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
  if (!Number.isFinite(result) || result < 0) {
    throw settlementError(
      "INVALID_SETTLEMENT_AMOUNT",
      "Settlement amounts must be valid non-negative numbers.",
      400
    );
  }
  return Object.is(result, -0) ? 0 : result;
}

function quantity(value, label) {
  const result = Number(value || 0);
  if (!Number.isFinite(result) || result < 0) {
    throw settlementError("INVALID_SETTLEMENT_QUANTITY", `${label} must be a valid non-negative number.`, 400);
  }
  return Math.round(result * 10000) / 10000;
}

function text(value) {
  return String(value ?? "").trim();
}

function dateText(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function round4(value) {
  return Math.round(Number(value || 0) * 10000) / 10000;
}

async function assertActor(tx, organizationId, actorUserId) {
  const actor = await tx.user.findFirst({
    where: { id: actorUserId, organizationId, isActive: true },
    select: { id: true },
  });
  if (!actor) {
    throw settlementError("INVALID_SETTLEMENT_ACTOR", "An active organization user is required.", 403);
  }
}

function variableValue(calculationType, monthlyGross, units) {
  const gross = Number(monthlyGross || 0);
  const qty = Number(units || 0);
  switch (calculationType) {
    case "GROSS_DIV_26_X2":
      return money((gross / 26) * qty * 2);
    case "GROSS_DIV_26_X1_5":
      return money((gross / 26) * qty * 1.5);
    case "GROSS_DIV_208_X1_25":
      return money((gross / 208) * qty * 1.25);
    default:
      return 0;
  }
}

function noticeDaysBetween(noticeDate, lastWorkingDay) {
  if (!noticeDate || !lastWorkingDay) return 0;
  const start = new Date(noticeDate);
  const end = new Date(lastWorkingDay);
  if ([start, end].some((value) => Number.isNaN(value.getTime()))) return 0;
  if (end <= start) return 0;

  const UTC_DAY = 86400000;
  const startUtc = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const endUtc = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  return Math.max(0, Math.floor((endUtc - startUtc) / UTC_DAY));
}

function resolveNoticePosition({ noticeDate, lastWorkingDay, noticeStatus, entitledNoticeDays, employeeNoticeExempt = false }) {
  const requiredDays = employeeNoticeExempt ? 0 : quantity(entitledNoticeDays, "Entitled Notice Period");
  const normalizedStatus = employeeNoticeExempt ? "NOT_REQUIRED" : String(noticeStatus || "").trim().toUpperCase();
  const daysGiven = noticeDaysBetween(noticeDate, lastWorkingDay);
  const waived = ["WAIVED", "NOT_REQUIRED"].includes(normalizedStatus);
  const deficiencyDays = waived ? 0 : Math.max(0, round4(requiredDays - daysGiven));

  return {
    entitledNoticeDays: requiredDays,
    noticeDaysGiven: daysGiven,
    noticeDeficiencyDays: deficiencyDays,
    noticeExcessDays: employeeNoticeExempt ? 0 : Math.max(0, round4(daysGiven - requiredDays)),
    noticeStatus: normalizedStatus || null,
    noticeDate: dateText(noticeDate),
    lastWorkingDay: dateText(lastWorkingDay),
    deductionWaived: waived,
  };
}

function countPayrollDaysThroughDate(lastWorkingDay) {
  const lastDay = dateOnly(lastWorkingDay);
  if (!lastDay) return 0;
  return countScheduledExitDays(`${lastDay.slice(0, 7)}-01`, lastDay, 26);
}

function serviceAnniversary(hire, year) {
  const month = hire.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(hire.getUTCDate(), lastDay)));
}

function exitBenefitEligibility(hireDate, lastWorkingDay) {
  const hireDay = dateText(hireDate);
  const exitDay = dateText(lastWorkingDay);
  const hire = hireDay ? new Date(hireDay) : null;
  const firstAnniversary = hire ? dateText(serviceAnniversary(hire, hire.getUTCFullYear() + 1)) : null;
  return { firstAnniversary, eligible: Boolean(firstAnniversary && exitDay && exitDay >= firstAnniversary) };
}

function serviceYearProration(hireDate, exitDate) {
  const hire = new Date(hireDate);
  const exit = new Date(exitDate);
  if ([hire, exit].some((value) => Number.isNaN(value.getTime())) || exit < hire) {
    return { factor: 0, serviceYearStart: null, serviceYearEnd: null, accruedMonths: 0, serviceYearMonths: 12 };
  }

  const anniversaryFor = (year) => serviceAnniversary(hire, year);

  let serviceYearStart = anniversaryFor(exit.getUTCFullYear());
  if (serviceYearStart > exit) serviceYearStart = anniversaryFor(exit.getUTCFullYear() - 1);
  if (serviceYearStart < hire) serviceYearStart = hire;
  const serviceYearEnd = anniversaryFor(serviceYearStart.getUTCFullYear() + 1);

  // Zermatt accrues one twelfth for each completed service month.
  // Use the hire-day anniversary (capped at month-end) for short months.
  const completedMonths = Array.from({ length: 12 }, (_, index) => {
    const monthIndex = serviceYearStart.getUTCMonth() + index + 1;
    const year = serviceYearStart.getUTCFullYear() + Math.floor(monthIndex / 12);
    const month = monthIndex % 12;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(hire.getUTCDate(), lastDay)));
  }).filter((anniversary) => anniversary <= exit && anniversary <= serviceYearEnd).length;
  return {
    factor: completedMonths / 12,
    serviceYearStart: dateText(serviceYearStart),
    serviceYearEnd: dateText(serviceYearEnd),
    accruedMonths: completedMonths,
    serviceYearMonths: 12,
  };
}

async function effectiveSalaryRate(client, organizationId, employeeId, asOf) {
  const rows = await client.$queryRawUnsafe(
    `SELECT "id","amount","currency","frequency","effectiveFrom","effectiveTo","status"
       FROM "payroll_salary_rates"
      WHERE "organizationId"=$1 AND "employeeId"=$2
        AND "status"='ACTIVE'
        AND "effectiveFrom" <= $3::date
        AND ("effectiveTo" IS NULL OR "effectiveTo" >= $3::date)
      ORDER BY "effectiveFrom" DESC,"createdAt" DESC
      LIMIT 1`,
    organizationId,
    employeeId,
    dateText(asOf)
  );
  return rows[0] || null;
}

async function exitPayrollPeriod(client, organizationId, lastWorkingDay) {
  const rows = await client.$queryRawUnsafe(
    `SELECT "id","code","name","periodStart","periodEnd","payDate","status"
       FROM "payroll_periods"
      WHERE "organizationId"=$1
        AND $2::date BETWEEN "periodStart" AND "periodEnd"
      ORDER BY ("code" = to_char("periodStart", 'YYYY-MM')) DESC, "periodStart" DESC
      LIMIT 1`,
    organizationId,
    dateText(lastWorkingDay)
  );
  return rows[0] || null;
}

async function scheduledPayrollLine(client, organizationId, employeeId, lastWorkingDay, includeDrafts) {
  const rows = await client.$queryRawUnsafe(
    `SELECT pl."id",pl."baseSalary",pl."grossPay",pl."netPreview",pl."details",pr."id" AS "runId",pr."status"
       FROM "payroll_run_lines" pl
       JOIN "payroll_runs" pr ON pr."id"=pl."runId" AND pr."organizationId"=pl."organizationId"
      JOIN "payroll_periods" pp ON pp."id"=pr."periodId" AND pp."organizationId"=pr."organizationId"
      WHERE pl."organizationId"=$1 AND pl."employeeId"=$2
        AND $3::date BETWEEN pp."periodStart" AND pp."periodEnd"
        AND pr."archivedAt" IS NULL
        AND (pr."status" = 'APPROVED' OR ($4::boolean AND pr."status" IN ('DRAFT','PENDING_APPROVAL')))
      ORDER BY pr."approvedAt" DESC NULLS LAST,pr."updatedAt" DESC
      LIMIT 1`,
    organizationId,
    employeeId,
    dateText(lastWorkingDay),
    includeDrafts
  );
  return rows[0] || null;
}

async function exitPeriodVariableInputs(client, organizationId, employeeId, periodId) {
  if (!periodId) return [];
  return client.$queryRawUnsafe(
    `SELECT pvc."code",pvc."name",pvc."calculationType",pvi."quantity",pvi."manualAmount",pvi."reference",pvi."remarks"
       FROM "payroll_variable_inputs" pvi
       JOIN "payroll_variable_components" pvc
         ON pvc."id"=pvi."componentId" AND pvc."organizationId"=pvi."organizationId"
      WHERE pvi."organizationId"=$1
        AND pvi."employeeId"=$2
        AND pvi."payrollPeriodId"=$3
        AND pvi."status"='ACTIVE'
        AND pvc."code" IN ('ALW-PH','ALW-EDOT','ALW-EHOT')`,
    organizationId,
    employeeId,
    periodId
  );
}

async function authoritativeBalances(client, organizationId, employeeId) {
  const [loanRows, advanceRows] = await Promise.all([
    client.$queryRawUnsafe(
      `SELECT COALESCE(SUM("outstandingAmount"),0) AS "amount"
         FROM "payroll_loans"
        WHERE "organizationId"=$1 AND "employeeId"=$2
          AND "status" IN ('ACTIVE','APPROVED','DISBURSED')`,
      organizationId,
      employeeId
    ),
    client.$queryRawUnsafe(
      `SELECT COALESCE(SUM("outstandingAmount"),0) AS "amount"
         FROM "payroll_salary_advances"
        WHERE "organizationId"=$1 AND "employeeId"=$2 AND "status"='ACTIVE'`,
      organizationId,
      employeeId
    ),
  ]);
  return {
    loanBalance: money(loanRows[0]?.amount),
    salaryAdvanceBalance: money(advanceRows[0]?.amount),
  };
}

async function deriveSystemItems({ client, organizationId, exit, input }) {
  const lastWorkingDay = exit.lastWorkingDay;
  const rate = await effectiveSalaryRate(client, organizationId, exit.employeeId, lastWorkingDay);
  if (!rate) {
    throw settlementError(
      "EXIT_SETTLEMENT_SALARY_RATE_REQUIRED",
      `No effective salary rate exists for ${exit.employee.employeeNumber} on the exit date.`,
      409
    );
  }

  const monthlyGross = money(rate.amount);
  const dayRate = money(monthlyGross / 26);
  const hourRate = money(monthlyGross / 208);
  const [period, eosb, balances, policy, organization] = await Promise.all([
    exitPayrollPeriod(client, organizationId, lastWorkingDay),
    getEosbStatement({
      organizationId,
      employeeNumber: exit.employee.employeeNumber,
      asOf: lastWorkingDay,
      prismaClient: client,
    }),
    authoritativeBalances(client, organizationId, exit.employeeId),
    getActivePolicy({
      organizationId,
      asOf: dateText(lastWorkingDay),
      prismaClient: client,
    }),
    client.organization.findUnique({ where: { id: organizationId }, select: { slug: true } }),
  ]);

  const employeeNoticeExempt = Boolean(organization?.slug) && organization.slug === ZERMATT_SLUG && isPartTimeExitNoticeExempt(exit.employee.employmentType, exit.exitType);
  const [payrollLine, variableInputs] = await Promise.all([
    scheduledPayrollLine(client, organizationId, exit.employeeId, lastWorkingDay, organization?.slug === ZERMATT_SLUG),
    exitPeriodVariableInputs(client, organizationId, exit.employeeId, period?.id),
  ]);

  let verification;
  if (!payrollLine && organization?.slug === ZERMATT_SLUG && period?.status === "OPEN") {
    const attendanceInput = await client.attendancePayrollInput.findFirst({
      where: { organizationId, employeeId: exit.employeeId, periodStart: period.periodStart, periodEnd: period.periodEnd },
      select: { workedDays: true },
    });
    verification = resolvePayableDays({
      hireDate: exit.employee.hireDate, exitDate: lastWorkingDay, periodStart: period.periodStart,
      periodEnd: period.periodEnd, standardDays: 26, attendanceInput,
    });
  }
  const salaryDaysEntitled = payrollLine ? 0 : verification ? (verification.payableDays ?? 0) : countPayrollDaysThroughDate(lastWorkingDay);
  const outstandingSalary = payrollLine ? 0 : money(dayRate * salaryDaysEntitled);

  const benefitEligibility = organization?.slug === ZERMATT_SLUG
    ? exitBenefitEligibility(exit.employee.hireDate, lastWorkingDay)
    : null;
  const qualifiesForServiceBenefits = benefitEligibility?.eligible !== false;
  let fullLeaveAllowance = 0;
  let leaveAllowanceCalculation = null;
  let leaveAllowanceProration = { factor: 0, accruedMonths: 0, serviceYearMonths: 12, serviceYearStart: null, serviceYearEnd: null };
  const leaveAllowanceEligible = qualifiesForServiceBenefits && (organization?.slug !== ZERMATT_SLUG || exit.employee.employmentType === ELIGIBLE_EMPLOYMENT_TYPE);
  if (policy && leaveAllowanceEligible) {
    leaveAllowanceCalculation = calculateLeaveAllowance({
      monthlyGross,
      salaryStructure: policy.salaryStructure,
    });
    fullLeaveAllowance = money(leaveAllowanceCalculation.leaveAllowance);
    leaveAllowanceProration = serviceYearProration(exit.employee.hireDate, lastWorkingDay);
  }
  const annualLeaveAllowance = money(fullLeaveAllowance * leaveAllowanceProration.factor);

  const unitsByCode = new Map();
  for (const row of variableInputs) {
    const current = unitsByCode.get(row.code) || { quantity: 0, references: [] };
    current.quantity += Number(row.quantity || 0);
    if (row.reference) current.references.push(row.reference);
    unitsByCode.set(row.code, current);
  }

  const publicHoliday = unitsByCode.get(SYSTEM_VARIABLE_CODES.publicHolidayDays.code) || { quantity: 0, references: [] };
  const extraDay = unitsByCode.get(SYSTEM_VARIABLE_CODES.extraDayOvertime.code) || { quantity: 0, references: [] };
  const extraHours = unitsByCode.get(SYSTEM_VARIABLE_CODES.extraHoursOvertime.code) || { quantity: 0, references: [] };

  const gratuity = money(eosb?.eosb?.accruedValue || 0);
  const publicHolidayAmount = payrollLine ? 0 : variableValue("GROSS_DIV_26_X2", monthlyGross, publicHoliday.quantity);
  const extraDayAmount = payrollLine ? 0 : variableValue("GROSS_DIV_26_X1_5", monthlyGross, extraDay.quantity);
  const extraHoursAmount = payrollLine ? 0 : variableValue("GROSS_DIV_208_X1_25", monthlyGross, extraHours.quantity);

  return {
    benefitEligibility,
    salary: {
      salaryRateId: rate.id,
      monthlyGross,
      currency: rate.currency || "NGN",
      dayRate,
      hourRate,
      dayBasis: 26,
      hourBasis: 208,
      effectiveFrom: dateText(rate.effectiveFrom),
      effectiveTo: dateText(rate.effectiveTo),
    },
    payrollPeriod: period
      ? {
          id: period.id,
          code: period.code,
          name: period.name,
          periodStart: dateText(period.periodStart),
          periodEnd: dateText(period.periodEnd),
          approvedPayrollAlreadyExists: payrollLine?.status === "APPROVED",
          exitSalaryScheduledInPayroll: Boolean(payrollLine),
          approvedPayrollRunId: payrollLine?.runId || null,
        }
      : null,
    credits: {
      gratuityEosb: {
        amount: qualifiesForServiceBenefits ? gratuity : 0,
        source: "EOSB_ACCOUNT",
        formula: eosb?.eosb?.formula || "Gross Monthly Salary × (Actual Days in Service ÷ 30) × 7.5%",
      },
      annualLeaveAllowance: {
        amount: annualLeaveAllowance,
        eligible: leaveAllowanceEligible,
        fullAnnualAmount: fullLeaveAllowance,
        prorationFactor: leaveAllowanceProration.factor,
        accruedMonths: leaveAllowanceProration.accruedMonths,
        serviceYearMonths: leaveAllowanceProration.serviceYearMonths,
        serviceYearStart: leaveAllowanceProration.serviceYearStart,
        serviceYearEnd: leaveAllowanceProration.serviceYearEnd,
        source: "ZERMATT_CURRENT_SALARY_LEAVE_ALLOWANCE_AUTHORITY",
        formula: "Monthly Basic Salary × 12 × 10% × completed service months ÷ 12",
        authoritativeMonthlyGross: monthlyGross,
        authoritativeMonthlyBasic: leaveAllowanceCalculation ? money(leaveAllowanceCalculation.monthlyBasicSalary) : null,
      },
      outstandingSalary: {
        amount: outstandingSalary,
        daysEntitled: salaryDaysEntitled,
        invalidWorkedDays: Boolean(verification?.invalidDays),
        source: payrollLine ? "EXIT_SALARY_SCHEDULED_IN_PAYROLL" : verification?.source || "EXIT_MONTH_PAYROLL_PRORATION",
        formula: payrollLine ? "0 — salary is included in the exit-month payroll run"
          : verification?.source === "EXIT_VERIFIED_WORKED_DAYS" ? "Gross Monthly Salary ÷ 26 × verified payable days"
            : "Gross Monthly Salary ÷ 26 × entitled payroll days to exit date",
      },
      publicHolidayDays: {
        amount: publicHolidayAmount,
        quantity: quantity(publicHoliday.quantity, "Public Holiday Days"),
        source: "RECORDED_PAYROLL_VARIABLE_INPUT",
        formula: "Gross ÷ 26 × Public Holiday Days × 2",
        references: publicHoliday.references,
      },
      extraDayOvertime: {
        amount: extraDayAmount,
        quantity: quantity(extraDay.quantity, "Extra Day Overtime"),
        source: "RECORDED_PAYROLL_VARIABLE_INPUT",
        formula: "Gross ÷ 26 × Extra Days × 1.5",
        references: extraDay.references,
      },
      extraHoursOvertime: {
        amount: extraHoursAmount,
        quantity: quantity(extraHours.quantity, "Extra Hours Overtime"),
        source: "RECORDED_PAYROLL_VARIABLE_INPUT",
        formula: "Gross ÷ 208 × Extra Hours × 1.25",
        references: extraHours.references,
      },
    },
    debits: {
      loanBalance: {
        amount: balances.loanBalance,
        source: "LOAN_ACCOUNT",
      },
      salaryAdvance: {
        amount: balances.salaryAdvanceBalance,
        source: "SALARY_ADVANCE_ACCOUNT",
      },
    },
    notice: {
      responsibleParty: exit.organization?.slug === ZERMATT_SLUG && exit.exitType === "TERMINATION" ? "COMPANY" : "EMPLOYEE",
      noticeDate: dateText(exit.noticeDate),
      lastWorkingDay: dateText(exit.lastWorkingDay),
      noticeStatus: employeeNoticeExempt ? "NOT_REQUIRED" : exit.noticeStatus || null,
      entitledNoticeDays: employeeNoticeExempt ? 0 : exit.entitledNoticeDays ?? null,
      employeeNoticeExempt,
      recordedEntitledNoticeDays: exit.entitledNoticeDays ?? null,
      recordedNoticeStatus: exit.noticeStatus || null,
    },
  };
}

function calculate(input = {}) {
  const values = {
    finalSalary: money(input.finalSalary),
    allowancePayable: money(input.allowancePayable),
    leavePayable: money(input.leavePayable),
    noticePay: money(input.noticePay),
    gratuitySeverance: money(input.gratuitySeverance),
    taxAdjustment: money(input.taxAdjustment),
    pensionAdjustment: money(input.pensionAdjustment),
    loanRecovery: money(input.loanRecovery),
    salaryAdvanceRecovery: money(input.salaryAdvanceRecovery),
    otherRecovery: money(input.otherRecovery),
  };

  const grossPayable = money(
    values.finalSalary +
    values.allowancePayable +
    values.leavePayable +
    values.noticePay +
    values.gratuitySeverance
  );
  const totalRecovery = money(
    values.taxAdjustment +
    values.pensionAdjustment +
    values.loanRecovery +
    values.salaryAdvanceRecovery +
    values.otherRecovery
  );

  return {
    ...values,
    grossPayable,
    totalRecovery,
    netSettlement: Math.round((grossPayable - totalRecovery) * 100) / 100,
  };
}

function calculateAccount(system, input, unusedAnnualLeaveDays = 0, componentDeductions = []) {
  const noticePosition = resolveNoticePosition({
    noticeDate: system.notice?.noticeDate,
    lastWorkingDay: system.notice?.lastWorkingDay,
    noticeStatus: system.notice?.noticeStatus,
    employeeNoticeExempt: system.notice?.employeeNoticeExempt === true,
    entitledNoticeDays:
      system.notice?.entitledNoticeDays != null
        ? system.notice.entitledNoticeDays
        : input.entitledNoticeDays,
  });

  const companyNotice = system.notice?.responsibleParty === "COMPANY";
  const noticePayDays = system.notice?.employeeNoticeExempt ? 0 : companyNotice ? noticePosition.noticeDeficiencyDays : quantity(input.noticePayDays, "In Lieu of Notice Pay days");
  const credits = {
    gratuityEosb: money(system.credits.gratuityEosb.amount),
    annualLeaveAllowance: money(system.credits.annualLeaveAllowance.amount),
    unusedAnnualLeavePay: money(system.salary.dayRate * unusedAnnualLeaveDays),
    outstandingSalary: money(system.credits.outstandingSalary.amount),
    publicHolidayDays: money(system.credits.publicHolidayDays.amount),
    extraDayOvertime: money(system.credits.extraDayOvertime.amount),
    extraHoursOvertime: money(system.credits.extraHoursOvertime.amount),
    bonusGift: money(input.bonusGift),
    noticePay: money(system.salary.dayRate * noticePayDays),
    previousSalaryShortPaid: money(input.previousSalaryShortPaid),
  };

  const debits = {
    loanBalance: money(system.debits.loanBalance.amount),
    salaryAdvance: money(system.debits.salaryAdvance.amount),
    noticeDeduction: companyNotice ? 0 : money(system.salary.dayRate * noticePosition.noticeDeficiencyDays),
    unreturnedUniform: money(input.unreturnedUniform),
    previousSalaryOverpaid: money(input.previousSalaryOverpaid),
    ...(componentDeductions.length ? { componentDeductions: money(componentDeductions.reduce((sum, item) => sum + item.amount, 0)) } : {}),
  };

  const totalCredits = money(Object.values(credits).reduce((sum, value) => sum + value, 0));
  const totalDebits = money(Object.values(debits).reduce((sum, value) => sum + value, 0));
  const netSettlement = Math.round((totalCredits - totalDebits) * 100) / 100;

  return {
    credits,
    debits,
    totalCredits,
    totalDebits,
    netSettlement,
    noticePayDays,
    noticePosition,
  };
}

function formatSettlementNumber(value) {
  return Number(value || 0).toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function buildCalculationNote(preview) {
  const currency = preview?.salary?.currency || "NGN";
  const lines = [];
  const push = (label, amount, basis) => {
    const numeric = Number(amount || 0);
    if (numeric === 0) return;
    lines.push(
      `${label}: ${currency} ${formatSettlementNumber(numeric)} — ${basis}`
    );
  };

  push(
    "Gratuity / EoSB",
    preview.credits.gratuityEosb,
    preview.systemItems.credits.gratuityEosb.formula
  );
  push(
    "Annual Leave Allowance",
    preview.credits.annualLeaveAllowance,
    `${preview.systemItems.credits.annualLeaveAllowance.formula}; ${preview.systemItems.credits.annualLeaveAllowance.accruedMonths}/${preview.systemItems.credits.annualLeaveAllowance.serviceYearMonths} completed months`
  );
  push(
    "Unused Annual Leave Pay",
    preview.credits.unusedAnnualLeavePay,
    `${preview.hrInputs.unusedAnnualLeaveDays} day(s) × ${currency} ${formatSettlementNumber(preview.salary.dayRate)} daily pay rate`
  );
  push(
    "Outstanding Salary",
    preview.credits.outstandingSalary,
    preview.systemItems.credits.outstandingSalary.formula
  );
  push(
    "Public Holiday Days",
    preview.credits.publicHolidayDays,
    `${preview.systemItems.credits.publicHolidayDays.formula}; quantity ${preview.systemItems.credits.publicHolidayDays.quantity}`
  );
  push(
    "Extra Day Work Overtime",
    preview.credits.extraDayOvertime,
    `${preview.systemItems.credits.extraDayOvertime.formula}; quantity ${preview.systemItems.credits.extraDayOvertime.quantity}`
  );
  push(
    "Extra Hours Work Overtime",
    preview.credits.extraHoursOvertime,
    `${preview.systemItems.credits.extraHoursOvertime.formula}; quantity ${preview.systemItems.credits.extraHoursOvertime.quantity}`
  );
  push(
    "Bonus / Gift",
    preview.credits.bonusGift,
    "HR-entered approved settlement credit"
  );
  push(
    "In Lieu of Notice Pay",
    preview.credits.noticePay,
    `Gross ÷ 26 × ${preview.hrInputs.noticePayDays} payable notice day(s)`
  );
  push(
    "Previous Salary Short Paid",
    preview.credits.previousSalaryShortPaid,
    "HR-entered prior salary short-payment adjustment"
  );

  push(
    "Loan Balance",
    preview.debits.loanBalance,
    "authoritative outstanding Loan Account balance"
  );
  push(
    "Salary Advance",
    preview.debits.salaryAdvance,
    "authoritative outstanding Salary Advance Account balance"
  );
  push(
    "In Lieu of Notice Deduction",
    preview.debits.noticeDeduction,
    preview.hrInputs.employeeNoticeExempt ? "Part-time employment — employee notice not required" : `Gross ÷ 26 × ${preview.hrInputs.noticeDeficiencyDays} deficient notice day(s); entitled ${preview.hrInputs.entitledNoticeDays} day(s), notice given ${preview.hrInputs.noticeDaysGiven} day(s)`
  );
  push(
    "Unreturned Uniform",
    preview.debits.unreturnedUniform,
    "HR-entered recovery"
  );
  push(
    "Previous Salary Overpaid",
    preview.debits.previousSalaryOverpaid,
    "HR-entered prior salary overpayment recovery"
  );

  for (const item of preview.hrInputs.componentDeductions || []) {
    push(item.name, item.amount, `HR verified outstanding recovery · ${item.reference}`);
  }

  const summary = `Total Credits: ${currency} ${formatSettlementNumber(preview.totals.totalCredits)}; Total Debits: ${currency} ${formatSettlementNumber(preview.totals.totalDebits)}; Net Exit Settlement: ${currency} ${formatSettlementNumber(preview.totals.netSettlement)}.`;

  return [
    "CHRiS Exit Settlement Calculation Basis",
    ...lines.map((line, index) => `${index + 1}. ${line}`),
    summary,
  ].join("\n");
}

async function getSettlementPreview({
  organizationId,
  exitProcessId,
  input = {},
  prismaClient = prisma,
}) {
  const exit = await prismaClient.employeeExitProcess.findFirst({
    where: { id: exitProcessId, organizationId },
    include: {
      organization: { select: { slug: true } },
      employee: {
        include: {
          department: { select: { code: true, name: true } },
          designation: { select: { code: true, name: true } },
          costCentre: { select: { code: true, name: true } },
          location: { select: { code: true, name: true } },
        },
      },
    },
  });
  if (!exit) throw settlementError("EXIT_PROCESS_NOT_FOUND", "Exit process not found.", 404);

  const system = await deriveSystemItems({
    client: prismaClient,
    organizationId,
    exit,
    input,
  });
  const unusedAnnualLeaveDays = exit.organization?.slug === ZERMATT_SLUG
    ? quantity(input.unusedAnnualLeaveDays, "Unused annual leave days")
    : 0;
  const deductionComponents = await listSettlementDeductionComponents(prismaClient, organizationId);
  const componentDeductions = resolveSettlementDeductionComponents(input.componentDeductions, deductionComponents, settlementError);
  const account = calculateAccount(system, input, unusedAnnualLeaveDays, componentDeductions);

  const preview = {
    employee: {
      id: exit.employee.id,
      employeeNumber: exit.employee.employeeNumber,
      employeeName: [exit.employee.firstName, exit.employee.middleName, exit.employee.lastName]
        .filter(Boolean)
        .join(" "),
      employmentType: exit.employee.employmentType || null,
      hireDate: dateText(exit.employee.hireDate),
      department: exit.employee.department?.name || null,
      departmentCode: exit.employee.department?.code || null,
      designation: exit.employee.designation?.name || null,
      designationCode: exit.employee.designation?.code || null,
      costCentre: exit.employee.costCentre?.name || null,
      costCentreCode: exit.employee.costCentre?.code || null,
      branch: exit.employee.location?.name || null,
      branchCode: exit.employee.location?.code || null,
    },
    exit: {
      id: exit.id,
      exitType: exit.exitType,
      reason: exit.reason,
      noticeDate: dateText(exit.noticeDate),
      noticeStatus: system.notice.noticeStatus,
      lastWorkingDay: dateText(exit.lastWorkingDay),
      status: exit.status,
      financialStatus: exit.financialStatus,
    },
    salary: system.salary,
    payrollPeriod: system.payrollPeriod,
    systemItems: system,
    deductionComponents,
    hrInputs: {
      componentDeductions,
      unusedAnnualLeaveDays,
      bonusGift: money(input.bonusGift),
      noticePayDays: account.noticePayDays,
      noticeResponsibleParty: system.notice.responsibleParty,
      employeeNoticeExempt: system.notice.employeeNoticeExempt,
      previousSalaryShortPaid: money(input.previousSalaryShortPaid),
      entitledNoticeDays: account.noticePosition.entitledNoticeDays,
      noticeDaysGiven: account.noticePosition.noticeDaysGiven,
      noticeDeficiencyDays: account.noticePosition.noticeDeficiencyDays,
      noticeExcessDays: account.noticePosition.noticeExcessDays,
      noticeDeductionWaived: account.noticePosition.deductionWaived,
      unreturnedUniform: money(input.unreturnedUniform),
      previousSalaryOverpaid: money(input.previousSalaryOverpaid),
    },
    credits: account.credits,
    debits: account.debits,
    totals: {
      totalCredits: account.totalCredits,
      totalDebits: account.totalDebits,
      netSettlement: account.netSettlement,
    },
  };

  preview.calculationNote = buildCalculationNote(preview);
  return preview;
}

function assertSettlementSalaryDays(preview) {
  if (preview.systemItems.credits.outstandingSalary.invalidWorkedDays) {
    throw settlementError("EXIT_WORKED_DAYS_REQUIRED", "Correct the worked-days override in Manual Worked Days for the exit month, then recalculate the settlement.");
  }
}

async function calculateSettlement({
  organizationId,
  actorUserId,
  exitProcessId,
  input,
  prismaClient = prisma,
}) {
  return prismaClient.$transaction(async (tx) => {
    await assertActor(tx, organizationId, actorUserId);

    const existing = await tx.exitSettlement.findFirst({ where: { exitProcessId, organizationId } });
    if (existing && !["DRAFT", "CALCULATED", "DISPUTED", "PENDING_APPROVAL"].includes(existing.status)) {
      throw settlementError(
        "SETTLEMENT_IMMUTABLE",
        "Approved or paid settlement values cannot be recalculated."
      );
    }

    const preview = await getSettlementPreview({
      organizationId,
      exitProcessId,
      input,
      prismaClient: tx,
    });

    assertSettlementSalaryDays(preview);
    const values = {
      finalSalary: preview.credits.outstandingSalary,
      allowancePayable: money(
        preview.credits.publicHolidayDays +
        preview.credits.extraDayOvertime +
        preview.credits.extraHoursOvertime +
        preview.credits.bonusGift +
        preview.credits.previousSalaryShortPaid
      ),
      leavePayable: money(preview.credits.annualLeaveAllowance + preview.credits.unusedAnnualLeavePay),
      noticePay: preview.credits.noticePay,
      gratuitySeverance: preview.credits.gratuityEosb,
      taxAdjustment: 0,
      pensionAdjustment: 0,
      loanRecovery: preview.debits.loanBalance,
      salaryAdvanceRecovery: preview.debits.salaryAdvance,
      otherRecovery: money(
        preview.debits.noticeDeduction +
        preview.debits.unreturnedUniform +
        preview.debits.previousSalaryOverpaid + (preview.debits.componentDeductions || 0)
      ),
      grossPayable: preview.totals.totalCredits,
      totalRecovery: preview.totals.totalDebits,
      netSettlement: preview.totals.netSettlement,
    };

    const snapshot = {
      version: "EXIT_SETTLEMENT_ACCOUNT_V2",
      employee: preview.employee,
      exit: preview.exit,
      salary: preview.salary,
      benefitEligibility: preview.systemItems.benefitEligibility,
      payrollPeriod: preview.payrollPeriod,
      creditItems: {
        gratuityEosb: {
          label: "Gratuity / EoSB",
          amount: preview.credits.gratuityEosb,
          ...preview.systemItems.credits.gratuityEosb,
          entryMode: "SYSTEM",
        },
        annualLeaveAllowance: {
          label: "Full / Prorated Annual Leave Allowance",
          amount: preview.credits.annualLeaveAllowance,
          ...preview.systemItems.credits.annualLeaveAllowance,
          entryMode: "SYSTEM",
        },
        unusedAnnualLeavePay: {
          label: "Unused Annual Leave Pay",
          amount: preview.credits.unusedAnnualLeavePay,
          quantity: preview.hrInputs.unusedAnnualLeaveDays,
          dailyRate: preview.salary.dayRate,
          entryMode: "HR_QUANTITY",
        },
        outstandingSalary: {
          label: "Full / Prorated Outstanding Salary",
          amount: preview.credits.outstandingSalary,
          ...preview.systemItems.credits.outstandingSalary,
          entryMode: "SYSTEM",
        },
        publicHolidayDays: {
          label: "Public Holiday Days",
          amount: preview.credits.publicHolidayDays,
          ...preview.systemItems.credits.publicHolidayDays,
          entryMode: "SYSTEM",
        },
        extraDayOvertime: {
          label: "Extra Day Work Overtime",
          amount: preview.credits.extraDayOvertime,
          ...preview.systemItems.credits.extraDayOvertime,
          entryMode: "SYSTEM",
        },
        extraHoursOvertime: {
          label: "Extra Hours Work Overtime",
          amount: preview.credits.extraHoursOvertime,
          ...preview.systemItems.credits.extraHoursOvertime,
          entryMode: "SYSTEM",
        },
        bonusGift: {
          label: "Bonus / Gift",
          amount: preview.credits.bonusGift,
          entryMode: "HR",
        },
        noticePay: {
          label: "In Lieu of Notice Pay",
          amount: preview.credits.noticePay,
          days: preview.hrInputs.noticePayDays,
          dailyRate: preview.salary.dayRate,
          formula: preview.hrInputs.noticeResponsibleParty === "COMPANY" ? "Daily rate x company notice shortfall days" : "Daily rate x HR-entered notice days",
          entryMode: preview.hrInputs.noticeResponsibleParty === "COMPANY" ? "SYSTEM" : "HR_DAYS_SYSTEM_VALUE",
        },
        previousSalaryShortPaid: {
          label: "Previous Salary Short Paid",
          amount: preview.credits.previousSalaryShortPaid,
          entryMode: "HR",
        },
      },
      debitItems: {
        loanBalance: {
          label: "Loan Balance",
          amount: preview.debits.loanBalance,
          source: "LOAN_ACCOUNT",
          entryMode: "SYSTEM",
        },
        salaryAdvance: {
          label: "Salary Advance",
          amount: preview.debits.salaryAdvance,
          source: "SALARY_ADVANCE_ACCOUNT",
          entryMode: "SYSTEM",
        },
        noticeDeduction: {
          label: "In Lieu of Notice Deduction",
          amount: preview.debits.noticeDeduction,
          entitledNoticeDays: preview.hrInputs.entitledNoticeDays,
          noticeDaysGiven: preview.hrInputs.noticeDaysGiven,
          deficiencyDays: preview.hrInputs.noticeDeficiencyDays,
          excessDays: preview.hrInputs.noticeExcessDays,
          deductionWaived: preview.hrInputs.noticeDeductionWaived,
          dailyRate: preview.salary.dayRate,
          formula: preview.hrInputs.employeeNoticeExempt ? "Part-time employment — employee notice not required" : "Gross ÷ 26 × system-calculated deficient notice days",
          entryMode: "HR_ENTITLEMENT_SYSTEM_CALCULATION",
        },
        unreturnedUniform: {
          label: "Unreturned Uniform",
          amount: preview.debits.unreturnedUniform,
          entryMode: "HR",
        },
        previousSalaryOverpaid: {
          label: "Previous Salary Overpaid",
          amount: preview.debits.previousSalaryOverpaid,
          entryMode: "HR",
        },
        ...(preview.hrInputs.componentDeductions.length ? {
          componentDeductions: { label: "Additional Deduction Components", amount: preview.debits.componentDeductions, items: preview.hrInputs.componentDeductions, entryMode: "HR" },
        } : {}),
      },
      hrInputs: preview.hrInputs,
      totals: preview.totals,
      calculationNote: preview.calculationNote,
      hrSupplementaryNote: text(input.notes) || null,
      calculatedAt: new Date().toISOString(),
    };

    const settlement = await tx.exitSettlement.upsert({
      where: { exitProcessId },
      create: {
        organizationId,
        exitProcessId,
        employeeId: preview.employee.id,
        currency: preview.salary.currency || text(input.currency) || "NGN",
        ...values,
        status: "CALCULATED",
        calculationSnapshot: snapshot,
        notes: [
          preview.calculationNote,
          text(input.notes) ? `HR Supplementary Note: ${text(input.notes)}` : null,
        ].filter(Boolean).join("\n\n"),
        calculatedByUserId: actorUserId,
        calculatedAt: new Date(),
      },
      update: {
        currency: preview.salary.currency || text(input.currency) || existing.currency,
        ...values,
        status: "CALCULATED",
        calculationSnapshot: snapshot,
        notes: [
          preview.calculationNote,
          text(input.notes) ? `HR Supplementary Note: ${text(input.notes)}` : null,
        ].filter(Boolean).join("\n\n"),
        calculatedByUserId: actorUserId,
        calculatedAt: new Date(),
        approvedByUserId: null,
        approvedAt: null,
      },
    });

    const notice = preview.systemItems.notice;
    const correctPartTimeNotice = notice.employeeNoticeExempt && (notice.recordedEntitledNoticeDays !== 0 || notice.recordedNoticeStatus !== "NOT_REQUIRED");
    await tx.employeeExitProcess.update({
      where: { id: exitProcessId },
      data: { financialStatus: "PENDING", finalClosureAt: null, ...(correctPartTimeNotice ? { entitledNoticeDays: 0, noticeStatus: "NOT_REQUIRED" } : {}) },
    });
    if (correctPartTimeNotice) await tx.organizationAudit.create({ data: { organizationId, actorUserId, entityType: "EmployeeExitProcess", entityId: exitProcessId, action: "EXIT_NOTICE_PERIOD_CORRECTED", reason: "Zermatt part-time employee notice exemption", previousValue: { entitledNoticeDays: notice.recordedEntitledNoticeDays, noticeStatus: notice.recordedNoticeStatus }, newValue: { entitledNoticeDays: 0, noticeStatus: "NOT_REQUIRED" } } });

    await tx.organizationAudit.create({
      data: {
        organizationId,
        actorUserId,
        entityType: "ExitSettlement",
        entityId: settlement.id,
        action: "EXIT_SETTLEMENT_ACCOUNT_CALCULATED",
        ...(existing ? { previousValue: { status: existing.status, calculationSnapshot: existing.calculationSnapshot } } : {}),
        newValue: snapshot,
        reason: text(input.notes) || "Employee Exit Settlement Account calculated",
      },
    });

    return settlement;
  }, { isolationLevel: "Serializable" });
}

async function assertCurrentSettlementBenefits(tx, organizationId, settlement) {
  const snapshot = settlement.calculationSnapshot || {};
  const savedGratuity = snapshot.creditItems?.gratuityEosb?.amount;
  const savedLeaveAllowance = snapshot.creditItems?.annualLeaveAllowance?.amount;
  if (savedGratuity == null || savedLeaveAllowance == null || !snapshot.hrInputs) {
    throw settlementError("SETTLEMENT_BENEFITS_RECALCULATION_REQUIRED", "Settlement benefits have no verifiable account snapshot. Recalculate before approval.");
  }
  const current = await getSettlementPreview({
    organizationId,
    exitProcessId: settlement.exitProcessId,
    input: snapshot.hrInputs,
    prismaClient: tx,
  });
  assertSettlementSalaryDays(current);
  if (Number(current.hrInputs.entitledNoticeDays) !== Number(snapshot.hrInputs.entitledNoticeDays) ||
      Number(current.hrInputs.noticeDeficiencyDays) !== Number(snapshot.hrInputs.noticeDeficiencyDays) ||
      money(current.debits.noticeDeduction) !== money(snapshot.debitItems?.noticeDeduction?.amount) ||
      money(current.credits.noticePay) !== money(snapshot.creditItems?.noticePay?.amount)) {
    throw settlementError("SETTLEMENT_NOTICE_RECALCULATION_REQUIRED", "The saved notice calculation differs from the current exit record. Recalculate before approval.");
  }
  if (money(current.debits.componentDeductions) !== money(snapshot.debitItems?.componentDeductions?.amount)) {
    throw settlementError("SETTLEMENT_DEDUCTIONS_RECALCULATION_REQUIRED", "Deduction components changed. Recalculate before approval.");
  }
  if (money(current.credits.outstandingSalary) !== money(settlement.finalSalary)) {
    throw settlementError("SETTLEMENT_SALARY_RECALCULATION_REQUIRED", "Exit salary coverage changed. Recalculate the settlement before approval.");
  }
  if (money(current.credits.unusedAnnualLeavePay) !== money(snapshot.creditItems?.unusedAnnualLeavePay?.amount)) {
    throw settlementError("SETTLEMENT_BENEFITS_RECALCULATION_REQUIRED", "Unused annual leave pay changed. Recalculate the settlement before approval.");
  }
  if (
    Math.abs(money(current.credits.gratuityEosb) - money(savedGratuity)) >= 0.005 ||
    Math.abs(money(current.credits.annualLeaveAllowance) - money(savedLeaveAllowance)) >= 0.005
  ) {
    throw settlementError("SETTLEMENT_BENEFITS_RECALCULATION_REQUIRED", "Gratuity or annual leave allowance changed in the source account. Recalculate the settlement before approval.");
  }
}



async function updateNoticePeriod({ organizationId, actorUserId, exitProcessId, entitledNoticeDays, noticeDate, noticeStatus, reason, prismaClient = prisma }) {
  const correctionReason = text(reason);
  if (!correctionReason) throw settlementError("NOTICE_CORRECTION_REASON_REQUIRED", "Enter a reason for changing the notice period.", 400);
  const days = Number(entitledNoticeDays);
  if (!["number", "string"].includes(typeof entitledNoticeDays) || String(entitledNoticeDays).trim() === "" || !Number.isSafeInteger(days) || days < 0 || days > 2147483647) {
    throw settlementError("INVALID_NOTICE_PERIOD", "Entitled notice days must be a whole number of zero or more.", 400);
  }
  return prismaClient.$transaction(async (tx) => {
    await assertActor(tx, organizationId, actorUserId);
    const exit = await tx.employeeExitProcess.findFirst({ where: { id: exitProcessId, organizationId }, include: { employee: { select: { employmentType: true } }, organization: { select: { slug: true } } } });
    if (!exit) throw settlementError("EXIT_PROCESS_NOT_FOUND", "Exit process not found.", 404);
    const employeeNoticeExempt = Boolean(exit.organization?.slug) && exit.organization.slug === ZERMATT_SLUG && isPartTimeExitNoticeExempt(exit.employee?.employmentType, exit.exitType);
    if (employeeNoticeExempt && days !== 0) throw settlementError("PART_TIME_NOTICE_NOT_REQUIRED", "Part-time employees do not owe exit notice. Set the entitled period to zero.", 400);
    if (exit.status === "CANCELLED") throw settlementError("EXIT_CANCELLED", "Cancelled exit records cannot be changed.");
    const existing = await tx.exitSettlement.findFirst({ where: { exitProcessId, organizationId } });
    if (existing && (!["DRAFT", "CALCULATED", "DISPUTED", "PENDING_APPROVAL"].includes(existing.status) ||
        Number(existing.amountPaid || 0) !== 0 || existing.paidAt || existing.paidByUserId)) {
      throw settlementError("NOTICE_SETTLEMENT_LOCKED", "Reopen the approved unpaid settlement before editing the notice period. Paid records must be reconciled with Accounts.");
    }
    const proof = await tx.employeeDocument.findFirst({
      where: { organizationId, exitProcessId, category: "EXIT_SETTLEMENT_PAYMENT_PROOF" }, select: { id: true },
    });
    if (proof) throw settlementError("SETTLEMENT_PAYMENT_PROOF_EXISTS", "Payment proof is attached. Reconcile the payout with Accounts before changing the notice period.");
    const correction = {};
    if (employeeNoticeExempt || noticeDate !== undefined || noticeStatus !== undefined) {
      const status = employeeNoticeExempt ? "NOT_REQUIRED" : noticeStatus ?? exit.noticeStatus;
      const date = noticeDate === undefined ? dateText(exit.noticeDate) : noticeDate;
      if (!["IN_PROGRESS","SERVED","WAIVED","NOT_REQUIRED"].includes(status)) {
        throw settlementError("INVALID_NOTICE_STATUS", "Select a valid notice status.", 400);
      }
      if (date !== null && (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || dateText(date) !== date)) {
        throw settlementError("INVALID_NOTICE_DATE", "Enter a valid notice date.", 400);
      }
      if (date && date > dateText(exit.lastWorkingDay)) {
        throw settlementError("NOTICE_AFTER_EXIT", "Notice date cannot be later than the last working day.", 400);
      }
      if (status === "SERVED" && days > 0 && (!date || noticeDaysBetween(date,exit.lastWorkingDay) < days)) {
        throw settlementError("NOTICE_NOT_SERVED", "The recorded dates do not cover the required notice period.", 400);
      }
      correction.noticeDate = date ? new Date(date) : null;
      correction.noticeStatus = status;
    }
    const updatedExit = await tx.employeeExitProcess.update({
      where: { id: exit.id },
      data: { entitledNoticeDays: days, ...correction, ...(existing ? { financialStatus: "PENDING", finalClosureAt: null } : {}) },
    });
    const settlement = existing ? await tx.exitSettlement.update({
      where: { id: existing.id },
      data: { status: "DRAFT", approvedByUserId: null, approvedAt: null },
    }) : null;
    await tx.organizationAudit.create({
      data: {
        organizationId, actorUserId, entityType: "EmployeeExitProcess", entityId: exit.id,
        action: "EXIT_NOTICE_PERIOD_CORRECTED", reason: correctionReason,
        previousValue: { noticeDate: dateText(exit.noticeDate), noticeStatus: exit.noticeStatus || null, entitledNoticeDays: exit.entitledNoticeDays, settlementStatus: existing?.status || null, calculationSnapshot: existing?.calculationSnapshot || null },
        newValue: { noticeDate: dateText(updatedExit.noticeDate), noticeStatus: updatedExit.noticeStatus || null, entitledNoticeDays: days, settlementStatus: settlement?.status || null, recalculationRequired: Boolean(existing) },
      },
    });
    return { exitProcess: updatedExit, settlement };
  }, { isolationLevel: "Serializable" });
}

async function reopenSettlement({ organizationId, actorUserId, exitProcessId, reason, confirmedUnpaid, prismaClient = prisma }) {
  const correctionReason = text(reason);
  if (!correctionReason) {
    throw settlementError("SETTLEMENT_CORRECTION_REASON_REQUIRED", "Enter a reason for correcting the settlement.", 400);
  }
  if (confirmedUnpaid !== true) {
    throw settlementError("SETTLEMENT_UNPAID_CONFIRMATION_REQUIRED", "Confirm with Accounts that no payment or recovery has taken place.", 400);
  }
  return prismaClient.$transaction(async (tx) => {
    await assertActor(tx, organizationId, actorUserId);
    const settlement = await tx.exitSettlement.findFirst({ where: { exitProcessId, organizationId } });
    if (!settlement) {
      throw settlementError("EXIT_SETTLEMENT_NOT_FOUND", "Exit settlement not found.", 404);
    }
    if (!["APPROVED", "PAYMENT_PENDING"].includes(settlement.status) ||
        Number(settlement.amountPaid || 0) !== 0 || settlement.paidAt || settlement.paidByUserId) {
      throw settlementError("SETTLEMENT_NOT_REOPENABLE", "Only approved, unpaid settlements can be reopened. Recorded payments and recoveries must be reconciled separately.");
    }
    const paymentProof = await tx.employeeDocument.findFirst({
      where: { organizationId, exitProcessId, category: "EXIT_SETTLEMENT_PAYMENT_PROOF" },
      select: { id: true },
    });
    if (paymentProof) {
      throw settlementError("SETTLEMENT_PAYMENT_PROOF_EXISTS", "Payment proof is attached. Reconcile the payout with Accounts before any financial correction.");
    }
    const updated = await tx.exitSettlement.update({
      where: { id: settlement.id },
      data: { status: "DRAFT", approvedByUserId: null, approvedAt: null },
    });
    await tx.employeeExitProcess.update({
      where: { id: exitProcessId },
      data: { financialStatus: "PENDING", finalClosureAt: null },
    });
    await tx.organizationAudit.create({
      data: {
        organizationId, actorUserId, entityType: "ExitSettlement", entityId: settlement.id,
        action: "EXIT_SETTLEMENT_REOPENED",
        previousValue: {
          status: settlement.status, calculationSnapshot: settlement.calculationSnapshot,
          approvedByUserId: settlement.approvedByUserId, approvedAt: settlement.approvedAt?.toISOString() || null,
        },
        newValue: { status: "DRAFT", approvedByUserId: null, approvedAt: null, confirmedUnpaid: true },
        reason: correctionReason,
      },
    });
    return updated;
  }, { isolationLevel: "Serializable" });
}

async function submitSettlement({ organizationId, actorUserId, exitProcessId, prismaClient = prisma }) {
  return prismaClient.$transaction(async (tx) => {
    await assertActor(tx, organizationId, actorUserId);
    const settlement = await tx.exitSettlement.findFirst({ where: { exitProcessId, organizationId } });
    if (!settlement || settlement.status !== "CALCULATED") {
      throw settlementError("SETTLEMENT_NOT_CALCULATED", "A calculated settlement is required before submission.");
    }
    await assertCurrentSettlementBenefits(tx, organizationId, settlement);
    return tx.exitSettlement.update({
      where: { id: settlement.id },
      data: { status: "PENDING_APPROVAL" },
    });
  }, { isolationLevel: "Serializable" });
}

async function approveSettlement({ organizationId, actorUserId, exitProcessId, notes, prismaClient = prisma }) {
  return prismaClient.$transaction(async (tx) => {
    await lockExitPayroll(tx, organizationId);
    await assertActor(tx, organizationId, actorUserId);
    const settlement = await tx.exitSettlement.findFirst({ where: { exitProcessId, organizationId } });
    if (!settlement || settlement.status !== "PENDING_APPROVAL") {
      throw settlementError("SETTLEMENT_NOT_PENDING_APPROVAL", "Settlement must be pending approval.");
    }
    await assertCurrentSettlementBenefits(tx, organizationId, settlement);
    // Employee Exit Settlement is a Head HR prepare-and-approve control.
    // External Auditor review, GM payout approval and Accounts payout processing
    // occur on the printed settlement document outside CHRiS.
    const zeroBalance = Math.round(Number(settlement.netSettlement || 0) * 100) / 100 === 0;
    const updated = await tx.exitSettlement.update({
      where: { id: settlement.id, status: "PENDING_APPROVAL", updatedAt: settlement.updatedAt },
      data: {
        status: zeroBalance ? "PAID" : "PAYMENT_PENDING",
        approvedByUserId: actorUserId,
        approvedAt: new Date(),
        paidAt: zeroBalance ? new Date() : null,
        notes: text(notes) || settlement.notes,
      },
    });
    await tx.employeeExitProcess.update({
      where: { id: exitProcessId },
      data: {
        financialStatus: zeroBalance ? "PAID" : "APPROVED",
        finalClosureAt: zeroBalance ? new Date() : null,
      },
    });
    return updated;
  }, { isolationLevel: "ReadCommitted" });
}

async function recordSettlementPayment({ organizationId, actorUserId, exitProcessId, amount, notes, prismaClient = prisma }) {
  return prismaClient.$transaction(async (tx) => {
    await assertActor(tx, organizationId, actorUserId);
    const settlement = await tx.exitSettlement.findFirst({ where: { exitProcessId, organizationId } });
    if (!settlement || !["PAYMENT_PENDING", "PARTIALLY_PAID"].includes(settlement.status)) {
      throw settlementError("SETTLEMENT_NOT_PAYABLE", "Settlement is not awaiting payment.");
    }
    const saved = settlement.calculationSnapshot || {};
    if (saved.employee?.employmentType && money(saved.debitItems?.noticeDeduction?.amount) > 0 && isPartTimeExitNoticeExempt(saved.employee.employmentType, saved.exit?.exitType)) {
      const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { slug: true } });
      if (org?.slug === ZERMATT_SLUG) throw settlementError("SETTLEMENT_NOTICE_RECALCULATION_REQUIRED", "This settlement contains a part-time employee notice deduction. Reopen an unpaid settlement or reconcile any recorded recovery with Accounts before proceeding.");
    }
    const paid = money(amount);
    const amountPaid = money(Number(settlement.amountPaid) + paid);
    const settlementTarget = money(Math.abs(Number(settlement.netSettlement)));
    if (amountPaid > settlementTarget) {
      throw settlementError("SETTLEMENT_OVERPAYMENT", "Payment or recovery exceeds the approved settlement balance.");
    }
    const final = amountPaid === settlementTarget;
    const updated = await tx.exitSettlement.update({
      where: { id: settlement.id },
      data: {
        amountPaid,
        status: final ? "PAID" : "PARTIALLY_PAID",
        paidByUserId: actorUserId,
        paidAt: final ? new Date() : null,
        notes: text(notes) || settlement.notes,
      },
    });
    if (final) {
      await tx.employeeExitProcess.update({
        where: { id: exitProcessId },
        data: { financialStatus: "PAID", finalClosureAt: new Date() },
      });
    }
    return updated;
  }, { isolationLevel: "Serializable" });
}

async function waiveSettlement({ organizationId, actorUserId, exitProcessId, reason, prismaClient = prisma }) {
  const notes = text(reason);
  if (!notes) {
    throw settlementError("WAIVER_REASON_REQUIRED", "A documented waiver reason is required.", 400);
  }
  return prismaClient.$transaction(async (tx) => {
    await assertActor(tx, organizationId, actorUserId);
    const settlement = await tx.exitSettlement.findFirst({ where: { exitProcessId, organizationId } });
    if (!settlement || !["PENDING_APPROVAL", "APPROVED", "PAYMENT_PENDING"].includes(settlement.status)) {
      throw settlementError("SETTLEMENT_NOT_WAIVABLE", "Settlement is not eligible for waiver.");
    }
    if (settlement.calculatedByUserId === actorUserId) {
      throw settlementError(
        "SETTLEMENT_MAKER_CHECKER_REQUIRED",
        "The calculator cannot waive the same settlement."
      );
    }
    const updated = await tx.exitSettlement.update({
      where: { id: settlement.id },
      data: {
        status: "WAIVED",
        approvedByUserId: actorUserId,
        approvedAt: new Date(),
        notes,
      },
    });
    await tx.employeeExitProcess.update({
      where: { id: exitProcessId },
      data: { financialStatus: "WAIVED", finalClosureAt: new Date() },
    });
    return updated;
  }, { isolationLevel: "Serializable" });
}

async function getSettlement({ organizationId, exitProcessId, prismaClient = prisma }) {
  return prismaClient.exitSettlement.findFirst({ where: { organizationId, exitProcessId } });
}

module.exports = {
  SYSTEM_VARIABLE_CODES,
  variableValue,
  noticeDaysBetween,
  resolveNoticePosition,
  countPayrollDaysThroughDate,
  serviceYearProration,
  exitBenefitEligibility,
  calculate,
  calculateAccount,
  getSettlementPreview,
  calculateSettlement,
  updateNoticePeriod,
  reopenSettlement,
  submitSettlement,
  approveSettlement,
  recordSettlementPayment,
  waiveSettlement,
  getSettlement,
  settlementError,
};
