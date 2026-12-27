const prisma = require("../config/prisma");
const crypto = require("crypto");
const { markDraftRunsRecalculationRequired } = require("./payrollDraftFreshnessService");
const { splitSalary } = require("./zermattSalarySplit");

function controlError(code, message, statusCode = 400, details) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

function text(value) {
  return String(value ?? "").trim();
}

function dateOnly(value, label) {
  const raw = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw controlError("INVALID_DATE", `${label} must use YYYY-MM-DD.`);
  const parsed = new Date(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
    throw controlError("INVALID_DATE", `${label} is not a valid date.`);
  }
  return raw;
}

function positiveMoney(value, label) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) throw controlError("INVALID_AMOUNT", `${label} must be greater than zero.`);
  return Math.round(amount * 100) / 100;
}

function mapRate(row) {
  return {
    ...row,
    amount: Number(row.fullMonthlyGross ?? row.amount ?? 0),
    endMonthGross: row.fullMonthlyGross == null ? null : Number(row.amount || 0),
    effectiveFrom: row.effectiveFrom ? new Date(row.effectiveFrom).toISOString().slice(0, 10) : null,
    effectiveTo: row.effectiveTo ? new Date(row.effectiveTo).toISOString().slice(0, 10) : null,
  };
}

async function lockRate(tx, organizationId, rateId) {
  const rows = await tx.$queryRawUnsafe(
    `SELECT sr.*,e."employeeNumber",CONCAT_WS(' ',e."firstName",e."middleName",e."lastName") AS "employeeName"
       FROM "payroll_salary_rates" sr
       JOIN "employees" e ON e."id"=sr."employeeId" AND e."organizationId"=sr."organizationId"
      WHERE sr."organizationId"=$1 AND sr."id"=$2
      FOR UPDATE`,
    organizationId,
    rateId
  );
  if (!rows[0]) throw controlError("SALARY_RATE_NOT_FOUND", "Salary rate not found.", 404);
  return rows[0];
}

async function approvedPayrollUse(tx, organizationId, employeeId, effectiveFrom, effectiveTo) {
  const rows = await tx.$queryRawUnsafe(
    `SELECT COUNT(*)::int AS "approvedCount",MAX(pp."periodEnd") AS "latestApprovedPeriodEnd"
       FROM "payroll_run_lines" pl
       JOIN "payroll_runs" pr ON pr."id"=pl."runId" AND pr."organizationId"=pl."organizationId"
       JOIN "payroll_periods" pp ON pp."id"=pr."periodId" AND pp."organizationId"=pr."organizationId"
      WHERE pl."organizationId"=$1
        AND pl."employeeId"=$2
        AND pr."status"='APPROVED'
        AND pp."periodStart" <= COALESCE($4::date, DATE '9999-12-31')
        AND pp."periodEnd" >= $3::date`,
    organizationId,
    employeeId,
    effectiveFrom,
    effectiveTo || null
  );
  return {
    approvedCount: Number(rows[0]?.approvedCount || 0),
    latestApprovedPeriodEnd: rows[0]?.latestApprovedPeriodEnd
      ? new Date(rows[0].latestApprovedPeriodEnd).toISOString().slice(0, 10)
      : null,
  };
}

async function audit(tx, { organizationId, actorUserId, rateId, action, previousValue, newValue, reason }) {
  await tx.organizationAudit.create({
    data: {
      organizationId,
      actorUserId: actorUserId || null,
      entityType: "PayrollSalaryRate",
      entityId: rateId,
      action,
      previousValue: previousValue || undefined,
      newValue: newValue || undefined,
      reason: text(reason) || null,
    },
  });
}

async function updateSalaryRate({ organizationId, actorUserId, rateId, input, prismaClient = prisma }) {
  return prismaClient.$transaction(async (tx) => {
    const existing = await lockRate(tx, organizationId, rateId);
    if (String(existing.status || "").toUpperCase() === "RETIRED") {
      throw controlError("SALARY_RATE_RETIRED_LOCKED", "Retired salary rates are historical records and cannot be edited.", 409);
    }

    const previous = mapRate(existing);
    const amount = positiveMoney(input?.amount ?? existing.fullMonthlyGross ?? existing.amount, "Monthly Gross Salary");
    const currency = text(input?.currency ?? existing.currency ?? "NGN").toUpperCase();
    const effectiveFrom = dateOnly(
      input?.effectiveFrom || new Date(existing.effectiveFrom).toISOString().slice(0, 10),
      "Effective From"
    );
    const effectiveTo = input?.effectiveTo === "" || input?.effectiveTo === null
      ? null
      : input?.effectiveTo
        ? dateOnly(input.effectiveTo, "Effective To")
        : existing.effectiveTo
          ? new Date(existing.effectiveTo).toISOString().slice(0, 10)
          : null;
    const reason = text(input?.reason ?? existing.reason);
    if (effectiveTo && effectiveTo < effectiveFrom) {
      throw controlError("INVALID_SALARY_RATE_DATES", "Effective To cannot be earlier than Effective From.");
    }

    const history = await approvedPayrollUse(
      tx,
      organizationId,
      existing.employeeId,
      previous.effectiveFrom,
      previous.effectiveTo
    );
    const financialChange =
      amount !== Number(existing.fullMonthlyGross ?? existing.amount) ||
      currency !== String(existing.currency || "NGN").toUpperCase() ||
      effectiveFrom !== previous.effectiveFrom ||
      effectiveTo !== previous.effectiveTo;
    if (history.approvedCount > 0 && financialChange) {
      throw controlError(
        "SALARY_RATE_APPROVED_PAYROLL_HISTORY_LOCKED",
        "This salary rate has already supported approved payroll. Preserve the historical rate and create a new effective-dated salary rate for the correction/change.",
        409,
        history
      );
    }

    const overlapRows = await tx.$queryRawUnsafe(
      `SELECT "id" FROM "payroll_salary_rates"
        WHERE "organizationId"=$1 AND "employeeId"=$2 AND "id"<>$3 AND "status"='ACTIVE'
          AND "effectiveFrom" <= COALESCE($5::date, DATE '9999-12-31')
          AND COALESCE("effectiveTo", DATE '9999-12-31') >= $4::date
        LIMIT 1`,
      organizationId,
      existing.employeeId,
      rateId,
      effectiveFrom,
      effectiveTo
    );
    if (overlapRows[0]) {
      throw controlError("SALARY_RATE_OVERLAP", "The edited effective period overlaps another active salary rate for this employee.", 409);
    }

    // A correction changes the authoritative FULL monthly gross, not just
    // the end-month payroll component. Retain both columns consistently.
    // This is in the same audited transaction and cannot alter approved payroll.
    const employee = await tx.employee.findFirst({
      where: { organizationId, id: existing.employeeId },
      select: { employmentType: true, hireDate: true },
    });
    if (!employee?.hireDate || !employee?.employmentType) {
      throw controlError("SALARY_SPLIT_EMPLOYEE_DATA_REQUIRED", "Employee hire date and employment type are required to recalculate salary components.", 422);
    }
    const changedGross = amount !== Number(existing.fullMonthlyGross ?? existing.amount);
    const split = changedGross
      ? splitSalary({
          fullMonthlyGross: amount,
          employmentType: employee.employmentType,
          hireDate: employee.hireDate,
          periodMonth: effectiveFrom.slice(0, 7),
        })
      : null;
    const writeAmount = changedGross ? split.endMonthGross : Number(existing.amount);
    const writeFullGross = changedGross ? split.fullMonthlyGross : existing.fullMonthlyGross;
    // TSP remains a separate Benefits ledger. Protect its submitted/approved/
    // paid periods from silent retroactive salary edits, just like main payroll.
    if (financialChange) {
      const protectedBenefits = await tx.$queryRawUnsafe(
        `SELECT id, "periodMonth", status FROM public.zermatt_midmonth_runs
          WHERE "organizationId"=$1
            AND status IN ('SUBMITTED','APPROVED','PAID')
            AND "periodMonth" <= COALESCE($3::date, DATE '9999-12-31')
            AND ("periodMonth" + INTERVAL '1 month' - INTERVAL '1 day') >= $2::date
          ORDER BY "periodMonth" DESC LIMIT 1`,
        organizationId, effectiveFrom, effectiveTo
      );
      if (protectedBenefits.length) {
        throw controlError(
          "TSP_APPROVED_OR_SUBMITTED_HISTORY_LOCKED",
          "A submitted, approved or paid TSP run falls within this salary period. Preserve the historical amounts and create a new future effective-dated salary record.",
          409, { periodMonth: protectedBenefits[0].periodMonth, status: protectedBenefits[0].status }
        );
      }
    }

    const rows = await tx.$queryRawUnsafe(
      `UPDATE "payroll_salary_rates"
          SET "amount"=$3, "fullMonthlyGross"=$4, "currency"=$5,
              "effectiveFrom"=$6::date, "effectiveTo"=$7::date,
              "reason"=$8, "updatedAt"=CURRENT_TIMESTAMP
        WHERE "organizationId"=$1 AND "id"=$2
        RETURNING *`,
      organizationId, rateId, writeAmount, writeFullGross,
      currency, effectiveFrom, effectiveTo, reason || null
    );
    const updated = mapRate({ ...rows[0], employeeNumber: existing.employeeNumber, employeeName: existing.employeeName });
    // If an unactivated Benefits preparation exists for this exact salary
    // effective month, update its full-gross basis and allocation at the same
    // time. Activated preparations are immutable; the TSP source resolver
    // prefers the updated authoritative salary rate for an equal effective date.
    if (changedGross) {
      const unactivated = await tx.$queryRawUnsafe(
        `SELECT id, "allocationPreview" FROM public.zermatt_salary_split_preparations
          WHERE "organizationId"=$1 AND "employeeId"=$2
            AND "effectiveFrom"=$3::date AND "activatedAt" IS NULL
          FOR UPDATE`,
        organizationId, existing.employeeId, effectiveFrom
      );
      for (const basis of unactivated) {
        const allocation = { ...split };
        await tx.$executeRawUnsafe(
          `UPDATE public.zermatt_salary_split_preparations
            SET "fullMonthlyGross"=$3, "allocationPreview"=$4::jsonb,
              reason=$5
            WHERE "organizationId"=$1 AND id=$2 AND "activatedAt" IS NULL`,
          organizationId, basis.id, amount, JSON.stringify(allocation),
          "Updated by unified onboarding salary correction: " + reason
        );
      }
    }
    await audit(tx, {
      organizationId,
      actorUserId,
      rateId,
      action: "SALARY_RATE_CORRECTED_BY_HR",
      previousValue: previous,
      newValue: updated,
      reason: reason || "Salary rate corrected by authorized HR user",
    });
    if (financialChange) {
      await tx.organizationAudit.create({
        data: {
          organizationId, actorUserId: actorUserId || null,
          entityType: "TransportBenefitSalaryBasis",
          entityId: existing.employeeId,
          action: "TSP_SALARY_BASIS_UPDATED_REGENERATE_DRAFT",
          previousValue: { fullMonthlyGross: previous.amount },
          newValue: {
            fullMonthlyGross: amount,
            endMonthGross: writeAmount,
            normalMidMonth: split?.normalMidMonth ?? null,
            effectiveFrom,
            sourceSalaryRateId: rateId,
            status: "RECALCULATION_REQUIRED",
          },
          reason: "Unified salary correction updated TSP basis. Existing TSP draft must be regenerated; no payment was approved.",
        },
      });
    }
    await markDraftRunsRecalculationRequired({
      organizationId,
      actorUserId,
      reason: `Salary rate ${rateId} was edited; draft payroll must be recalculated.`,
      prismaClient: tx,
    });
    return { ...updated, approvedPayrollHistoryLocked: false };
  });
}

// Create a distinct future-effective salary allocation while preserving the
// exact historical rate used by approved payroll. Never modify past amounts.
async function createEffectiveDatedSalaryRevision({
  organizationId, actorUserId, rateId, input, prismaClient = prisma,
}) {
  return prismaClient.$transaction(async tx => {
    await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",organizationId);
    const existing = await lockRate(tx, organizationId, rateId);
    if (existing.status !== "ACTIVE") {
      throw controlError("SALARY_REVISION_SOURCE_NOT_ACTIVE", "Select the employee's current active salary rate.", 409);
    }
    const from = dateOnly(input?.effectiveFrom, "New Effective From");
    const oldFrom = dateOnly(existing.effectiveFrom instanceof Date
      ? existing.effectiveFrom.toISOString().slice(0, 10) : existing.effectiveFrom, "Existing Effective From");
    const amount = positiveMoney(input?.amount, "Full Monthly Gross");
    const reason = text(input?.reason);
    if (reason.length < 8 || reason.length > 1000) {
      throw controlError("SALARY_REVISION_REASON_REQUIRED", "Provide a correction reason of 8–1,000 characters.");
    }
    if (from <= oldFrom || (existing.effectiveTo && from > dateOnly(existing.effectiveTo instanceof Date
      ? existing.effectiveTo.toISOString().slice(0, 10) : existing.effectiveTo, "Existing Effective To"))) {
      throw controlError("SALARY_REVISION_DATE_NOT_WITHIN_CURRENT_RATE", "New effective date must be after the current rate began and within its effective period.", 409);
    }
    if (!from.endsWith("-01")) {
      throw controlError("SALARY_REVISION_FIRST_OF_MONTH_REQUIRED", "A new salary allocation must start on the first day of a future payroll month.");
    }
    // Ensure an auditor-approved Main Payroll is never retroactively affected.
    const mainHistory = await approvedPayrollUse(tx, organizationId, existing.employeeId, oldFrom, existing.effectiveTo
      ? dateOnly(existing.effectiveTo instanceof Date ? existing.effectiveTo.toISOString().slice(0,10) : existing.effectiveTo,"Existing Effective To") : null);
    if (mainHistory.latestApprovedPeriodEnd && from <= mainHistory.latestApprovedPeriodEnd) {
      throw controlError("SALARY_REVISION_APPROVED_MAIN_PAYROLL_LOCKED",
        "Choose an effective month after the latest approved Main Payroll period.",409,mainHistory);
    }
    const employee = await tx.employee.findFirst({
      where:{id:existing.employeeId,organizationId},
      select:{employmentType:true,hireDate:true,employeeNumber:true},
    });
    if (!employee?.hireDate || !employee?.employmentType) {
      throw controlError("SALARY_SPLIT_EMPLOYEE_DATA_REQUIRED","Employment type and hire date are required.",422);
    }
    const allocation = splitSalary({
      fullMonthlyGross:amount,employmentType:employee.employmentType,
      hireDate:employee.hireDate,periodMonth:from.slice(0,7),
    });
    // Permit a same-month increase only against a fully paid employee snapshot.
    // Later runs and unsettled approvals still block the transition.
    const protectedTspRuns = await tx.$queryRawUnsafe(
      `SELECT r.id,r."periodMonth",r.status,l.id AS "lineId",l.snapshot,l."actualPaid"
        FROM public.zermatt_midmonth_runs r
        LEFT JOIN public.zermatt_midmonth_lines l ON l."organizationId"=r."organizationId"
          AND l."runId"=r.id AND l."employeeId"=$2
        WHERE r."organizationId"=$1 AND r."periodMonth">=$3::date
          AND r.status NOT IN ('DRAFT','REJECTED')
        ORDER BY r."periodMonth" DESC FOR UPDATE OF r`, organizationId,existing.employeeId,from
    );
    // A non-TSP salary revision cannot rewrite a protected run in which the
    // employee has no line. Keep all actual employee snapshots protected, and
    // continue blocking missing lines for full-time salary allocations.
    const tspHistory = protectedTspRuns.filter(run =>
      run.lineId != null || allocation.normalMidMonth > 0);
    let paidTransition=null;
    if(tspHistory.length){
      const paid=tspHistory[0];
      const protectedMonth=new Date(paid.periodMonth).toISOString().slice(0,10);
      if(tspHistory.length!==1 || protectedMonth!==from || paid.status!=="PAID" ||
         !paid.lineId || paid.actualPaid==null || !paid.snapshot ||
         Number(paid.snapshot.fullMonthlyGross)!==Number(existing.fullMonthlyGross) ||
         Number(paid.actualPaid)!==Number(paid.snapshot.netPay) ||
         amount<=Number(existing.fullMonthlyGross) ||
         paid.snapshot.benefitInputs?.lastPayableDate ||
         paid.snapshot.benefitInputs?.previousShortPayment!=null) {
        throw controlError("SALARY_REVISION_PROTECTED_TSP_PERIOD",
          "Protected TSP history requires a future month or a separately reviewed reconciliation.",409);
      }
      const nextRuns=await tx.$queryRawUnsafe(
        `SELECT id FROM public.zermatt_midmonth_runs WHERE "organizationId"=$1
           AND "periodMonth">$2::date LIMIT 1`,organizationId,from);
      if(nextRuns.length)throw controlError("SALARY_REVISION_NEXT_TSP_EXISTS",
        "The next TSP run already exists. Review its reconciliation before changing salary.",409);
      paidTransition=paid;
    }
    const futureRows = await tx.$queryRawUnsafe(
      `SELECT id FROM public.payroll_salary_rates
        WHERE "organizationId"=$1 AND "employeeId"=$2 AND id<>$3
          AND status='ACTIVE' AND "effectiveFrom"<=DATE '9999-12-31'
          AND COALESCE("effectiveTo", DATE '9999-12-31') >= $4::date
        LIMIT 1`,organizationId,existing.employeeId,rateId,from
    );
    if (futureRows.length) throw controlError("SALARY_REVISION_OVERLAPPING_RATE",
      "Another active salary rate already covers the proposed month.",409);
    let carryForward=0;
    if(paidTransition){
      const old=paidTransition.snapshot;
      const oldEntitlement=Number(old.currentEntitlement);
      const original=splitSalary({fullMonthlyGross:Number(existing.fullMonthlyGross),
        employmentType:employee.employmentType,hireDate:employee.hireDate,periodMonth:from.slice(0,7)});
      if(!Number.isFinite(oldEntitlement) || original.eligibleDays!==15 ||
        oldEntitlement!==original.normalMidMonth || Number(old.allocation?.midMonthPercentage)!==original.midMonthPercentage ||
        allocation.midMonthPercentage!==original.midMonthPercentage){
        throw controlError("SALARY_REVISION_COMPLEX_TSP_RECONCILIATION",
          "Prorated or exceptional TSP allocation requires separate review.",409);
      }
      carryForward=(Math.round(allocation.midMonthPayable*100)-Math.round(oldEntitlement*100))/100;
      if(carryForward<=0)throw controlError("SALARY_REVISION_INVALID_SHORTFALL","Expected a positive shortfall.",409);
      const balances=await tx.$queryRawUnsafe(
        `SELECT id FROM public.zermatt_midmonth_balances WHERE "organizationId"=$1 AND "sourceLineId"=$2 AND kind='UNPAID'`,
        organizationId,paidTransition.lineId);
      if(balances.length)throw controlError("SALARY_REVISION_EXISTING_SHORTFALL","An existing balance requires separate reconciliation.",409);
      await tx.$executeRawUnsafe(
        `INSERT INTO public.zermatt_midmonth_balances(id,"organizationId","employeeId",kind,"dueMonth",amount,"sourceLineId")
          VALUES($1,$2,$3,'UNPAID',($4::date+INTERVAL '1 month')::date,$5,$6)`,
        crypto.randomUUID(),organizationId,existing.employeeId,from,carryForward,paidTransition.lineId);
    }
    const previous = mapRate(existing);
    const priorEnd = await tx.$queryRawUnsafe(
      `UPDATE public.payroll_salary_rates SET "effectiveTo"=($3::date - INTERVAL '1 day')::date,
        "updatedAt"=CURRENT_TIMESTAMP
       WHERE "organizationId"=$1 AND id=$2
       RETURNING "effectiveTo"`,organizationId,rateId,from
    );
    const newId=crypto.randomUUID();
    const inserted=await tx.$queryRawUnsafe(
      `INSERT INTO public.payroll_salary_rates
        ("id","organizationId","employeeId","amount","fullMonthlyGross","currency","frequency",
         "effectiveFrom","effectiveTo","status","reason","createdByUserId")
       VALUES ($1,$2,$3,$4,$5,$6,'MONTHLY',$7::date,$8::date,'ACTIVE',$9,$10)
       RETURNING *`,
      newId,organizationId,existing.employeeId,allocation.endMonthGross,allocation.fullMonthlyGross,
      existing.currency||"NGN",from,existing.effectiveTo||null,reason,actorUserId||null
    );
    const created=mapRate({...inserted[0],employeeNumber:existing.employeeNumber,employeeName:existing.employeeName});
    await audit(tx,{organizationId,actorUserId,rateId,
      action:"SALARY_RATE_END_DATED_FOR_FUTURE_REVISION",previousValue:previous,
      newValue:{effectiveTo:priorEnd[0].effectiveTo,newSalaryRateId:newId},reason});
    await audit(tx,{organizationId,actorUserId,rateId:newId,
      action:"EFFECTIVE_DATED_SALARY_REVISION_CREATED",previousValue:{sourceRateId:rateId},
      newValue:{...created,tspNormalBasis:allocation.normalMidMonth,policyVersion:allocation.policyVersion,carryForward,paidSourceLineId:paidTransition?.lineId||null},reason});
    await tx.organizationAudit.create({data:{
      organizationId,actorUserId:actorUserId||null,entityType:"TransportBenefitSalaryBasis",
      entityId:existing.employeeId,action:"TSP_FUTURE_SALARY_BASIS_CREATED",
      newValue:{sourceSalaryRateId:newId,effectiveFrom:from,fullMonthlyGross:allocation.fullMonthlyGross,
        endMonthGross:allocation.endMonthGross,normalMidMonth:allocation.normalMidMonth,
        status:"RECALCULATION_REQUIRED"},
      reason:"Future effective-dated salary basis; any affected draft TSP must be regenerated. "+reason,
    }});
    await markDraftRunsRecalculationRequired({organizationId,actorUserId,
      reason:"New future-effective salary rate "+newId+" requires draft payroll recalculation.",prismaClient:tx});
    return {...created,allocation,previousRateId:rateId,previousEffectiveTo:priorEnd[0].effectiveTo,
      approvedHistoryPreserved:true,tspDraftRegenerationRequired:true,carryForward};
  });
}

async function deleteUnusedSalaryRate({ organizationId, actorUserId, rateId, reason, prismaClient = prisma }) {
  return prismaClient.$transaction(async (tx) => {
    const existing = await lockRate(tx, organizationId, rateId);
    const previous = mapRate(existing);
    const history = await approvedPayrollUse(
      tx,
      organizationId,
      existing.employeeId,
      previous.effectiveFrom,
      previous.effectiveTo
    );
    if (history.approvedCount > 0) {
      throw controlError(
        "SALARY_RATE_FINANCIAL_HISTORY_DELETE_BLOCKED",
        "This salary rate has already supported approved payroll and cannot be deleted. Retire/end-date it and create a new effective-dated rate instead.",
        409,
        history
      );
    }

    await audit(tx, {
      organizationId,
      actorUserId,
      rateId,
      action: "SALARY_RATE_DELETED_BY_HEAD_HR",
      previousValue: previous,
      newValue: { deleted: true },
      reason: reason || "Unused salary rate deleted by Head of HR",
    });
    await tx.$executeRawUnsafe(
      `DELETE FROM "payroll_salary_rates" WHERE "organizationId"=$1 AND "id"=$2`,
      organizationId,
      rateId
    );
    await markDraftRunsRecalculationRequired({
      organizationId,
      actorUserId,
      reason: `Unused salary rate ${rateId} was deleted; draft payroll must be recalculated.`,
      prismaClient: tx,
    });
    return { id: rateId, deleted: true, previousValue: previous };
  });
}

module.exports = {
  createEffectiveDatedSalaryRevision,
  updateSalaryRate,
  deleteUnusedSalaryRate,
};
