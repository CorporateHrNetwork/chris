const prisma = require("../config/prisma");
const { lagosToday, lockLeaveReturnPayroll } = require("./leaveReturnPayrollService");
const { calculateLeaveDays, utcDay } = require("./leaveDayCalculator");
const { getEmployeePolicyBalance, supportsManualUsedDays } = require("./leaveBalanceService");

const {
  evaluateEmployeeEligibility,
} = require("./serviceEligibility");

function decimalToNumber(value) {
  if (value === null || value === undefined) {
    return 0;
  }

  return Number(value);
}

function balanceAvailable(balance) {
  if (!balance) {
    return 0;
  }

  return (
    decimalToNumber(balance.openingBalance) +
    decimalToNumber(balance.accrued) +
    decimalToNumber(balance.carriedForward) +
    decimalToNumber(balance.adjusted) -
    decimalToNumber(balance.used)
  );
}

async function getActivePolicy({
  organizationId,
  leaveTypeId,
  asOfDate = new Date(),
  tx = prisma,
}) {
  return tx.leavePolicy.findFirst({
    where: {
      organizationId,
      leaveTypeId,
      isActive: true,
      status: "ACTIVE",
      effectiveFrom: {
        lte: asOfDate,
      },
      OR: [
        {
          effectiveTo: null,
        },
        {
          effectiveTo: {
            gte: asOfDate,
          },
        },
      ],
    },
    orderBy: {
      effectiveFrom: "desc",
    },
  });
}

async function ensureLeaveEligibility({
  organizationId,
  employee,
  leaveType,
  policy,
}) {
  const result =
    await evaluateEmployeeEligibility({
      organizationId,
      employeeNumber:
        employee.employeeNumber,
      rule: {
        serviceBasis:
          policy.serviceBasis,
        minimumServiceDays:
          policy.minimumServiceDays,
        requireCurrentEpisode:
          true,
        allowedStatuses: [
          "ACTIVE",
          "PROBATION",
          "LEAVE",
        ],
      },
    });

  if (!result) {
    throw new Error(
      "EMPLOYEE_NOT_FOUND"
    );
  }

  if (!result.eligibility.eligible) {
    const error =
      new Error(
        "LEAVE_NOT_ELIGIBLE"
      );

    error.details =
      result.eligibility;

    throw error;
  }

  return result;
}

async function findOrCreateBalance({
  tx = prisma,
  organizationId,
  employeeId,
  leaveTypeId,
  leaveYear,
  entitlementDays = 0,
}) {
  const existing =
    await tx.leaveBalance.findUnique({
      where: {
        organizationId_employeeId_leaveTypeId_leaveYear:
          {
            organizationId,
            employeeId,
            leaveTypeId,
            leaveYear,
          },
      },
    });

  if (existing) {
    return existing;
  }

  return tx.leaveBalance.create({
    data: {
      organizationId,
      employeeId,
      leaveTypeId,
      leaveYear,
      openingBalance:
        entitlementDays,
    },
  });
}


function policyEntitlementForService(policy, eligibilityResult) {
  const bands = Array.isArray(policy.serviceBands) ? policy.serviceBands : [];
  const serviceDays = Number(eligibilityResult?.eligibility?.measured?.serviceDays || 0);
  const serviceYears = serviceDays / 365.25;
  const matching = bands
    .filter((band) => serviceYears >= Number(band.minimumYears || 0) && (band.maximumYears == null || serviceYears <= Number(band.maximumYears)))
    .sort((a, b) => Number(b.minimumYears || 0) - Number(a.minimumYears || 0))[0];
  return matching ? Number(matching.value) : decimalToNumber(policy.entitlementDays);
}

async function lockLeaveEmployee(tx, organizationId, employeeNumber) {
  await tx.$queryRawUnsafe('SELECT id FROM public.employees WHERE "organizationId"=$1 AND "employeeNumber"=$2 FOR UPDATE', organizationId, employeeNumber);
}

async function recordManualLeaveUsage({
  organizationId,
  actorUserId,
  employeeNumber,
  leavePolicyId,
  leaveYear,
  totalDaysTaken,
}) {
  const usedDays = Number(totalDaysTaken);
  const year = Number(leaveYear || new Date().getFullYear());

  if (!organizationId) throw new Error("ORGANIZATION_REQUIRED");
  if (!employeeNumber) throw new Error("EMPLOYEE_REQUIRED");
  if (!leavePolicyId) throw new Error("LEAVE_POLICY_REQUIRED");
  if (!Number.isFinite(usedDays) || usedDays < 0 ||
      Math.round(usedDays * 100) / 100 !== usedDays) {
    throw new Error("INVALID_USED_DAYS");
  }
  if (!Number.isInteger(year) || year < 2000 || year > 2200) {
    throw new Error("INVALID_LEAVE_YEAR");
  }

  return prisma.$transaction(async (tx) => {
    await lockLeaveEmployee(tx, organizationId, employeeNumber);

    const [organization, employee, policy] = await Promise.all([
      tx.organization.findUnique({
        where: { id: organizationId },
        select: { name: true, legalName: true, slug: true },
      }),
      tx.employee.findFirst({
        where: { organizationId, employeeNumber },
        select: { id: true, employeeNumber: true },
      }),
      tx.leavePolicy.findFirst({
        where: {
          id: leavePolicyId,
          organizationId,
          status: "ACTIVE",
          isActive: true,
        },
        select: { id: true, leaveTypeId: true },
      }),
    ]);

    if (!supportsManualUsedDays(organization)) {
      throw new Error("MANUAL_USED_DAYS_NOT_SUPPORTED");
    }
    if (!employee) throw new Error("EMPLOYEE_NOT_FOUND");
    if (!policy) throw new Error("TENANT_ACTIVE_LEAVE_POLICY_NOT_FOUND");

    const balance = await tx.leaveBalance.findUnique({
      where: {
        organizationId_employeeId_leaveTypeId_leaveYear: {
          organizationId,
          employeeId: employee.id,
          leaveTypeId: policy.leaveTypeId,
          leaveYear: year,
        },
      },
    });
    if (!balance) throw new Error("LEAVE_BALANCE_NOT_PROVISIONED");

    const previouslyRecorded = decimalToNumber(balance.used);
    if (usedDays < previouslyRecorded) {
      throw new Error("USED_DAYS_CANNOT_BE_REDUCED");
    }

    let auditEventId = null;
    if (usedDays > previouslyRecorded) {
      await tx.leaveBalance.update({
        where: { id: balance.id },
        data: { used: usedDays },
      });

      const audit = await tx.organizationAudit.create({
        data: {
          organizationId,
          actorUserId: actorUserId || null,
          entityType: "LEAVE_BALANCE",
          entityId: balance.id,
          action: "MANUAL_HISTORICAL_USED_DAYS_RECORDED",
          reason: "Manual historical leave usage recorded from the New Leave Request page.",
          previousValue: {
            employeeNumber,
            leavePolicyId,
            leaveYear: year,
            usedDays: previouslyRecorded,
          },
          newValue: {
            employeeNumber,
            leavePolicyId,
            leaveYear: year,
            usedDays,
          },
        },
      });
      auditEventId = audit.id;
    }

    const projection = await getEmployeePolicyBalance({
      organizationId,
      employeeNumber,
      leavePolicyId,
      leaveYear: year,
      tx,
    });

    return { projection, auditEventId };
  }, { timeout: 30000 });
}
async function lockRequestEmployee(tx, organizationId, requestId) {
  await tx.$queryRawUnsafe('SELECT e.id FROM public.employees e JOIN public.leave_requests r ON r."employeeId"=e.id AND r."organizationId"=e."organizationId" WHERE r."organizationId"=$1 AND r.id=$2 FOR UPDATE OF e', organizationId, requestId);
}
async function submitLeaveRequest(input) {
  return prisma.$transaction(async tx => {
    await lockLeaveEmployee(tx, input.organizationId, input.employeeNumber);
    return submitLeaveRequestInTransaction({ ...input, tx });
  }, { timeout: 30000 });
}

async function submitLeaveRequestInTransaction({
  organizationId,
  actorUserId,
  employeeNumber,
  leaveTypeId,
  leavePolicyId,
  startDate,
  endDate,
  reason,
  attachmentUrl,
  strictAvailableBalance = false,
  tx,
}) {
  const employee =
    await tx.employee.findFirst({
      where: {
        organizationId,
        employeeNumber,
      },
      select: {
        id: true,
        employeeNumber: true,
        status: true,
        gender: true,
        employmentType: true,
      },
    });

  if (!employee) {
    throw new Error(
      "EMPLOYEE_NOT_FOUND"
    );
  }

  const leaveType =
    await tx.leaveType.findFirst({
      where: {
        id: leaveTypeId,
        organizationId,
        isActive: true,
      },
    });

  if (!leaveType) {
    throw new Error(
      "LEAVE_TYPE_NOT_FOUND"
    );
  }

  const start =
    new Date(startDate);

  const end =
    new Date(endDate);

  if (
    Number.isNaN(
      start.getTime()
    ) ||
    Number.isNaN(
      end.getTime()
    ) ||
    end < start
  ) {
    throw new Error(
      "INVALID_LEAVE_DATES"
    );
  }

  const policy = leavePolicyId
    ? await tx.leavePolicy.findFirst({ where: { id: leavePolicyId, organizationId, status: "ACTIVE", isActive: true, effectiveFrom: { lte: start }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: start } }] } })
    : await getActivePolicy({ organizationId, leaveTypeId, asOfDate: start, tx });

  if (!policy) {
    throw new Error(leavePolicyId ? "TENANT_ACTIVE_LEAVE_POLICY_NOT_FOUND" : "LEAVE_POLICY_NOT_FOUND");
  }
  if (strictAvailableBalance) {
    const rules = policy.eligibilityRules || {};
    if ((Array.isArray(rules.genders) && rules.genders.length && !rules.genders.includes(employee.gender)) ||
        (Array.isArray(rules.employmentTypes) && rules.employmentTypes.length && !rules.employmentTypes.includes(employee.employmentType))) throw new Error("LEAVE_NOT_ELIGIBLE");
    if (start.getUTCFullYear() !== end.getUTCFullYear()) throw new Error("SPLIT_LEAVE_BY_YEAR");
    if (!String(reason || "").trim()) throw new Error("LEAVE_REASON_REQUIRED");
  }
  leaveTypeId = policy.leaveTypeId;

  const calculation = await calculateLeaveRequestDays({
    organizationId, employeeNumber, leaveTypeId, leavePolicyId: policy.id, startDate: start, endDate: end, policy, tx,
  });
  const units = calculation.requestedUnits;
  if (units <= 0) throw new Error("LEAVE_PERIOD_HAS_NO_APPLICABLE_DAYS");

  const requestRules = policy.requestRules && typeof policy.requestRules === "object" ? policy.requestRules : {};
  // Resolve from the persisted tenant identity, never an employee-provided selector.
  const timingRules = await require("./zermattLeaveRequestTimingService").resolveTimingRulesForTenant(tx, organizationId, policy);
  const calendarDaysNotice = Math.ceil((startOfUtcDay(start) - startOfUtcDay(new Date())) / 86400000);
  require("./zermattLeaveRequestTimingService").assertTimingAllowed(timingRules, calendarDaysNotice);
  if (requestRules.minimumDuration != null && units < Number(requestRules.minimumDuration)) throw new Error("MINIMUM_LEAVE_DURATION_NOT_MET");
  if (requestRules.maximumDuration != null && units > Number(requestRules.maximumDuration)) throw new Error("MAXIMUM_LEAVE_DURATION_EXCEEDED");
  if (requestRules.reasonRequired && !String(reason || "").trim()) throw new Error("LEAVE_REASON_REQUIRED");

  const eligibilityResult = await ensureLeaveEligibility({
    organizationId,
    employee,
    leaveType,
    policy,
  });

  if (
    leaveType.requiresAttachment &&
    !String(
      attachmentUrl || ""
    ).trim()
  ) {
    throw new Error(
      "ATTACHMENT_REQUIRED"
    );
  }

  const overlap =
    await tx.leaveRequest.findFirst({
      where: {
        organizationId,
        employeeId:
          employee.id,
        status: {
          in: [
            "PENDING",
            "APPROVED",
            "ACTIVE",
          ],
        },
        startDate: {
          lte: end,
        },
        endDate: {
          gte: start,
        },
      },
      select: {
        id: true,
      },
    });

  if (overlap) {
    throw new Error(
      "LEAVE_REQUEST_OVERLAP"
    );
  }

  const leaveYear =
    start.getFullYear();

  await tx.$queryRawUnsafe('SELECT id FROM public.leave_balances WHERE "organizationId"=$1 AND "employeeId"=$2 AND "leaveTypeId"=$3 AND "leaveYear"=$4 FOR UPDATE', organizationId, employee.id, leaveTypeId, leaveYear);
  const balance = strictAvailableBalance
    ? await tx.leaveBalance.findUnique({ where: { organizationId_employeeId_leaveTypeId_leaveYear: { organizationId, employeeId: employee.id, leaveTypeId, leaveYear } } })
    : await findOrCreateBalance({ tx, organizationId, employeeId: employee.id, leaveTypeId, leaveYear, entitlementDays: policyEntitlementForService(policy, eligibilityResult) });
  // The balance is shared by leave type/year, including requests under older policy versions.
  const pending = await tx.leaveRequest.aggregate({ where: { organizationId, employeeId: employee.id, leaveTypeId, status: "PENDING", startDate: { gte: new Date(Date.UTC(leaveYear,0,1)), lt: new Date(Date.UTC(leaveYear+1,0,1)) } }, _sum: { requestedUnits: true } });
  const available = balanceAvailable(balance) - decimalToNumber(pending._sum.requestedUnits);

  if (
    (strictAvailableBalance || !policy.allowNegativeBalance) &&
    units > available
  ) {
    const error =
      new Error(
        "INSUFFICIENT_LEAVE_BALANCE"
      );

    error.details = {
      available,
      requestedUnits:
        units,
    };

    throw error;
  }

  if (
    !strictAvailableBalance && policy.allowNegativeBalance &&
    policy.maxNegativeDays !==
      null
  ) {
    const projected =
      available - units;

    if (
      projected <
      -decimalToNumber(
        policy.maxNegativeDays
      )
    ) {
      throw new Error(
        "MAX_NEGATIVE_BALANCE_EXCEEDED"
      );
    }
  }

  return tx.leaveRequest.create({
    data: {
      organizationId,
      employeeId:
        employee.id,
      leaveTypeId,
      leavePolicyId:
        policy.id,
      createdByUserId:
        actorUserId || null,
      startDate:
        start,
      endDate:
        end,
      requestedUnits:
        units,
      reason:
        reason || null,
      attachmentUrl:
        attachmentUrl || null,
      status:
        "PENDING",
    },
    include: {
      employee: {
        select: {
          employeeNumber:
            true,
          firstName:
            true,
          middleName:
            true,
          lastName:
            true,
        },
      },
      leaveType: true,
    },
  });
}

async function calculateLeaveRequestDays({ organizationId, employeeNumber, leaveTypeId, leavePolicyId, startDate, endDate, policy: suppliedPolicy, tx = prisma }) {
  const start = utcDay(startDate), end = utcDay(endDate);
  if (end < start) throw new Error("INVALID_LEAVE_DATES");
  const employee = await tx.employee.findFirst({
    where: { organizationId, employeeNumber },
    select: { id: true, shiftAssignments: { where: { effectiveFrom: { lte: end }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: start } }] }, take: 1, select: { id: true } } },
  });
  if (!employee) throw new Error("EMPLOYEE_NOT_FOUND");
  const policy = suppliedPolicy || (leavePolicyId ? await tx.leavePolicy.findFirst({ where: { id: leavePolicyId, organizationId, status: "ACTIVE", isActive: true } }) : await getActivePolicy({ organizationId, leaveTypeId, asOfDate: start, tx }));
  if (!policy) throw new Error(leavePolicyId ? "TENANT_ACTIVE_LEAVE_POLICY_NOT_FOUND" : "LEAVE_POLICY_NOT_FOUND");
  const holidays = await tx.publicHoliday.findMany({ where: { organizationId, holidayDate: { gte: start, lte: end } }, select: { holidayDate: true } });
  const result = calculateLeaveDays({ startDate: start, endDate: end, policy, publicHolidays: holidays.map(item => item.holidayDate) });
  return { ...result, policyId: policy.id, policyName: policy.name, policyVersion: policy.versionNumber,
    employeeScheduleConfigured: employee.shiftAssignments.length > 0,
    scheduleNote: employee.shiftAssignments.length ? "Assigned shifts define hours only; Monday-Friday is used because no per-day schedule is modeled." : "No dated shift assignment; Monday-Friday is used." };
}

async function reviewLeaveRequest({
  organizationId,
  leaveRequestId,
  reviewerUserId,
  decision,
  reviewNotes,
}) {
  const normalizedDecision =
    String(
      decision || ""
    )
      .trim()
      .toUpperCase();

  if (
    ![
      "APPROVE",
      "REJECT",
    ].includes(
      normalizedDecision
    )
  ) {
    throw new Error(
      "INVALID_REVIEW_DECISION"
    );
  }

  return prisma.$transaction(
    async (tx) => {
      await lockRequestEmployee(tx, organizationId, leaveRequestId);
      const request =
        await tx.leaveRequest.findFirst({
          where: {
            id:
              leaveRequestId,
            organizationId,
          },
          include: {
            leaveType: true,
          },
        });

      if (!request) {
        throw new Error(
          "LEAVE_REQUEST_NOT_FOUND"
        );
      }

      if (
        request.status !==
        "PENDING"
      ) {
        throw new Error(
          "LEAVE_REQUEST_NOT_PENDING"
        );
      }

      if (
        normalizedDecision ===
        "REJECT"
      ) {
        return tx.leaveRequest.update({
          where: {
            id:
              request.id,
          },
          data: {
            status:
              "REJECTED",
            reviewedByUserId:
              reviewerUserId,
            reviewedAt:
              new Date(),
            reviewNotes:
              reviewNotes || null,
          },
        });
      }

      const policy =
        request.leavePolicyId
          ? await tx.leavePolicy.findFirst({
              where: { id: request.leavePolicyId, organizationId },
            })
          : await tx.leavePolicy.findFirst({
              where: {
                organizationId,
                leaveTypeId: request.leaveTypeId,
                status: "ACTIVE",
                isActive: true,
                effectiveFrom: { lte: request.startDate },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: request.startDate } }],
              },
              orderBy: { effectiveFrom: "desc" },
            });

      if (!policy) {
        throw new Error(
          "LEAVE_POLICY_NOT_FOUND"
        );
      }

      const leaveYear =
        request.startDate
          .getFullYear();

      const balance =
        await findOrCreateBalance({
          tx,
          organizationId,
          employeeId:
            request.employeeId,
          leaveTypeId:
            request.leaveTypeId,
          leaveYear,
          entitlementDays:
            decimalToNumber(
              policy.entitlementDays
            ),
        });

      const available =
        balanceAvailable(balance);

      const units =
        decimalToNumber(
          request.requestedUnits
        );

      if (
        !policy.allowNegativeBalance &&
        units > available
      ) {
        throw new Error(
          "INSUFFICIENT_LEAVE_BALANCE"
        );
      }

      const updatedBalance =
        await tx.leaveBalance.update({
          where: {
            id:
              balance.id,
          },
          data: {
            used: {
              increment:
                request.requestedUnits,
            },
          },
        });

      const updatedRequest =
        await tx.leaveRequest.update({
          where: {
            id:
              request.id,
          },
          data: {
            status:
              "APPROVED",
            reviewedByUserId:
              reviewerUserId,
            reviewedAt:
              new Date(),
            reviewNotes:
              reviewNotes || null,
          },
        });

      return {
        request:
          updatedRequest,
        balance:
          updatedBalance,
      };
    }
  );
}

async function cancelLeaveRequest({
  organizationId,
  leaveRequestId,
  cancellationReason,
  actorUserId,
  locationIds,
  zermatt = false,
}) {
  return prisma.$transaction(
    async (tx) => {
      if (zermatt) await lockLeaveReturnPayroll(tx, organizationId);
      await lockRequestEmployee(tx, organizationId, leaveRequestId);
      const request =
        await tx.leaveRequest.findFirst({
          where: {
            id:
              leaveRequestId,
            organizationId,
            ...(locationIds !== undefined ? { employee: { locationId: { in: locationIds } } } : {}),
          },
          include: { employee: { select: { status: true } } },
        });

      if (!request) {
        throw new Error(
          "LEAVE_REQUEST_NOT_FOUND"
        );
      }

      if (
        request.status ===
        "CANCELLED"
      ) {
        throw new Error(
          "LEAVE_REQUEST_ALREADY_CANCELLED"
        );
      }

      const activeCancellation = zermatt && request.status === "ACTIVE";
      if (!["PENDING", "APPROVED"].includes(request.status) && !activeCancellation) {
        throw new Error("LEAVE_REQUEST_NOT_CANCELLABLE");
      }
      const reason = String(cancellationReason || "").trim();
      if (zermatt && !reason) throw new Error("LEAVE_CANCELLATION_REASON_REQUIRED");
      if (activeCancellation && (
        request.employee.status !== "LEAVE" || !["ACTIVE", "PROBATION"].includes(request.preLeaveStatus)
      )) throw new Error("EMPLOYEE_STATUS_CHANGED_DURING_LEAVE");

      if (request.status === "APPROVED" || activeCancellation) {
        const leaveYear =
          request.startDate
            .getUTCFullYear();

        const balance =
          await tx.leaveBalance.findUnique({
            where: {
              organizationId_employeeId_leaveTypeId_leaveYear:
                {
                  organizationId,
                  employeeId:
                    request.employeeId,
                  leaveTypeId:
                    request.leaveTypeId,
                  leaveYear,
                },
            },
          });

        if (!balance) {
          throw new Error(
            "LEAVE_BALANCE_NOT_FOUND"
          );
        }

        const used =
          decimalToNumber(
            balance.used
          );

        const units =
          decimalToNumber(
            request.requestedUnits
          );

        if (used < units) {
          throw new Error(
            "LEAVE_BALANCE_INTEGRITY_ERROR"
          );
        }

        await tx.leaveBalance.update({
          where: {
            id:
              balance.id,
          },
          data: {
            used: {
              decrement:
                request.requestedUnits,
            },
          },
        });
      }

      if (activeCancellation) {
        await tx.employee.update({ where: { id: request.employeeId }, data: { status: request.preLeaveStatus } });
      }
      if (zermatt) {
        await tx.organizationAudit.create({ data: {
          organizationId, actorUserId, entityType: "LeaveRequest", entityId: request.id,
          action: "LEAVE_CANCELLED", reason,
          previousValue: { status: request.status, employeeStatus: request.employee.status },
          newValue: { status: "CANCELLED", employeeStatus: activeCancellation ? request.preLeaveStatus : request.employee.status },
        } });
      }
      return tx.leaveRequest.update({
        where: {
          id:
            request.id,
        },
        data: {
          status:
            "CANCELLED",
          cancelledAt:
            new Date(),
          cancellationReason:
            reason || null,
          cancelledByUserId: actorUserId || null,
        },
      });
    }
  );
}

async function getEmployeeBalances({
  organizationId,
  employeeNumber,
  leaveYear,
}) {
  const employee =
    await prisma.employee.findFirst({
      where: {
        organizationId,
        employeeNumber,
      },
      select: {
        id: true,
        employeeNumber:
          true,
        firstName: true,
        middleName: true,
        lastName: true,
      },
    });

  if (!employee) {
    return null;
  }

  const balances =
    await prisma.leaveBalance.findMany({
      where: {
        organizationId,
        employeeId:
          employee.id,
        ...(leaveYear
          ? {
              leaveYear:
                Number(
                  leaveYear
                ),
            }
          : {}),
      },
      include: {
        leaveType: true,
      },
      orderBy: [
        {
          leaveYear:
            "desc",
        },
        {
          leaveType: {
            name:
              "asc",
          },
        },
      ],
    });

  return {
    employee: {
      employeeNumber:
        employee.employeeNumber,
      name: [
        employee.firstName,
        employee.middleName,
        employee.lastName,
      ]
        .filter(Boolean)
        .join(" "),
    },
    balances:
      balances.map(
        (balance) => ({
          ...balance,
          available:
            balanceAvailable(
              balance
            ),
        })
      ),
  };
}


function parseLifecycleDate(value, code) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) throw new Error(code);
  return date;
}

function startOfUtcDay(value) {
  const date = new Date(value);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

async function commenceLeave({
  organizationId,
  leaveRequestId,
  actorUserId,
  effectiveDate,
  zermatt = false,
  locationIds,
}) {
  const commencementDate = parseLifecycleDate(effectiveDate, "INVALID_COMMENCEMENT_DATE");

  return prisma.$transaction(async tx => {
    if (zermatt) await lockLeaveReturnPayroll(tx, organizationId);
    await lockRequestEmployee(tx, organizationId, leaveRequestId);
    const request = await loadLifecycleRequest(tx, organizationId, leaveRequestId, locationIds);
    return commenceLockedLeave(tx, { organizationId, request, actorUserId, commencementDate });
  });
}

function loadLifecycleRequest(tx, organizationId, leaveRequestId, locationIds) {
  return tx.leaveRequest.findFirst({
    where: {
      id: leaveRequestId, organizationId,
      ...(locationIds !== undefined ? { employee: { locationId: { in: locationIds } } } : {}),
    },
    include: {
      employee: { include: {
        employmentEpisodes: { where: { endDate: null }, orderBy: { sequenceNumber: "desc" }, take: 1 },
      } },
      leavePolicy: true,
    },
  });
}

async function commenceLockedLeave(tx, { organizationId, request, actorUserId, commencementDate }) {
  if (!request) throw new Error("LEAVE_REQUEST_NOT_FOUND");
  if (request.status === "ACTIVE" || request.commencedAt) throw new Error("LEAVE_ALREADY_COMMENCED");
  if (request.status !== "APPROVED") throw new Error("LEAVE_NOT_APPROVED");
  const lifecycleRules = request.leavePolicy?.lifecycleRules || {};
  if (startOfUtcDay(commencementDate) < startOfUtcDay(request.startDate) && !lifecycleRules.allowEarlyCommencement) {
    throw new Error("LEAVE_COMMENCEMENT_TOO_EARLY");
  }
  if (!request.employee.employmentEpisodes.length) throw new Error("CURRENT_EMPLOYMENT_EPISODE_NOT_FOUND");
  if (!["ACTIVE", "PROBATION"].includes(request.employee.status)) {
    throw new Error("EMPLOYEE_STATUS_NOT_ELIGIBLE_FOR_LEAVE");
  }

  const competingLeave = await tx.leaveRequest.findFirst({
    where: {
      organizationId,
      employeeId: request.employeeId,
      status: "ACTIVE",
      id: { not: request.id },
    },
    select: { id: true },
  });
  if (competingLeave) throw new Error("EMPLOYEE_ALREADY_ON_ACTIVE_LEAVE");

  const activation = await tx.leaveRequest.updateMany({
    where: { id: request.id, organizationId, status: "APPROVED", commencedAt: null },
    data: {
      status: "ACTIVE",
      commencedAt: new Date(),
      commencementDate,
      commencedByUserId: actorUserId,
      preLeaveStatus: request.employee.status,
    },
  });
  if (activation.count !== 1) throw new Error("LEAVE_ALREADY_COMMENCED");

  await tx.employee.update({
    where: { id: request.employeeId },
    data: { status: "LEAVE" },
  });

  const updated = await tx.leaveRequest.findUnique({
    where: { id: request.id },
    include: { employee: true, leaveType: true },
  });

  await tx.employeeLifecycleEvent.create({
    data: {
      organizationId,
      employeeId: request.employeeId,
      eventType: "LEAVE_COMMENCED",
      effectiveDate: commencementDate,
      previousStatus: request.employee.status,
      newStatus: "LEAVE",
      reason: actorUserId ? "Approved leave commenced" : "Approved leave commenced automatically",
      notes: "Leave request " + request.id,
      performedByUserId: actorUserId,
    },
  });

  return updated;
}

async function returnFromLeave({
  organizationId,
  leaveRequestId,
  actorUserId,
  returnDate,
  notes,
  returnDocumentationUrl,
  fitnessCertificateUrl,
  zermatt = false,
  locationIds,
}) {
  if (zermatt && !returnDate) throw new Error("INVALID_RETURN_DATE");
  const actualReturnDate = parseLifecycleDate(returnDate, "INVALID_RETURN_DATE");
  if (zermatt && startOfUtcDay(actualReturnDate) > utcDay(lagosToday())) throw new Error("RETURN_DATE_IN_FUTURE");

  return prisma.$transaction(async (tx) => {
    if (zermatt) await lockLeaveReturnPayroll(tx, organizationId);
    await lockRequestEmployee(tx, organizationId, leaveRequestId);
    let request = await loadLifecycleRequest(tx, organizationId, leaveRequestId, locationIds);
    // A late confirmation for an older approved leave must preserve today's employee status.
    const historical = zermatt && request?.status === "APPROVED" &&
      startOfUtcDay(request.endDate) < utcDay(lagosToday()) &&
      !["ACTIVE", "PROBATION"].includes(request.employee.status);
    if (!historical && zermatt && request?.status === "APPROVED") {
      const commencementDate = startOfUtcDay(request.startDate);
      if (startOfUtcDay(actualReturnDate) < commencementDate) throw new Error("RETURN_BEFORE_COMMENCEMENT");
      await commenceLockedLeave(tx, { organizationId, request, actorUserId, commencementDate });
      request = await loadLifecycleRequest(tx, organizationId, leaveRequestId, locationIds);
    }
    if (!request) throw new Error("LEAVE_REQUEST_NOT_FOUND");
    if (request.status === "COMPLETED" || request.returnedAt) throw new Error("LEAVE_ALREADY_RETURNED");
    if (!historical && (request.status !== "ACTIVE" || !request.commencementDate)) throw new Error("LEAVE_NOT_ACTIVE");
    const commencementDate = historical ? request.startDate : request.commencementDate;
    const lifecycleRules = request.leavePolicy?.lifecycleRules || {};
    if (startOfUtcDay(actualReturnDate) < startOfUtcDay(commencementDate)) throw new Error("RETURN_BEFORE_COMMENCEMENT");
    if (startOfUtcDay(actualReturnDate) < startOfUtcDay(request.endDate) && lifecycleRules.allowEarlyReturn === false) throw new Error("EARLY_RETURN_NOT_ALLOWED");
    if (lifecycleRules.returnDocumentationRequired && !String(returnDocumentationUrl || "").trim()) throw new Error("RETURN_DOCUMENTATION_REQUIRED");
    if (lifecycleRules.fitnessCertificateRequired && !String(fitnessCertificateUrl || "").trim()) throw new Error("FITNESS_CERTIFICATE_REQUIRED");
    if (!historical) {
      if (!request.employee.employmentEpisodes.length) throw new Error("CURRENT_EMPLOYMENT_EPISODE_NOT_FOUND");
      if (request.employee.status !== "LEAVE") throw new Error("EMPLOYEE_STATUS_CHANGED_DURING_LEAVE");
      if (!["ACTIVE", "PROBATION"].includes(request.preLeaveStatus)) throw new Error("INVALID_PRE_LEAVE_STATUS");
    }

    const restoredStatus = historical ? request.employee.status : request.preLeaveStatus;
    const completion = await tx.leaveRequest.updateMany({
      where: { id: request.id, organizationId, status: historical ? "APPROVED" : "ACTIVE", returnedAt: null },
      data: {
        status: "COMPLETED",
        ...(historical ? { commencementDate, commencedAt: new Date(), commencedByUserId: actorUserId } : {}),
        returnedAt: new Date(),
        actualReturnDate,
        returnedByUserId: actorUserId,
        returnDocumentationUrl: returnDocumentationUrl || null,
        fitnessCertificateUrl: fitnessCertificateUrl || null,
      },
    });
    if (completion.count !== 1) throw new Error("LEAVE_ALREADY_RETURNED");

    if (!historical) {
      await tx.employee.update({
        where: { id: request.employeeId },
        data: { status: restoredStatus },
      });
    }

    const updated = await tx.leaveRequest.findUnique({
      where: { id: request.id },
      include: { employee: true, leaveType: true },
    });

    await tx.employeeLifecycleEvent.create({
      data: {
        organizationId,
        employeeId: request.employeeId,
        eventType: "RETURNED_FROM_LEAVE",
        effectiveDate: actualReturnDate,
        previousStatus: request.employee.status,
        newStatus: restoredStatus,
        reason: historical ? "Historical leave return confirmed" : "Employee returned from leave",
        notes: "Leave request " + request.id + (notes ? ": " + notes : ""),
        performedByUserId: actorUserId,
      },
    });

    return updated;
  });
}

async function getLeaveRequests({
  organizationId,
  status,
  leaveYear = null,
  approvedStartBy,
  locationId = null,
  locationIds,
}) {
  const hasYear = leaveYear !== null && leaveYear !== undefined && String(leaveYear).trim() !== "";
  const normalizedYear = hasYear ? Number(leaveYear) : null;
  if (hasYear && (!Number.isInteger(normalizedYear) || normalizedYear < 2000 || normalizedYear > 2200)) {
    throw Object.assign(new Error("INVALID_LEAVE_YEAR"), { statusCode: 400 });
  }
  const yearStart = Number.isInteger(normalizedYear)
    ? new Date(Date.UTC(normalizedYear, 0, 1))
    : null;
  const nextYearStart = Number.isInteger(normalizedYear)
    ? new Date(Date.UTC(normalizedYear + 1, 0, 1))
    : null;

  return prisma.leaveRequest.findMany({
    where: {
      organizationId,
      ...(approvedStartBy
        ? { OR: [{ status: "ACTIVE" }, { status: "APPROVED", startDate: { lte: approvedStartBy } }] }
        : status ? { status } : {}),
      ...(yearStart && nextYearStart
        ? {
            startDate: { lt: nextYearStart },
            endDate: { gte: yearStart },
          }
        : {}),
      ...(locationId
        ? { employee: { is: { locationId } } }
        : {}),
      ...(locationIds !== undefined
        ? { AND: [{ employee: { is: { locationId: { in: locationIds } } } }] }
        : {}),
    },
    include: {
      employee: {
        select: {
          id: true,
          employeeNumber: true,
          employmentType: true,
          firstName: true,
          middleName: true,
          lastName: true,
          status: true,
          department: { select: { name: true } },
          costCentre: { select: { code: true, name: true } },
          location: { select: { name: true } },
        },
      },
      leaveType: true,
      leavePolicy: true,
    },
    orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
  });
}

async function getLeaveConsistency({ organizationId }) {
  const [leaveEmployees, activeRequests] = await Promise.all([
    prisma.employee.findMany({
      where: { organizationId, status: "LEAVE" },
      select: { id: true, employeeNumber: true, firstName: true, lastName: true, status: true },
    }),
    prisma.leaveRequest.findMany({
      where: { organizationId, status: "ACTIVE" },
      select: {
        id: true,
        employeeId: true,
        employee: { select: { employeeNumber: true, firstName: true, lastName: true, status: true } },
      },
    }),
  ]);
  const activeEmployeeIds = new Set(activeRequests.map((item) => item.employeeId));
  return {
    employeeOnLeaveWithoutActiveRequest: leaveEmployees.filter((employee) => !activeEmployeeIds.has(employee.id)),
    activeRequestWithoutLeaveStatus: activeRequests.filter((request) => request.employee.status !== "LEAVE"),
  };
}

module.exports = {
  decimalToNumber,
  balanceAvailable,
  policyEntitlementForService,
  getActivePolicy,
  calculateLeaveRequestDays,
  findOrCreateBalance,
  recordManualLeaveUsage,
  submitLeaveRequest,
  reviewLeaveRequest,
  cancelLeaveRequest,
  commenceLeave,
  returnFromLeave,
  getLeaveRequests,
  getLeaveConsistency,
  getEmployeeBalances,
};


