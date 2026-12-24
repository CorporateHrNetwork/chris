function serializeExitRegisterProcess(process) {
  const employee = process.employee || {};
  const rehire = employee.lifecycleEvents?.find(event =>
    new Date(event.createdAt) > new Date(process.completedAt) &&
    new Date(event.effectiveDate) >= new Date(process.lastWorkingDay)
  );
  const canRehire = !rehire && ["RESIGNED","TERMINATED","RETIRED","INACTIVE"].includes(employee.status)
    && employee.status === process.targetStatus && Boolean(employee.exitDate)
    && +new Date(employee.exitDate) === +new Date(process.lastWorkingDay);
  return {
    exitStatus: process.targetStatus,
    rehiredOn: rehire?.effectiveDate || null,
    canRehire,
    employeeId: employee.id,
    employeeNumber: employee.employeeNumber,
    firstName: employee.firstName,
    middleName: employee.middleName,
    lastName: employee.lastName,
    status: employee.status,
    exitDate: employee.exitDate,
    department: employee.department,
    designation: employee.designation,
    location: employee.location,
    exitProcess: {
      id: process.id,
      status: process.status,
      exitType: process.exitType,
      terminationReasonClass: process.terminationReasonClass,
      reason: process.reason,
      effectiveDate: process.lastWorkingDay,
      completedAt: process.completedAt,
      financialStatus: process.financialStatus,
      finalClosureAt: process.finalClosureAt,
      settlement: process.settlement || null,
    },
  };
}

async function getExitRegister(prisma, organizationId) {
  if (!organizationId) throw new Error("organizationId is required");

  // A completed exit process is the authoritative historical record.
  // Do not depend on the employee's current status: legacy status drift or a
  // later rehire must never make a completed exit disappear from the register.
  const processes = await prisma.employeeExitProcess.findMany({
    where: {
      organizationId,
      status: "COMPLETED",
      completedAt: { not: null },
      cancelledAt: null,
    },
    select: {
      id: true,
      status: true,
      exitType: true,
      targetStatus: true,
      terminationReasonClass: true,
      reason: true,
      lastWorkingDay: true,
      completedAt: true,
      financialStatus: true,
      finalClosureAt: true,
      employee: {
        select: {
          id: true,
          employeeNumber: true,
          firstName: true,
          middleName: true,
          lastName: true,
          status: true,
          exitDate: true,
          lifecycleEvents: {
            where: { organizationId, eventType: "REHIRED" },
            select: { effectiveDate: true, createdAt: true },
            orderBy: { createdAt: "asc" },
          },
          department: { select: { id: true, name: true } },
          designation: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
        },
      },
      settlement: {
        select: {
          id: true,
          status: true,
          currency: true,
          netSettlement: true,
          amountPaid: true,
        },
      },
    },
    orderBy: [{ completedAt: "desc" }, { lastWorkingDay: "desc" }],
  });

  return processes.map(serializeExitRegisterProcess);
}

module.exports = {
  getExitRegister,
  serializeExitRegisterProcess,
  // Backward-compatible alias for existing focused tests/imports.
  serializeExitRegisterEmployee: serializeExitRegisterProcess,
};
