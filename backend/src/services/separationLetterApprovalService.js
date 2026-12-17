const {
  hasHeadHrRole,
  isBranchHr,
  assertEmployeeNumberAccess,
} = require("./zermattHrFinancialAccessService");

const entityType = "SeparationLetter";
const actions = { pending: "SUBMITTED_FOR_HEAD_HR", approved: "APPROVED_FOR_ISSUANCE" };
const exitTypes = ["TERMINATION", "JOB_ABANDONMENT"];
const validStatuses = ["IN_PROGRESS", "COMPLETED"];

function fail(message, statusCode) {
  throw Object.assign(new Error(message), { statusCode });
}

function role(req) {
  if (hasHeadHrRole(req)) return "HEAD_HR";
  if (isBranchHr(req)) return "BRANCH_HR";
  return null;
}

async function readExit(db, req, id, lock = false) {
  const { organizationId } = req.auth;
  if (lock) {
    await db.$queryRawUnsafe(
      'SELECT "id" FROM "employee_exit_processes" WHERE "organizationId"=$1 AND "id"=$2 FOR UPDATE',
      organizationId, id
    );
  }
  const exit = await db.employeeExitProcess.findFirst({
    where: { organizationId, id, status: { in: validStatuses }, exitType: { in: exitTypes } },
    select: { id: true, status: true, lastWorkingDay: true, employee: { select: { employeeNumber: true } } },
  });
  if (!exit) fail("Eligible separation record not found.", 404);
  if (role(req) !== "HEAD_HR") {
    await assertEmployeeNumberAccess({ req, employeeNumber: exit.employee.employeeNumber, prismaClient: db });
  }
  return exit;
}

async function latest(db, organizationId, id) {
  return db.organizationAudit.findFirst({
    where: { organizationId, entityType, entityId: id, action: { in: Object.values(actions) } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, action: true, newValue: true, actorUserId: true, createdAt: true },
  });
}

function snapshot(exit, event, userRole) {
  if (!event) return { status: "DRAFT", canApprove: userRole === "HEAD_HR" };
  const sameDate = new Date(exit.lastWorkingDay).toISOString() === event.newValue?.exitDate;
  return {
    status: !sameDate ? "OUTDATED" : event.action === actions.approved ? "APPROVED" : "PENDING",
    canApprove: userRole === "HEAD_HR",
    revision: event.id,
    letter: event.newValue?.letter ?? null,
    approvedAt: sameDate && event.action === actions.approved ? event.createdAt : null,
  };
}

function normalizeLetter(input) {
  const limits = {
    heading: 200, issueDate: 10, reference: 100, cause: 2500, policyReference: 200,
    offerReference: 200, decision: 2500, terms: 2500, signatory: 100, title: 100,
  };
  const optional = new Set(["reference", "terms"]);
  const letter = Object.fromEntries(Object.entries(limits).map(([key, limit]) => {
    const value = typeof input?.[key] === "string" ? input[key].trim() : "";
    if (value.length > limit || (!value && !optional.has(key))) fail("Complete the required letter fields using the permitted lengths.", 400);
    return [key, value];
  }));
  const date = new Date(letter.issueDate + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(letter.issueDate) || Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== letter.issueDate) fail("Enter a valid letter issue date.", 400);
  return letter;
}

async function getSeparationLetter(db, req, id) {
  const userRole = role(req);
  if (!userRole) fail("Only authorized HR officers can access separation letters.", 403);
  const exit = await readExit(db, req, id);
  return snapshot(exit, await latest(db, req.auth.organizationId, id), userRole);
}

async function changeSeparationLetter(db, req, id, input, approveExisting = false) {
  const userRole = role(req);
  if (!userRole || (approveExisting && userRole !== "HEAD_HR")) fail("Only Head HR can approve a separation letter.", 403);
  if (input?.confirmed !== true) fail("Confirm the reviewed separation letter before continuing.", 400);
  const { organizationId, userId } = req.auth;
  return db.$transaction(async tx => {
    const exit = await readExit(tx, req, id, true);
    const event = await latest(tx, organizationId, id);
    const current = snapshot(exit, event, userRole);
    if (approveExisting ? current.status !== "PENDING" || current.revision !== input.revision
      : current.status !== "DRAFT" && current.status !== "OUTDATED") {
      fail("The separation letter has changed. Refresh it before continuing.", 409);
    }

    const letter = approveExisting ? current.letter : normalizeLetter(input.letter);
    const approved = userRole === "HEAD_HR";
    const saved = await tx.organizationAudit.create({
      data: {
        organizationId, actorUserId: userId, entityType, entityId: id,
        createdAt: new Date(),
        action: approved ? actions.approved : actions.pending,
        newValue: {
          exitDate: new Date(exit.lastWorkingDay).toISOString(),
          letter, submittedBy: approveExisting ? event.newValue.submittedBy : userId,
          ...(approved ? { approvedBy: userId } : {}),
          ...(approveExisting ? { submittedRevision: event.id } : {}),
        },
      },
    });
    return snapshot(exit, saved, userRole);
  });
}

async function pendingSeparationLetters(db, req) {
  if (!hasHeadHrRole(req)) return { visible: false, rows: [] };
  const rows = await db.$queryRawUnsafe(
    `SELECT x.id, x.status, e."employeeNumber",
            concat_ws(' ', e."firstName", e."middleName", e."lastName") AS "employeeName",
            a."createdAt" AS "submittedAt"
       FROM employee_exit_processes x
       JOIN employees e ON e."organizationId"=x."organizationId" AND e.id=x."employeeId"
       JOIN LATERAL (
         SELECT action, "createdAt", "newValue" FROM organization_audits
          WHERE "organizationId"=x."organizationId" AND "entityType"='SeparationLetter' AND "entityId"=x.id
            AND action IN ('SUBMITTED_FOR_HEAD_HR','APPROVED_FOR_ISSUANCE')
          ORDER BY "createdAt" DESC, id DESC LIMIT 1
       ) a ON true
      WHERE x."organizationId"=$1 AND x.status IN ('IN_PROGRESS','COMPLETED')
        AND x."exitType" IN ('TERMINATION','JOB_ABANDONMENT')
        AND a.action='SUBMITTED_FOR_HEAD_HR'
        AND (a."newValue"->>'exitDate')::timestamp = x."lastWorkingDay"
      ORDER BY a."createdAt" DESC`,
    req.auth.organizationId
  );
  return { visible: true, rows };
}

module.exports = { getSeparationLetter, changeSeparationLetter, pendingSeparationLetters };
