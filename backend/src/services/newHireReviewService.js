const { createHash } = require("node:crypto");

function reviewScope(auth, canApprove, audit = false) {
  const scope = {
    organizationId: auth.organizationId,
    newHireSubmittedByUserId: { not: null },
    ...(!audit && { newHireApprovedAt: null }),
  };
  if (auth.locationScope !== "ALL_LOCATIONS") {
    scope.locationId = { in: (auth.availableLocations || []).map(location => location.id) };
  }
  if (!canApprove && !audit) {
    scope.newHireSubmittedByUserId = auth.userId;
    if (auth.activeLocationId) {
      scope.locationId = { ...scope.locationId, equals: auth.activeLocationId };
    }
  }
  return scope;
}

const select = {
  id: true,
  employeeNumber: true,
  firstName: true,
  middleName: true,
  lastName: true,
  hireDate: true,
  employmentType: true,
  updatedAt: true,
  department: { select: { name: true } },
  designation: { select: { name: true } },
  location: { select: { name: true } },
};

async function loadReviews(db, auth, canApprove, employeeNumber, audit = false) {
  const employees = await db.employee.findMany({
    where: { ...reviewScope(auth, canApprove, audit), ...(employeeNumber && { employeeNumber }) },
    select: audit ? {
      ...select, createdAt: true, newHireSubmittedByUserId: true,
      newHireApprovedAt: true, newHireApprovedByUserId: true,
    } : select,
    orderBy: { employeeNumber: "asc" },
  });
  if (!employees.length) return [];

  const salaryRows = canApprove || audit ? await db.$queryRawUnsafe(
    `SELECT DISTINCT ON (sr."employeeId") sr.id, sr."employeeId", sr.amount, sr.currency,
            NULLIF(to_jsonb(sr)->>'fullMonthlyGross','') AS "fullMonthlyGross", sr."effectiveFrom"
       FROM "payroll_salary_rates" sr
       JOIN "employees" e ON e.id=sr."employeeId" AND e."organizationId"=sr."organizationId"
      WHERE sr."organizationId"=$1 AND sr."employeeId"=ANY($2::text[]) AND sr.status='ACTIVE'
        AND sr."effectiveFrom" <= e."hireDate"::date
        AND (sr."effectiveTo" IS NULL OR sr."effectiveTo" >= e."hireDate"::date)
      ORDER BY sr."employeeId", sr."effectiveFrom" DESC, sr.id`,
    auth.organizationId,
    employees.map(employee => employee.id)
  ) : [];
  const salaries = new Map(salaryRows.map(row => [row.employeeId, { ...row, amount: Number(row.amount) }]));
  const actorIds = audit ? [...new Set(employees.flatMap(employee =>
    [employee.newHireSubmittedByUserId, employee.newHireApprovedByUserId].filter(Boolean)
  ))] : [];
  const actors = actorIds.length ? await db.user.findMany({
    where: { organizationId: auth.organizationId, id: { in: actorIds } },
    select: { id: true, firstName: true, lastName: true },
  }) : [];
  const actorNames = new Map(actors.map(actor =>
    [actor.id, [actor.firstName, actor.lastName].filter(Boolean).join(" ")]
  ));
  return employees.map(employee => {
    const salary = salaries.get(employee.id) || null;
    if (audit) {
      const { newHireSubmittedByUserId, newHireApprovedByUserId, ...details } = employee;
      return {
        ...details, salary,
        submittedBy: actorNames.get(newHireSubmittedByUserId) || null,
        approvedBy: actorNames.get(newHireApprovedByUserId) || null,
      };
    }
    const revision = salary && createHash("sha256").update(JSON.stringify({ employee, salary })).digest("hex");
    return { ...employee, salary, revision };
  });
}

function listNewHireReviews(db, auth, canApprove, audit = false) {
  return loadReviews(db, auth, canApprove, undefined, audit);
}

function approveNewHireReview(db, auth, employeeNumber, revision) {
  return db.$transaction(async tx => {
    const [row] = await loadReviews(tx, auth, true, employeeNumber);
    if (!row?.hireDate || !row.salary || !row.revision || row.revision !== revision) return false;
    const result = await tx.employee.updateMany({
      where: { ...reviewScope(auth, true), id: row.id, updatedAt: row.updatedAt },
      data: { newHireApprovedAt: new Date(), newHireApprovedByUserId: auth.userId },
    });
    return result.count === 1;
  }, { isolationLevel: "Serializable" });
}

module.exports = { listNewHireReviews, approveNewHireReview };
