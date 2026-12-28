const { hasHeadHrRole, isBranchHr, assertEmployeeNumberAccess } = require("./zermattHrFinancialAccessService");
const { defaultSeparationSignature, recordSignature, readSignature, getLetterPrefill } = require("./separationLetterApprovalService");
const ENTITY = "AdditionalExitLetter";
const KINDS = ["resignation-acceptance", "pension-non-indebtedness"];
const SUBMITTED = "SUBMITTED_FOR_HEAD_HR", APPROVED = "APPROVED_FOR_ISSUANCE";
const day = value => value ? new Date(value).toISOString().slice(0, 10) : "";
const clean = value => typeof value === "string" ? value.trim() : "";
const amount = value => Number.isFinite(Number(value)) ? Number(value) : 0;
function fail(message, statusCode = 400) { throw Object.assign(new Error(message), { statusCode }); }
function getRole(req) {
  if (hasHeadHrRole(req)) return "HEAD_HR";
  if (isBranchHr(req)) return "BRANCH_HR";
  fail("Only authorized HR officers can access exit letters.", 403);
}
function entityId(id, kind) { if (!KINDS.includes(kind)) fail("Unknown letter type.", 404); return id + ":" + kind; }
function pronouns(gender) {
  return gender === "MALE" ? { possessive: "his", object: "him" } : gender === "FEMALE" ? { possessive: "her", object: "her" } : { possessive: "their", object: "them" };
}
function dateLabel(value) {
  return value ? new Date(value + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";
}
function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && day(value) === value;
}
function defaults(record, signatory) {
  return { issueDate: day(new Date()), resignationDate: record.noticeDate || "",
    terms: "Your final employment entitlements and any applicable deductions will be determined in accordance with your employment terms.",
    handover: "You are required to complete the necessary handover and clearance procedures and return all Company property in your possession to the Branch HR & Admin Office.",
    appreciation: "The Company appreciates your contributions during your period of employment and wishes you success in your future endeavours.",
    closing: "Kindly accord " + pronouns(record.gender).object + " the necessary assistance.",
    signatory: signatory?.name || "", title: "Head of HR & Admin" };
}
function mergeDraft(record, kind, input, signatory) {
  const draft = defaults(record, signatory);
  const allowed = kind === "resignation-acceptance" ? ["issueDate", "resignationDate", "terms", "handover", "appreciation"] : ["issueDate", "closing"];
  for (const key of allowed) {
    if (input?.[key] !== undefined) draft[key] = clean(input[key]);
    if (!draft[key] || draft[key].length > 1500) fail("Complete " + key + " using no more than 1,500 characters.");
  }
  if (!validDate(draft.issueDate) || (kind === "resignation-acceptance" && !validDate(draft.resignationDate))) fail("Enter valid letter and resignation dates.");
  if (kind === "resignation-acceptance" && draft.resignationDate > record.exitDate) fail("Resignation date cannot follow the exit date.");
  if (!draft.signatory) fail("An authorized Head HR signatory must be available.", 409);
  return draft;
}
function letterContent(record, kind, draft) {
  const p = pronouns(record.gender);
  if (kind === "resignation-acceptance") return {
    heading: "Acceptance of Resignation", recipient: [record.employeeName, "Employee No.: " + record.employeeNumber, "Designation: " + record.designation],
    greeting: "Dear " + record.firstName + ",", paragraphs: [
      "We acknowledge receipt of your letter of resignation dated " + dateLabel(draft.resignationDate) + " and hereby formally accept your resignation from the employment of Zermatt Liquor Limited, effective " + dateLabel(record.exitDate) + ".",
      draft.terms, draft.handover, draft.appreciation
    ], details: [], closing: "", salutation: ""
  };
  return {
    heading: "Letter of Non-Indebtedness in Respect of Pension Contributions – " + record.employeeName,
    recipient: ["The Managing Director", record.pfa], greeting: "Dear Sir/Madam,",
    paragraphs: [
      "This is to formally confirm that " + record.employeeName + ", formerly employed by Zermatt Liquor Limited, was in the service of the Company from " + dateLabel(record.startDate) + " to " + dateLabel(record.exitDate) + ".",
      "We hereby confirm that all applicable employee and employer pension contributions due in respect of the above-named employee during " + p.possessive + " period of employment, up to the effective date of separation, have been fully remitted to " + p.possessive + " Retirement Savings Account (RSA) through the designated Pension Fund Administrator.",
      "Accordingly, Zermatt Liquor Limited has no outstanding pension contribution liability in respect of the above-named employee for the stated period of employment.",
      "This letter is issued at the request of the former employee to facilitate the processing of " + p.possessive + " pension claims."
    ],
    details: [["Employee Name", record.employeeName], ["Employee Number", record.employeeNumber], ["Pension Fund Administrator", record.pfa], ["Retirement Savings Account PIN", record.rsaPin], ["Employment Commencement Date", dateLabel(record.startDate)], ["Effective Exit Date", dateLabel(record.exitDate)]],
    closing: draft.closing, salutation: "Yours faithfully,"
  };
}
async function readRecord(db, req, id, kind, lock = false) {
  entityId(id, kind);
  const role = getRole(req), { organizationId } = req.auth;
  if (lock) await db.$queryRawUnsafe('SELECT id FROM employee_exit_processes WHERE "organizationId"=$1 AND id=$2 FOR UPDATE', organizationId, id);
  const exit = await db.employeeExitProcess.findFirst({
    where: { organizationId, id, status: "COMPLETED", cancelledAt: null, ...(kind === "resignation-acceptance" ? { exitType: "RESIGNATION" } : {}) },
    select: { id: true, exitType: true, employeeId: true, lastWorkingDay: true, noticeDate: true, terminationAuthorityUserId: true,
      employee: { select: { employeeNumber: true, firstName: true, middleName: true, lastName: true, gender: true,
        hireDate: true, designation: { select: { name: true } }, location: { select: { name: true } },
        onboardings: { orderBy: { updatedAt: "desc" }, take: 1, select: { sectionData: true } } } } }
  });
  if (!exit) fail("A completed eligible exit record is required.", 404);
  const e = exit.employee;
  if (role !== "HEAD_HR") await assertEmployeeNumberAccess({ req, employeeNumber: e.employeeNumber, prismaClient: db });
  const exitDate = day(exit.lastWorkingDay);
  const beginning = new Date(exitDate + "T00:00:00Z"), end = new Date(beginning.getTime() + 86400000);
  const episode = await db.employeeEmploymentEpisode.findFirst({
    where: { organizationId, employeeId: exit.employeeId, endDate: { gte: beginning, lt: end } },
    orderBy: { sequenceNumber: "desc" }, select: { startDate: true, endLocation: { select: { name: true } }, endDesignation: { select: { name: true } } }
  });
  const section = e.onboardings?.[0]?.sectionData || {};
  const statutory = section["statutory-details"] || section.statutoryDetails || {};
  const record = { employeeNumber: e.employeeNumber, employeeName: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(" "),
    firstName: e.firstName, gender: e.gender, branch: episode?.endLocation?.name || e.location?.name || "",
    designation: episode?.endDesignation?.name || e.designation?.name || "", startDate: day(episode?.startDate),
    exitDate, noticeDate: day(exit.noticeDate), pfa: clean(statutory.pensionPfa), rsaPin: clean(statutory.pensionPin) };
  const signatories = await getLetterPrefill(db, req, exit);
  const signatory = signatories.defaultSignatory;
  let payroll = null;
  if (kind === "pension-non-indebtedness") {
    const rows = record.startDate ? await db.$queryRawUnsafe(
      `SELECT to_char(p."periodStart", 'YYYY-MM') AS "periodCode", r.id AS "runId",
        l.details #>> '{statutory,employeePension}' AS "employeePension",
        l.details #>> '{statutory,employerPension}' AS "employerPension"
       FROM payroll_run_lines l JOIN payroll_runs r ON r.id=l."runId" AND r."organizationId"=l."organizationId"
       JOIN payroll_periods p ON p.id=r."periodId" AND p."organizationId"=r."organizationId"
       WHERE l."organizationId"=$1 AND l."employeeId"=$2 AND r.status='APPROVED' AND r."archivedAt" IS NULL AND p."archivedAt" IS NULL
         AND p."periodStart"::date <= $4::date AND p."periodEnd"::date >= $3::date
       ORDER BY p."periodStart", r.id`, organizationId, exit.employeeId, record.startDate, record.exitDate) : [];
    const positive = rows.filter(r => amount(r.employeePension) > 0 || amount(r.employerPension) > 0);
    const periods = new Set(positive.map(r => r.periodCode));
    payroll = { periods: [...periods], employeeTotal: positive.reduce((sum, r) => sum + amount(r.employeePension), 0),
      employerTotal: positive.reduce((sum, r) => sum + amount(r.employerPension), 0),
      runIds: positive.map(r => r.runId), duplicatePeriods: periods.size !== positive.length,
      source: "Approved payroll deductions and employer contribution records — not proof of bank remittance" };
  }
  return { exit, record, role, signatory, payroll };
}
async function latest(db, organizationId, id, kind) {
  return db.organizationAudit.findFirst({ where: { organizationId, entityType: ENTITY, entityId: entityId(id, kind), action: { in: [SUBMITTED, APPROVED] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true, action: true, newValue: true, createdAt: true } });
}
function payrollIdentity(p) { return p ? [p.periods, p.employeeTotal, p.employerTotal, p.runIds, p.duplicatePeriods] : null; }
function statusFor(data, event, kind) {
  if (!event) return "DRAFT";
  const old = event.newValue?.record;
  if (!old || old.exitDate !== data.record.exitDate || (kind === "pension-non-indebtedness" &&
    (old.startDate !== data.record.startDate || old.pfa !== data.record.pfa || old.rsaPin !== data.record.rsaPin ||
      JSON.stringify(payrollIdentity(event.newValue.payroll)) !== JSON.stringify(payrollIdentity(data.payroll))))) return "OUTDATED";
  return event.action === APPROVED ? "APPROVED" : "PENDING";
}
async function view(db, req, id, kind, data, event) {
  const status = statusFor(data, event, kind), current = ["PENDING", "APPROVED"].includes(status);
  const saved = current ? event.newValue : null;
  const cfg = status !== "APPROVED" ? await defaultSeparationSignature(db, req, data.exit, true) : null;
  return { kind, status, revision: event?.id || null, canApprove: data.role === "HEAD_HR", record: saved?.record || data.record,
    payroll: data.payroll, draft: saved?.draft || defaults(data.record, data.signatory),
    letter: saved?.letter || null, approvedAt: status === "APPROVED" ? event.createdAt : null,
    hasDefaultSignature: Boolean(cfg && cfg.name === data.signatory?.name),
    signatureImage: status === "APPROVED" ? await readSignature(db, req.auth.organizationId, id, saved.signatureId) : null };
}
async function getLetter(db, req, id, kind) {
  const data = await readRecord(db, req, id, kind);
  return view(db, req, id, kind, data, await latest(db, req.auth.organizationId, id, kind));
}
async function changeLetter(db, req, id, kind, input, approveExisting, signatureFile) {
  const role = getRole(req);
  if ((approveExisting || signatureFile) && role !== "HEAD_HR") fail("Only Head HR can approve or sign exit letters.", 403);
  if (input?.confirmed !== true) fail("Confirm the reviewed letter before continuing.");
  return db.$transaction(async tx => {
    const data = await readRecord(tx, req, id, kind, true);
    const event = await latest(tx, req.auth.organizationId, id, kind), status = statusFor(data, event, kind);
    if (approveExisting ? status !== "PENDING" || event.id !== input.revision : !["DRAFT", "OUTDATED"].includes(status) || (event?.id || null) !== (input.revision || null)) fail("The letter has changed. Refresh before continuing.", 409);
    const draft = mergeDraft(data.record, kind, input.draft || event?.newValue?.draft, data.signatory);
    const approved = role === "HEAD_HR";
    const { record, payroll } = data;
    let attestation = null;
    if (kind === "pension-non-indebtedness") {
      if (!record.startDate || !record.pfa || !record.rsaPin) fail("The recorded employment episode, PFA and RSA PIN are required.", 409);
      if (!payroll?.periods.length || payroll.duplicatePeriods || payroll.employeeTotal <= 0 || payroll.employerTotal <= 0) fail("Review approved payroll pension contributions before preparing the letter; positive employee and employer contributions and unambiguous payroll periods are required.", 409);
      if (approved) {
        const reference = clean(input.remittanceReference);
        if (input.remittanceConfirmed !== true || !reference || reference.length > 1000) fail("Confirm full remittance through exit and record the Accounts/PFA confirmation reference before approving this letter.", 409);
        attestation = { confirmedBy: req.auth.userId, confirmedAt: new Date().toISOString(), reference, scope: "All applicable contributions through completed exit, including periods not covered by payroll records" };
      }
    }
    let signatureId = null;
    if (approved) {
      if (data.signatory?.id !== req.auth.userId) fail("Approval requires your own authorized Head HR signatory.", 403);
      const configured = !signatureFile && input.useDefaultSignature !== false ? await defaultSeparationSignature(tx, req, data.exit, true) : null;
      const file = signatureFile || (configured?.name === draft.signatory && configured.file);
      if (!file) fail("Attach the saved Head HR signature or upload your signature before issuing the letter.", 409);
      signatureId = await recordSignature(tx, req.auth.organizationId, id, file);
    }
    const saved = await tx.organizationAudit.create({ data: { organizationId: req.auth.organizationId, actorUserId: req.auth.userId,
      entityType: ENTITY, entityId: entityId(id, kind), action: approved ? APPROVED : SUBMITTED,
      newValue: { kind, exitProcessId: id, record, draft, letter: letterContent(record, kind, draft), payroll, attestation, signatureId,
        submittedBy: event?.newValue?.submittedBy || req.auth.userId, ...(approved ? { approvedBy: req.auth.userId } : {}) } } });
    return view(tx, req, id, kind, data, saved);
  });
}
async function pendingLetters(db, req) {
  if (!hasHeadHrRole(req)) return { visible: false, rows: [] };
  const rows = await db.$queryRawUnsafe(
    `SELECT x.id AS "exitId", a."newValue"->>'kind' AS kind, e."employeeNumber",
      concat_ws(' ', e."firstName", e."middleName", e."lastName") AS "employeeName", a."createdAt" AS "submittedAt"
      FROM (SELECT DISTINCT ON ("entityId") "entityId", "newValue", action, "createdAt"
        FROM organization_audits WHERE "organizationId"=$1 AND "entityType"='AdditionalExitLetter'
        AND action IN ('SUBMITTED_FOR_HEAD_HR','APPROVED_FOR_ISSUANCE') ORDER BY "entityId","createdAt" DESC,id DESC) a
      JOIN employee_exit_processes x ON x.id=a."newValue"->>'exitProcessId' AND x."organizationId"=$1
      JOIN employees e ON e.id=x."employeeId" AND e."organizationId"=$1
      WHERE a.action='SUBMITTED_FOR_HEAD_HR' AND x.status='COMPLETED' AND x."cancelledAt" IS NULL
      AND a."newValue"->>'kind' IN ('resignation-acceptance','pension-non-indebtedness')
      AND (a."newValue"#>>'{record,exitDate}')=x."lastWorkingDay"::date::text
      ORDER BY a."createdAt" DESC`, req.auth.organizationId);
  return { visible: true, rows };
}
module.exports = { getLetter, changeLetter, pendingLetters, letterContent, mergeDraft, pronouns, statusFor, entityId };
