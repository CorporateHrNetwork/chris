const { randomUUID } = require("node:crypto");
const {
  hasHeadHrRole,
  isBranchHr,
  assertEmployeeNumberAccess,
} = require("./zermattHrFinancialAccessService");

const entityType = "SeparationLetter";
const actions = { pending: "SUBMITTED_FOR_HEAD_HR", approved: "APPROVED_FOR_ISSUANCE" };
const exitTypes = ["TERMINATION", "JOB_ABANDONMENT"];
const validStatuses = ["IN_PROGRESS", "READY_TO_COMPLETE", "COMPLETED"];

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
    select: {
      id: true, status: true, exitType: true, terminationReasonClass: true, lastWorkingDay: true,
      employeeId: true, terminationAuthorityUserId: true,
      disciplinaryCase: { select: { id: true, caseNumber: true, policyReference: true, status: true, outcome: true, decidedAt: true } },
      employee: { select: { employeeNumber: true } },
    },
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
    letter: event.action === actions.pending && event.newValue?.letter
      ? { ...event.newValue.letter, cause: cleanDraftingInstruction(event.newValue.letter.cause) }
      : event.newValue?.letter ?? null,
    approvedAt: sameDate && event.action === actions.approved ? event.createdAt : null,
  };
}

function cleanDraftingInstruction(value) {
  return String(value || "").replace(/(?:^|[ \t]+|\r?\n)redraft[ \t]+professionally[.!?]*(?=\s*(?:$|\r?\n))/gi, "").trim();
}

function normalizeLetter(input) {
  const limits = {
    heading: 200, issueDate: 10, reference: 100, cause: 2500, policyReference: 200,
    offerReference: 200, relatedOfferReference: 100, decision: 2500, terms: 2500, closing: 2500, signatory: 100, title: 100,
  };
  const optional = new Set(["reference", "policyReference", "relatedOfferReference", "terms", "closing"]);
  const letter = Object.fromEntries(Object.entries(limits).map(([key, limit]) => {
    const value = typeof input?.[key] === "string" ? (key === "cause" ? cleanDraftingInstruction(input[key]) : input[key].trim()) : "";
    if (value.length > limit || (!value && !optional.has(key))) fail("Complete the required letter fields using the permitted lengths.", 400);
    return [key, value];
  }));
  const date = new Date(letter.issueDate + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(letter.issueDate) || Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== letter.issueDate) fail("Enter a valid letter issue date.", 400);
  return letter;
}

function isSummaryDismissal(letter) {
  return letter?.type === "SUMMARY_DISMISSAL" ||
    /\b(summary dismissal|summarily dismiss(?:ed)?)\b/i.test(`${letter?.heading || ""} ${letter?.decision || ""}`);
}

function evidenceFile(file) {
  if (!file) return null;
  const data = file.buffer;
  if (!Buffer.isBuffer(data) || data.length === 0 || data.length > 5 * 1024 * 1024) {
    fail("Upload an evidence file no larger than 5 MB.", 400);
  }
  const supported = [
    [Buffer.from("%PDF-"), "application/pdf", "pdf"],
    [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png", "png"],
    [Buffer.from([0xff, 0xd8, 0xff]), "image/jpeg", "jpg"],
  ];
  const format = supported.find(([signature]) => data.subarray(0, signature.length).equals(signature));
  if (!format) fail("Upload a PDF, PNG or JPEG evidence file.", 400);
  const [, mime, extension] = format;
  const base = String(file.originalname || "").split(/[\\/]/).pop().replace(/\.[^.]*$/, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
  return { data, mime, name: `${base || "dismissal-evidence"}.${extension}` };
}

async function recordEvidence(db, organizationId, exitId, input, file) {
  const note = typeof input?.evidenceNote === "string" ? input.evidenceNote.trim() : "";
  if (note.length > 8000) fail("The evidence description must be 8,000 characters or fewer.", 400);
  const attachment = evidenceFile(file);
  if (!note && !attachment) fail("Enter a description of the evidence or upload an evidence file for summary dismissal.", 400);
  const id = randomUUID();
  await db.$executeRawUnsafe(
    `INSERT INTO separation_letter_evidence
      (id, "organizationId", "exitProcessId", note, "fileName", "contentType", content)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    id, organizationId, exitId, note || null, attachment?.name ?? null, attachment?.mime ?? null, attachment?.data ?? null
  );
  return id;
}

async function readEvidence(db, organizationId, exitId, evidenceId, includeFile = false) {
  if (!evidenceId) return null;
  const rows = await db.$queryRawUnsafe(
    `SELECT note, "fileName"${includeFile ? ', "contentType", content' : ""}
       FROM separation_letter_evidence WHERE "organizationId"=$1 AND "exitProcessId"=$2 AND id=$3`,
    organizationId, exitId, evidenceId
  );
  return rows[0] || null;
}

async function getSeparationLetterEvidence(db, req, id, revision) {
  if (!role(req)) fail("Only authorized HR officers can access separation letter evidence.", 403);
  const exit = await readExit(db, req, id);
  const event = await latest(db, req.auth.organizationId, id);
  const current = snapshot(exit, event, role(req));
  if (current.revision !== revision || !["PENDING", "APPROVED"].includes(current.status)) fail("Evidence for this letter revision was not found.", 404);
  const evidence = await readEvidence(db, req.auth.organizationId, id, event.newValue?.evidenceId, true);
  if (!evidence?.content || !evidence.fileName) fail("This letter has no evidence attachment.", 404);
  return evidence;
}

async function getLetterPrefill(db, req, exit) {
  const organizationId = req.auth.organizationId;
  const disciplinaryCase = exit.disciplinaryCase;
  const recordedDecision = disciplinaryCase?.status === "CLOSED" && disciplinaryCase.decidedAt &&
    ["POLICY_ACTION", "REFER_EMPLOYMENT_ACTION", "TERMINATION", "SUMMARY_DISMISSAL", "DISMISSAL"].includes(disciplinaryCase.outcome);
  const [offers, users, decision] = await Promise.all([
    db.$queryRawUnsafe(
      `SELECT reference, "letterDate" FROM zermatt_offer_references
        WHERE "organizationId" = $1 AND "employeeId" = $2 AND "letterDate" <= $3::date
        ORDER BY "letterDate" DESC, "createdAt" DESC LIMIT 1`,
      organizationId, exit.employeeId, new Date(exit.lastWorkingDay).toISOString().slice(0, 10)
    ),
    db.user.findMany({
      where: { organizationId, isActive: true, accessSuspendedAt: null },
      select: {
        id: true, firstName: true, lastName: true,
        employee: { select: { designation: { select: { name: true } } } },
        userRoles: { select: { role: { select: { name: true } } } },
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    }),
    recordedDecision ? db.disciplinaryEvidenceVersion.findFirst({
      where: {
        organizationId, disciplinaryCaseId: disciplinaryCase.id, category: "DECISION_LETTER", finalizedAt: { not: null },
      },
      orderBy: [{ finalizedAt: "desc" }, { createdAt: "desc" }],
      select: { content: true },
    }) : null,
  ]);

  const signatories = users.flatMap(user => {
    const roles = user.userRoles.map(record => record.role.name);
    const headHr = hasHeadHrRole({ auth: { ...req.auth, roles } });
    const recordedAuthority = user.id === exit.terminationAuthorityUserId;
    if (!headHr && !recordedAuthority) return [];
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
    if (!name) return [];
    const title = user.employee?.designation?.name || (headHr ? "Head of Human Resources" : "");
    return [{ id: user.id, name, title, headHr }];
  });
  const heads = signatories.filter(user => user.headHr);
  const defaultSignatory = heads.find(user => user.id === req.auth.userId) || (heads.length === 1 ? heads[0] : null);
  return {
    caseReference: disciplinaryCase?.caseNumber || "",
    caseStatus: disciplinaryCase?.status || null,
    policyReference: recordedDecision ? disciplinaryCase.policyReference || "" : "",
    approvedFindings: typeof decision?.content?.text === "string" ? decision.content.text.trim().slice(0, 2500) : "",
    offerReference: offers[0]?.reference || "",
    defaultSignatory,
    signatories,
  };
}

// Default signature is private deployment configuration, never a frontend asset.
async function defaultSeparationSignature(db, req, exit, additional = false) {
  if (role(req) !== "HEAD_HR" || (!additional && !exitTypes.includes(exit.exitType))) return null;
  const encoded = typeof process !== "undefined" ? process.env.CHRIS_ZERMATT_HEAD_HR_SIGNATURE_JPEG : null;
  if (!encoded) return null;
  const user = await db.user.findFirst({
    where: {
      id: req.auth.userId, organizationId: req.auth.organizationId, isActive: true, accessSuspendedAt: null,
      organization: { slug: "zermatt-liquor-limited" },
      employee: { employeeNumber: "ZLL000043", organizationId: req.auth.organizationId },
    },
    select: { id: true, firstName: true, lastName: true },
  });
  if (!user) return null;
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
  const buffer = Buffer.from(encoded, "base64");
  if (!name || buffer.length > 512 * 1024 || buffer.length < 3 || !buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return null;
  return { name, file: { buffer, originalname: "head-hr-default-signature.jpg" } };
}

async function recordSignature(db, organizationId, exitId, file) {
  if (!file) return null;
  if (file.buffer?.length > 512 * 1024) fail("The signature image must be no larger than 512 KB.", 400);
  const attachment = evidenceFile(file);
  if (!["image/png", "image/jpeg"].includes(attachment.mime)) fail("Upload a PNG or JPEG signature image.", 400);
  const id = randomUUID();
  await db.$executeRawUnsafe(
    `INSERT INTO separation_letter_evidence
      (id, "organizationId", "exitProcessId", note, "fileName", "contentType", content)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    id, organizationId, exitId, null, attachment.name, attachment.mime, attachment.data
  );
  return id;
}

async function readSignature(db, organizationId, exitId, signatureId) {
  const signature = await readEvidence(db, organizationId, exitId, signatureId, true);
  if (!signature?.content || !["image/png", "image/jpeg"].includes(signature.contentType)) return null;
  return `data:${signature.contentType};base64,${Buffer.from(signature.content).toString("base64")}`;
}

function mayAttachDefaultSignature(current, event, req, configured) {
  return Boolean(current.status === "APPROVED" && configured && !event?.newValue?.signatureId &&
    event.actorUserId === req.auth.userId && event.newValue?.approvedBy === req.auth.userId &&
    current.letter?.signatory === configured.name && !isSummaryDismissal(current.letter));
}

// Sign an already-approved, unsigned revision only upon an explicit action by its original approving Head HR.
async function attachDefaultSignatureToApprovedLetter(db, req, id, input, exit, event, current) {
  const configured = await defaultSeparationSignature(db, req, exit);
  if (current.revision !== input.revision || !mayAttachDefaultSignature(current, event, req, configured)) {
    fail("Only the original Head HR approver can attach the saved signature to this unsigned, current approved letter.", 409);
  }
  const { organizationId, userId } = req.auth;
  const signatureId = await recordSignature(db, organizationId, id, configured.file);
  const saved = await db.organizationAudit.create({
    data: {
      organizationId, actorUserId: userId, entityType, entityId: id,
      createdAt: new Date(), action: actions.approved,
      newValue: { ...event.newValue, signatureId, signatureSource: "HEAD_HR_DEFAULT",
        signatureCorrectionOf: event.id, originalApprovalAt: event.createdAt.toISOString() },
    },
  });
  const signatureImage = await readSignature(db, organizationId, id, signatureId);
  if (!signatureImage) fail("Unable to save the default signature. Please try again.", 500);
  const evidence = await readEvidence(db, organizationId, id, saved.newValue.evidenceId);
  return { ...snapshot(exit, saved, "HEAD_HR"), evidence, signatureImage, canAttachDefaultSignature: false };
}

async function getSeparationLetter(db, req, id) {
  const userRole = role(req);
  if (!userRole) fail("Only authorized HR officers can access separation letters.", 403);
  const exit = await readExit(db, req, id);
  const event = await latest(db, req.auth.organizationId, id);
  const current = snapshot(exit, event, userRole);
  const evidence = await readEvidence(db, req.auth.organizationId, id, event?.newValue?.evidenceId);
  if (["PENDING", "APPROVED"].includes(current.status) && isSummaryDismissal(current.letter) && !evidence) current.status = "OUTDATED";
  const prefill = ["DRAFT", "OUTDATED"].includes(current.status) ? await getLetterPrefill(db, req, exit) : null;
  const signatureImage = current.status === "APPROVED" ? await readSignature(db, req.auth.organizationId, id, event?.newValue?.signatureId) : null;
  const defaultSignature = !isSummaryDismissal(current.letter) && (current.status !== "APPROVED" || !event?.newValue?.signatureId)
    ? await defaultSeparationSignature(db, req, exit) : null;
  return { ...current, evidence, prefill, signatureImage, defaultSignatureSignatory: current.status !== "APPROVED" ? defaultSignature?.name || null : null,
    canAttachDefaultSignature: mayAttachDefaultSignature(current, event, req, defaultSignature) };
}

async function changeSeparationLetter(db, req, id, input, approveExisting = false, file = null, signatureFile = null) {
  const userRole = role(req);
  if (!userRole || (approveExisting && userRole !== "HEAD_HR")) fail("Only Head HR can approve a separation letter.", 403);
  if (signatureFile && userRole !== "HEAD_HR") fail("Only Head HR can upload a signature.", 403);
  if (input?.confirmed !== true) fail("Confirm the reviewed separation letter before continuing.", 400);
  const { organizationId, userId } = req.auth;
  return db.$transaction(async tx => {
    const exit = await readExit(tx, req, id, true);
    const event = await latest(tx, organizationId, id);
    const current = snapshot(exit, event, userRole);
    if (["PENDING", "APPROVED"].includes(current.status) && isSummaryDismissal(current.letter) && !event.newValue?.evidenceId) current.status = "OUTDATED";
    if (input.attachDefaultSignature === true) {
      if (!approveExisting || signatureFile || file || input.letter !== undefined) fail("Use the signature correction action without changing the approved letter.", 400);
      return attachDefaultSignatureToApprovedLetter(tx, req, id, input, exit, event, current);
    }
    if (approveExisting ? current.status !== "PENDING" || current.revision !== input.revision
      : current.status !== "DRAFT" && current.status !== "OUTDATED") {
      fail("The separation letter has changed. Refresh it before continuing.", 409);
    }

    const letter = approveExisting && input.letter === undefined ? current.letter : normalizeLetter(input.letter);
    if (approveExisting && input.letter !== undefined) letter.type = current.letter.type;
    if (!letter?.cause) fail("Enter the established findings before approval.", 400);
    if (!approveExisting) letter.type = ["TERMINATION", "JOB_ABANDONMENT", "SUMMARY_DISMISSAL"].includes(input.letter?.type) ? input.letter.type : null;
    const summary = isSummaryDismissal(letter);
    if (summary && (exit.exitType !== "TERMINATION" || exit.terminationReasonClass !== "MISCONDUCT")) {
      fail("Summary dismissal requires a termination recorded as misconduct.", 409);
    }
    const evidenceId = approveExisting ? event.newValue?.evidenceId
      : summary ? await recordEvidence(tx, organizationId, id, input, file) : null;
    const evidence = await readEvidence(tx, organizationId, id, evidenceId);
    if (summary && !evidence) fail("Summary dismissal requires recorded evidence before approval.", 409);
    const approved = userRole === "HEAD_HR";
    if (signatureFile) {
      const { defaultSignatory } = await getLetterPrefill(tx, req, exit);
      if (!defaultSignatory || defaultSignatory.id !== userId || letter.signatory !== defaultSignatory.name) {
        fail("The signature must match your own authorized Head HR signatory name.", 400);
      }
    }
    // An uploaded signature overrides the default; only an actual Head HR approval can copy it into the revision.
    const configuredSignature = approved && !signatureFile && !summary && input.useDefaultSignature !== false
      ? await defaultSeparationSignature(tx, req, exit) : null;
    const usesDefault = Boolean(configuredSignature && configuredSignature.name === letter.signatory);
    const effectiveSignature = signatureFile || (usesDefault ? configuredSignature.file : null);
    const signatureId = effectiveSignature ? await recordSignature(tx, organizationId, id, effectiveSignature) : null;
    const saved = await tx.organizationAudit.create({
      data: {
        organizationId, actorUserId: userId, entityType, entityId: id,
        createdAt: new Date(),
        action: approved ? actions.approved : actions.pending,
        newValue: {
          exitDate: new Date(exit.lastWorkingDay).toISOString(),
          letter, ...(evidenceId ? { evidenceId } : {}), ...(signatureId ? { signatureId, signatureSource: usesDefault ? "HEAD_HR_DEFAULT" : "UPLOAD" } : {}), submittedBy: approveExisting ? event.newValue.submittedBy : userId,
          ...(approved ? { approvedBy: userId } : {}),
          ...(approveExisting ? { submittedRevision: event.id } : {}),
        },
      },
    });
    const signatureImage = approved ? await readSignature(tx, organizationId, id, signatureId) : null;
    return { ...snapshot(exit, saved, userRole), evidence, signatureImage };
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
      WHERE x."organizationId"=$1 AND x.status IN ('IN_PROGRESS','READY_TO_COMPLETE','COMPLETED')
        AND x."exitType" IN ('TERMINATION','JOB_ABANDONMENT')
        AND a.action='SUBMITTED_FOR_HEAD_HR'
        AND (a."newValue"->>'exitDate')::timestamp = x."lastWorkingDay"
      ORDER BY a."createdAt" DESC`,
    req.auth.organizationId
  );
  return { visible: true, rows };
}

module.exports = { getSeparationLetter, getSeparationLetterEvidence, changeSeparationLetter, pendingSeparationLetters, defaultSeparationSignature, recordSignature, readSignature, getLetterPrefill };

