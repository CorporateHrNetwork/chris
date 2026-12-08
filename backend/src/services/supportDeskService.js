const crypto = require("crypto");
const { recommendSupportRoute } = require("./supportDeskOpenAI");
const {
  SUPPORT_STATUSES,
  supportAgent,
  triageAgent,
  engineeringLiaisonAgent,
  resolutionAgent,
  knowledgeAgent,
} = require("./supportDeskAgents");

const ENTITY_TICKET = "SupportTicket";
const ENTITY_MESSAGE = "SupportMessage";
const ENTITY_KNOWLEDGE = "SupportKnowledge";

function normalize(value) {
  return String(value || "").trim();
}

function organizationCode(organization) {
  if (organization?.code) return String(organization.code).trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  const slug = normalize(organization?.slug);
  const initials = slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  return initials || "CLIENT";
}

function generateTicketNumber(organization) {
  const code = organizationCode(organization);
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `CHR-SD-${code}-${day}-${suffix}`;
}

async function audit(prisma, data) {
  return prisma.organizationAudit.create({
    data: {
      organizationId: data.organizationId,
      actorUserId: data.actorUserId || null,
      entityType: data.entityType,
      entityId: data.entityId,
      action: data.action,
      previousValue: data.previousValue || undefined,
      newValue: data.newValue || undefined,
      reason: data.reason || null,
    },
  });
}

function ticketFromCreatedEvent(event) {
  return {
    ...(event.newValue || {}),
    ticketNumber: event.entityId,
    organizationId: event.organizationId,
    createdAt: event.createdAt,
    updatedAt: event.createdAt,
  };
}

function applyTicketEvent(ticket, event) {
  if (!ticket) return ticket;
  const next = event.newValue || {};
  return {
    ...ticket,
    ...next,
    ticketNumber: event.entityId,
    organizationId: event.organizationId,
    updatedAt: event.createdAt,
  };
}

function reconstructTickets(events) {
  const tickets = new Map();
  for (const event of [...events].reverse()) {
    const key = `${event.organizationId}:${event.entityId}`;
    if (!tickets.has(key)) {
      tickets.set(key, ticketFromCreatedEvent(event));
    } else {
      tickets.set(key, applyTicketEvent(tickets.get(key), event));
    }
  }
  return [...tickets.values()].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

async function getTicket(prisma, { organizationId, ticketNumber }) {
  const events = await prisma.organizationAudit.findMany({
    where: {
      organizationId,
      entityType: ENTITY_TICKET,
      entityId: ticketNumber,
    },
    orderBy: { createdAt: "asc" },
  });
  if (!events.length) return null;
  let ticket = ticketFromCreatedEvent(events[0]);
  for (const event of events.slice(1)) ticket = applyTicketEvent(ticket, event);
  return ticket;
}

async function listTickets(prisma, { organizationId, limit = 100 }) {
  const events = await prisma.organizationAudit.findMany({
    where: { organizationId, entityType: ENTITY_TICKET },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(Number(limit) || 100, 1), 1000),
  });
  return reconstructTickets(events);
}

async function listAllTickets(prisma, { limit = 2000, organizationId } = {}) {
  const events = await prisma.organizationAudit.findMany({
    where: {
      entityType: ENTITY_TICKET,
      ...(organizationId ? { organizationId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(Number(limit) || 2000, 1), 10000),
  });
  return reconstructTickets(events);
}

async function listRequesterTickets(prisma, { organizationId, requesterUserId, limit = 500 }) {
  const tickets = await listTickets(prisma, { organizationId, limit });
  return tickets.filter((ticket) => ticket.requesterUserId === requesterUserId);
}

async function getMessages(prisma, { organizationId, ticketNumber, clientVisibleOnly = false }) {
  const rows = await prisma.organizationAudit.findMany({
    where: {
      organizationId,
      entityType: ENTITY_MESSAGE,
      entityId: ticketNumber,
    },
    orderBy: { createdAt: "asc" },
  });
  return rows
    .map((row) => ({
      id: row.id,
      ...(row.newValue || {}),
      createdAt: row.createdAt,
    }))
    .filter((message) => !clientVisibleOnly || message.visibility !== "INTERNAL");
}

async function createTicket(prisma, input, { verifiedWhatsAppOrigin = false } = {}) {
  const organization = input.organization || await prisma.organization.findUnique({ where: { id: input.organizationId } });
  if (!organization) throw new Error("SUPPORT_ORGANIZATION_NOT_FOUND");

  const ticketNumber = generateTicketNumber(organization);
  const description = normalize(input.description || input.message);
  const support = supportAgent({ message: description, contactName: input.contactName });
  const triage = triageAgent({
    ...input,
    message: description,
  });

  const suggestedRoute = await recommendSupportRoute({
    organizationSlug: organization.slug,
    triage,
    privacySafe: support.guard.safe,
  });

  const ticket = {
    ticketNumber,
    organizationId: organization.id,
    organizationName: organization.name,
    organizationSlug: organization.slug,
    requesterUserId: normalize(input.requesterUserId) || null,
    channel: input.channel || "CHRIS",
    contactName: normalize(input.contactName) || null,
    contactPhone: normalize(input.contactPhone) || null,
    contactEmail: normalize(input.contactEmail) || null,
    subject: normalize(input.subject) || description.slice(0, 120) || "Support request",
    description,
    category: triage.category,
    severity: triage.severity,
    module: triage.module,
    branch: normalize(input.branch) || null,
    expectedBehaviour: normalize(input.expectedBehaviour) || null,
    actualBehaviour: normalize(input.actualBehaviour) || null,
    businessImpact: normalize(input.businessImpact) || null,
    reproductionSteps: normalize(input.reproductionSteps) || null,
    evidenceReference: normalize(input.evidenceReference) || null,
    acceptanceCriteria: normalize(input.acceptanceCriteria) || null,
    missingInformation: triage.missingInformation,
    needsEngineering: triage.needsEngineering,
    ...(suggestedRoute ? { suggestedRoute } : {}),
    status: triage.status,
    sourceMessageId: normalize(input.sourceMessageId) || null,
    ...(verifiedWhatsAppOrigin ? { verifiedWhatsAppOrigin: true } : {}),
    assignedEngineer: null,
    githubIssueNumber: null,
    githubIssueUrl: null,
    resolutionSummary: null,
    clientValidatedAt: null,
    closedAt: null,
  };

  await audit(prisma, {
    organizationId: organization.id,
    actorUserId: input.actorUserId,
    entityType: ENTITY_TICKET,
    entityId: ticketNumber,
    action: "SUPPORT_TICKET_CREATED",
    newValue: ticket,
    reason: `Created from ${ticket.channel}`,
  });

  if (description) {
    await addMessage(prisma, {
      organizationId: organization.id,
      ticketNumber,
      direction: "INBOUND",
      channel: ticket.channel,
      sender: input.contactName || input.contactEmail || input.contactPhone || "Client",
      body: description,
      sourceMessageId: input.sourceMessageId,
      actorUserId: input.actorUserId,
      visibility: "CLIENT",
    });
  }

  return { ticket, clientResponse: support.response };
}

async function addMessage(prisma, input) {
  return audit(prisma, {
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    entityType: ENTITY_MESSAGE,
    entityId: input.ticketNumber,
    action: "SUPPORT_MESSAGE_RECORDED",
    newValue: {
      direction: input.direction || "INBOUND",
      channel: input.channel || "CHRIS",
      sender: normalize(input.sender) || null,
      body: normalize(input.body),
      sourceMessageId: normalize(input.sourceMessageId) || null,
      visibility: input.visibility === "INTERNAL" ? "INTERNAL" : "CLIENT",
    },
  });
}

async function updateTicket(prisma, input) {
  const current = await getTicket(prisma, input);
  if (!current) throw new Error("SUPPORT_TICKET_NOT_FOUND");
  const patch = { ...input.patch };
  if (patch.status && !SUPPORT_STATUSES.has(patch.status)) throw new Error("INVALID_SUPPORT_STATUS");

  if (patch.status === "CLOSED") patch.closedAt = new Date().toISOString();
  if (patch.status === "CLIENT_VALIDATION" && input.clientValidated === true) {
    patch.clientValidatedAt = new Date().toISOString();
    patch.status = "RESOLVED";
  }

  await audit(prisma, {
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    entityType: ENTITY_TICKET,
    entityId: input.ticketNumber,
    action: "SUPPORT_TICKET_UPDATED",
    previousValue: current,
    newValue: patch,
    reason: input.reason || "Support Desk update",
  });

  const updated = { ...current, ...patch };
  const clientResponse = patch.status
    ? resolutionAgent({
        ticketNumber: input.ticketNumber,
        status: patch.status,
        resolutionSummary: updated.resolutionSummary,
      })
    : null;

  const knowledge = knowledgeAgent(updated);
  if (knowledge) {
    await audit(prisma, {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      entityType: ENTITY_KNOWLEDGE,
      entityId: input.ticketNumber,
      action: "SUPPORT_KNOWLEDGE_CAPTURED",
      newValue: knowledge,
    });
  }

  return { ticket: updated, clientResponse };
}

const PORTAL_PROGRESS_STATUSES = new Set(["ASSIGNED", "IN_PROGRESS", "FIX_READY", "DEPLOYED", "CLIENT_VALIDATION"]);

function isOriginatingWhatsAppCase(ticket) {
  const pilotTenant = process.env.SUPPORT_PILOT_ORGANIZATION_SLUG;
  return Boolean(pilotTenant && ticket.organizationSlug === pilotTenant &&
    ticket.channel === "WHATSAPP" && ticket.verifiedWhatsAppOrigin === true && ticket.sourceMessageId &&
    /^\d{8,15}$/.test(ticket.contactPhone || ""));
}

async function queueWhatsAppSupportUpdate(prisma, input, ticket, body, milestone) {
  await audit(prisma, {
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    entityType: "SupportOutbound",
    entityId: input.ticketNumber,
    action: "SUPPORT_OUTBOUND_QUEUED",
    newValue: {
      channel: "WHATSAPP",
      destination: ticket.contactPhone,
      originatingMessageId: ticket.sourceMessageId,
      milestone,
      body,
    },
    reason: "Resolution Agent WhatsApp delivery",
  });
}

async function updateSupportOperatorTicket(prisma, input) {
  return prisma.$transaction(async (tx) => {
    await lockEngineeringCase(tx, input);
    const current = await getTicket(tx, input);
    if (!current) throw new Error("SUPPORT_TICKET_NOT_FOUND");
    const patch = { ...input.patch };
    for (const field of ["channel", "requesterUserId", "clientValidatedAt", "closedAt", "sourceMessageId", "contactPhone", "organizationSlug", "organizationName", "verifiedWhatsAppOrigin", "whatsAppValidationRequestedAt"]) delete patch[field];
    const portalCase = current.channel === "CHRIS_CLIENT_PORTAL";
    const whatsappCase = isOriginatingWhatsAppCase(current);
    if ((portalCase || whatsappCase) && ["RESOLVED", "CLOSED"].includes(patch.status) && current.status !== patch.status) {
      throw new Error("SUPPORT_REQUESTER_CONFIRMATION_REQUIRED");
    }
    if (patch.status === current.status) delete patch.status;

    const publish = (portalCase || whatsappCase) && PORTAL_PROGRESS_STATUSES.has(patch.status);
    const summary = normalize(patch.resolutionSummary ?? current.resolutionSummary);
    if (publish && patch.status === "CLIENT_VALIDATION" && !summary) {
      throw new Error("SUPPORT_RESOLUTION_SUMMARY_REQUIRED");
    }

    if (!Object.keys(patch).length) return { ticket: current, clientResponse: null };
    if (whatsappCase && patch.status === "CLIENT_VALIDATION") {
      patch.whatsAppValidationRequestedAt = new Date().toISOString();
    }
    const result = await updateTicket(tx, { ...input, patch });
    if (publish) {
      const body = patch.status === "CLIENT_VALIDATION"
        ? `Resolution summary: ${summary}\n\nPlease verify the affected workflow and confirm the resolution in this case.`
        : result.clientResponse;
      if (whatsappCase) {
        const instructions = patch.status === "CLIENT_VALIDATION"
          ? `\n\nReply CONFIRM ${input.ticketNumber} or STILL OPEN ${input.ticketNumber}.`
          : "";
        await queueWhatsAppSupportUpdate(tx, input, current, body + instructions, patch.status);
        return result;
      }
      await addMessage(tx, {
        ...input,
        actorUserId: null,
        direction: "OUTBOUND",
        channel: current.channel,
        sender: "CHRiS Resolution Agent",
        body,
        visibility: "CLIENT",
      });
    }
    return result;
  });
}

function parseWhatsAppValidationReply(text) {
  const match = /^(CONFIRM|STILL OPEN)\s+(CHR-SD-[A-Z0-9]{1,6}-\d{8}-[A-F0-9]{6})$/i.exec(normalize(text));
  if (!match) return null;
  return { accepted: match[1].toUpperCase() === "CONFIRM", ticketNumber: match[2].toUpperCase() };
}

async function recordWhatsAppValidation(prisma, input) {
  return prisma.$transaction(async (tx) => {
    await lockEngineeringCase(tx, input);
    const ticket = await getTicket(tx, input);
    if (!ticket || !isOriginatingWhatsAppCase(ticket) || ticket.contactPhone !== input.from ||
        ticket.status !== "CLIENT_VALIDATION" || !input.sourceMessageId) return null;
    const receivedAt = Number(input.timestamp) * 1000;
    const requestedAt = Date.parse(ticket.whatsAppValidationRequestedAt);
    if (!Number.isFinite(receivedAt) || !Number.isFinite(requestedAt) ||
        receivedAt < Math.floor(requestedAt / 1000) * 1000) return null;
    const messages = await getMessages(tx, input);
    if (messages.some((message) => message.direction === "INBOUND" && message.sourceMessageId === input.sourceMessageId)) return null;

    await addMessage(tx, {
      ...input,
      channel: "WHATSAPP",
      sender: "WhatsApp requester",
      visibility: "CLIENT",
    });
    const status = input.accepted ? "CLOSED" : "REOPENED";
    const result = await updateTicket(tx, {
      ...input,
      patch: {
        status,
        clientValidatedAt: input.accepted ? new Date().toISOString() : null,
        closedAt: null,
      },
      reason: input.accepted ? "Verified WhatsApp requester confirmed resolution" : "Verified WhatsApp requester rejected resolution",
    });
    await queueWhatsAppSupportUpdate(tx, input, ticket, result.clientResponse, status);
    return result;
  });
}

async function recordRequesterValidation(prisma, input) {
  return prisma.$transaction(async (tx) => {
    await lockEngineeringCase(tx, input);
    const ticket = await getTicket(tx, input);
    if (!ticket || ticket.requesterUserId !== input.actorUserId) {
      throw new Error("SUPPORT_TICKET_NOT_FOUND");
    }
    if (input.accepted && ticket.status === "CLOSED" && ticket.clientValidatedAt) {
      return { ticket, clientResponse: null };
    }
    if (ticket.status !== "CLIENT_VALIDATION") throw new Error("SUPPORT_CASE_NOT_AWAITING_VALIDATION");

    const portalCase = ticket.channel === "CHRIS_CLIENT_PORTAL";
    if (!input.accepted) {
      return updateTicket(tx, {
        ...input,
        patch: { status: "REOPENED", clientValidatedAt: null, closedAt: null },
        reason: "Requester reported that the resolution did not work",
      });
    }
    const result = await updateTicket(tx, {
      ...input,
      patch: portalCase
        ? { status: "CLOSED", clientValidatedAt: new Date().toISOString() }
        : { status: "CLIENT_VALIDATION" },
      clientValidated: true,
      reason: "Requester confirmed resolution",
    });
    if (portalCase) {
      await addMessage(tx, {
        ...input,
        actorUserId: null,
        direction: "OUTBOUND",
        channel: ticket.channel,
        sender: "CHRiS Resolution Agent",
        body: result.clientResponse,
        visibility: "CLIENT",
      });
    }
    return result;
  });
}

async function createGitHubIssue(ticket) {
  const token = process.env.GITHUB_SUPPORT_TOKEN;
  const repository = process.env.GITHUB_SUPPORT_REPO || "CorporateHrNetwork/chris";
  if (!token) return { configured: false, reason: "GITHUB_SUPPORT_TOKEN_NOT_CONFIGURED" };
  const [owner, repo] = repository.split("/");
  if (!owner || !repo) throw new Error("INVALID_GITHUB_SUPPORT_REPO");
  const brief = engineeringLiaisonAgent(ticket);
  const configuredLabels = normalize(process.env.GITHUB_SUPPORT_LABELS)
    .split(",")
    .map((label) => label.trim())
    .filter(Boolean);
  const payload = { title: brief.title, body: brief.body };
  if (configuredLabels.length) payload.labels = configuredLabels;

  const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues`, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      "User-Agent": "CHRiS-Support-Desk",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`GITHUB_ISSUE_CREATE_FAILED:${response.status}:${detail.slice(0, 300)}`);
  }
  const issue = await response.json();
  return { configured: true, number: issue.number, url: issue.html_url, title: issue.title };
}

function engineeringIssues(ticket) {
  return ticket.githubIssues || (ticket.githubIssueNumber && ticket.githubIssueUrl
    ? [{ number: ticket.githubIssueNumber, url: ticket.githubIssueUrl }]
    : []);
}

async function linkGitHubIssue(prisma, input) {
  const issueNumber = String(input.issueNumber ?? "");
  const number = Number(issueNumber);
  if (!/^\d+$/.test(issueNumber) || !Number.isSafeInteger(number) || number < 1) {
    throw new Error("INVALID_GITHUB_ISSUE_NUMBER");
  }
  const repository = process.env.GITHUB_SUPPORT_REPO || "CorporateHrNetwork/chris";
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error("INVALID_GITHUB_SUPPORT_REPO");
  const url = `https://github.com/${repository}/issues/${number}`;

  return prisma.$transaction(async (tx) => {
    await lockEngineeringCase(tx, input);
    const ticket = await getTicket(tx, input);
    assertEngineeringCase(ticket);
    const existing = engineeringIssues(ticket);
    if (existing.some((issue) => issue.url.toLowerCase() === url.toLowerCase())) {
      return { ticket, clientResponse: null };
    }
    const githubIssues = [...existing, { number, url }];
    return updateTicket(tx, {
      ...input,
      patch: {
        githubIssues,
        githubIssueNumber: githubIssues[0].number,
        githubIssueUrl: githubIssues[0].url,
        engineeringEscalationPending: false,
        engineeringEscalationReason: null,
      },
      reason: "Linked GitHub engineering issue",
    });
  });
}

async function lockEngineeringCase(tx, input) {
  const key = JSON.stringify(["support-engineering", input.organizationId, input.ticketNumber]);
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

function assertEngineeringCase(ticket) {
  if (!ticket) throw new Error("SUPPORT_TICKET_NOT_FOUND");
  if (ticket.status === "CANCELLED") throw new Error("SUPPORT_TICKET_CANCELLED");
}

async function escalateToEngineering(prisma, input) {
  const prepared = await prisma.$transaction(async (tx) => {
    await lockEngineeringCase(tx, input);
    const ticket = await getTicket(tx, input);
    assertEngineeringCase(ticket);
    const configured = Boolean(process.env.GITHUB_SUPPORT_TOKEN);
    if (engineeringIssues(ticket).length || ticket.engineeringIssueCreationClaimed ||
        (!configured && ticket.engineeringEscalationPending)) {
      return { ticket, clientResponse: null };
    }

    const result = await updateTicket(tx, {
      ...input,
      patch: {
        status: "ESCALATED",
        engineeringIssueCreationClaimed: configured,
        engineeringEscalationPending: true,
        engineeringEscalationReason: configured
          ? "GITHUB_ISSUE_CREATION_REQUIRES_RECONCILIATION"
          : "GITHUB_SUPPORT_TOKEN_NOT_CONFIGURED",
      },
      reason: "Engineering escalation",
    });
    return { ...result, createIssue: configured };
  });
  if (!prepared.createIssue) return prepared;

  // An uncertain provider response may already have created an issue.
  const issue = await createGitHubIssue(prepared.ticket);
  return linkGitHubIssue(prisma, { ...input, issueNumber: issue.number });
}

const WHATSAPP_DELIVERY_PROGRESS = [
  ["SUPPORT_OUTBOUND_READ", "Read"],
  ["SUPPORT_OUTBOUND_DELIVERED", "Delivered"],
  ["SUPPORT_OUTBOUND_FAILED", "Delivery failed"],
  ["SUPPORT_OUTBOUND_SENT", "Sent"],
  ["SUPPORT_OUTBOUND_PROVIDER_ACCEPTED", "Accepted by WhatsApp"],
  ["SUPPORT_OUTBOUND_PROVIDER_REJECTED", "Rejected by WhatsApp"],
  ["SUPPORT_OUTBOUND_UNCERTAIN", "Needs review"],
  ["SUPPORT_OUTBOUND_BLOCKED", "Blocked"],
  ["SUPPORT_OUTBOUND_CLAIMED", "Sending"],
];

async function getWhatsAppDeliveryHistory(prisma, { organizationId, ticketNumber }) {
  const queued = await prisma.organizationAudit.findMany({
    where: { organizationId, entityId: ticketNumber, entityType: "SupportOutbound", action: "SUPPORT_OUTBOUND_QUEUED" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, createdAt: true, newValue: true },
    take: 50,
  });
  if (!queued.length) return [];
  const events = await prisma.organizationAudit.findMany({
    where: { organizationId, entityType: "SupportOutboundDelivery", entityId: { in: queued.map(({ id }) => id) } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { entityId: true, action: true, createdAt: true, newValue: true },
  });
  const byDelivery = new Map();
  for (const event of events) {
    if (!byDelivery.has(event.entityId)) byDelivery.set(event.entityId, new Map());
    const actions = byDelivery.get(event.entityId);
    if (!actions.has(event.action)) actions.set(event.action, event);
  }

  return queued.map((item) => {
    const actions = byDelivery.get(item.id);
    const [action, status] = WHATSAPP_DELIVERY_PROGRESS.find(([key]) => actions?.has(key)) || [null, "Queued"];
    const event = actions?.get(action);
    return {
      id: item.id,
      milestone: item.newValue?.milestone,
      status,
      updatedAt: event?.createdAt || item.createdAt,
      providerErrorCode: event?.newValue?.providerErrorCode,
    };
  });
}

async function recordWhatsAppDeliveryReceipt(prisma, receipt) {
  const action = {
    sent: "SUPPORT_OUTBOUND_SENT",
    delivered: "SUPPORT_OUTBOUND_DELIVERED",
    read: "SUPPORT_OUTBOUND_READ",
    failed: "SUPPORT_OUTBOUND_FAILED",
  }[receipt?.status];
  if (typeof action !== "string" || !receipt.id || !receipt.recipient_id ||
      !process.env.SUPPORT_PILOT_ORGANIZATION_SLUG) return false;
  const organization = await prisma.organization.findFirst({
    where: { slug: process.env.SUPPORT_PILOT_ORGANIZATION_SLUG, status: "ACTIVE" },
    select: { id: true },
  });
  if (!organization) return false;
  const organizationId = organization.id;
  const accepted = await prisma.organizationAudit.findFirst({
    where: {
      organizationId,
      entityType: "SupportOutboundDelivery",
      action: "SUPPORT_OUTBOUND_PROVIDER_ACCEPTED",
      newValue: { path: ["providerMessageId"], equals: receipt.id },
    },
  });
  if (!accepted) return false;
  const queued = await prisma.organizationAudit.findFirst({
    where: { id: accepted.entityId, organizationId, entityType: "SupportOutbound", action: "SUPPORT_OUTBOUND_QUEUED" },
  });
  if (queued?.newValue?.destination !== receipt.recipient_id) return false;

  return prisma.$transaction(async (tx) => {
    await lockEngineeringCase(tx, { organizationId, ticketNumber: queued.entityId });
    const delivery = { organizationId, entityType: "SupportOutboundDelivery", entityId: queued.id, action };
    if (await tx.organizationAudit.findFirst({ where: delivery, select: { id: true } })) return false;
    const errorCode = Number(receipt.errors?.[0]?.code);
    await audit(tx, {
      ...delivery,
      newValue: {
        ticketNumber: queued.entityId,
        providerMessageId: receipt.id,
        ...(typeof receipt.timestamp === "string" && /^\d{1,12}$/.test(receipt.timestamp)
          ? { providerTimestamp: receipt.timestamp } : {}),
        ...(Number.isSafeInteger(errorCode) && errorCode > 0 ? { providerErrorCode: errorCode } : {}),
      },
    });
    return true;
  });
}

async function deliverQueuedWhatsAppUpdates(prisma) {
  if (process.env.SUPPORT_WHATSAPP_DELIVERY_ENABLED !== "true" ||
      !process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID ||
      !process.env.WHATSAPP_GRAPH_VERSION || !process.env.SUPPORT_PILOT_ORGANIZATION_SLUG) return;

  const organization = await prisma.organization.findFirst({
    where: { slug: process.env.SUPPORT_PILOT_ORGANIZATION_SLUG, status: "ACTIVE" },
    select: { id: true },
  });
  if (!organization) return;
  const queue = await prisma.$queryRaw`
    SELECT q.id, q."organizationId", q."entityId", q."newValue"
    FROM organization_audits q
    WHERE q."organizationId" = ${organization.id}
      AND q."entityType" = 'SupportOutbound'
      AND q.action = 'SUPPORT_OUTBOUND_QUEUED'
      AND NOT EXISTS (
        SELECT 1 FROM organization_audits d
        WHERE d."organizationId" = q."organizationId"
          AND d."entityType" = 'SupportOutboundDelivery'
          AND d."entityId" = q.id
      )
    ORDER BY q."createdAt", q.id
    LIMIT 20
  `;

  for (const queued of queue) {
    const { id, organizationId, entityId: ticketNumber, newValue: payload } = queued;
    const delivery = { organizationId, entityType: "SupportOutboundDelivery", entityId: id };
    const claimed = await prisma.$transaction(async (tx) => {
      await lockEngineeringCase(tx, { organizationId, ticketNumber });
      if (await tx.organizationAudit.findFirst({ where: delivery, select: { id: true } })) return false;
      const ticket = await getTicket(tx, { organizationId, ticketNumber });
      const valid = ticket && isOriginatingWhatsAppCase(ticket) && payload?.channel === "WHATSAPP" &&
        payload.destination === ticket.contactPhone && payload.originatingMessageId === ticket.sourceMessageId &&
        Boolean(normalize(payload.body));
      await audit(tx, {
        ...delivery,
        action: valid ? "SUPPORT_OUTBOUND_CLAIMED" : "SUPPORT_OUTBOUND_BLOCKED",
        newValue: { ticketNumber },
      });
      return valid;
    });
    if (!claimed) continue;

    let action = "SUPPORT_OUTBOUND_UNCERTAIN";
    let providerMessageId;
    try {
      const result = await sendWhatsAppText({
        to: payload.destination,
        body: payload.body,
        replyTo: payload.originatingMessageId,
      });
      providerMessageId = result.data?.messages?.[0]?.id;
      if (providerMessageId) action = "SUPPORT_OUTBOUND_PROVIDER_ACCEPTED";
      else if (!result.configured) action = "SUPPORT_OUTBOUND_BLOCKED";
    } catch (error) {
      if (error.httpStatus >= 400 && error.httpStatus < 500) action = "SUPPORT_OUTBOUND_PROVIDER_REJECTED";
    }
    await audit(prisma, {
      ...delivery,
      action,
      newValue: { ticketNumber, ...(providerMessageId ? { providerMessageId } : {}) },
    });
  }
}

function createSupportWhatsAppScheduler({ prisma }) {
  let timer;
  let running = false;

  async function run() {
    if (running) return;
    running = true;
    try {
      await deliverQueuedWhatsAppUpdates(prisma);
    } catch {
      console.error("CHRiS Support Desk WhatsApp delivery worker failed.");
    } finally {
      running = false;
    }
  }

  return {
    start() {
      if (timer || process.env.SUPPORT_WHATSAPP_DELIVERY_ENABLED !== "true") return;
      void run();
      timer = setInterval(run, 60_000);
      timer.unref?.();
    },
  };
}

async function sendWhatsAppText({ to, body, replyTo }) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const graphVersion = normalize(process.env.WHATSAPP_GRAPH_VERSION);
  if (!token || !phoneNumberId || !graphVersion) {
    return { configured: false, reason: "WHATSAPP_OUTBOUND_NOT_CONFIGURED" };
  }
  const response = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body },
      ...(replyTo ? { context: { message_id: replyTo } } : {}),
    }),
  });
  if (!response.ok) {
    const error = new Error(`WHATSAPP_SEND_FAILED:${response.status}`);
    error.httpStatus = response.status;
    throw error;
  }
  return { configured: true, data: await response.json() };
}

module.exports = {
  ENTITY_TICKET,
  ENTITY_MESSAGE,
  ENTITY_KNOWLEDGE,
  createTicket,
  listTickets,
  listAllTickets,
  listRequesterTickets,
  getTicket,
  getMessages,
  addMessage,
  updateTicket,
  escalateToEngineering,
  recordRequesterValidation,
  parseWhatsAppValidationReply,
  recordWhatsAppValidation,
  updateSupportOperatorTicket,
  linkGitHubIssue,
  sendWhatsAppText,
  createSupportWhatsAppScheduler,
  deliverQueuedWhatsAppUpdates,
  recordWhatsAppDeliveryReceipt,
  getWhatsAppDeliveryHistory,
};
