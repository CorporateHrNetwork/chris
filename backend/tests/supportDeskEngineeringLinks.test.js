const assert = require("node:assert/strict");
const test = require("node:test");
const {
  escalateToEngineering,
  linkGitHubIssue,
  recordRequesterValidation,
  recordWhatsAppValidation,
} = require("../src/services/supportDeskService");

const zermatt = { organizationId: "fixture-zermatt", ticketNumber: "fixture-case" };
const secondTenant = { ...zermatt, organizationId: "fixture-second-tenant" };
const legacyUrl = "https://github.com/CorporateHrNetwork/chris/issues/388";

function fixture(ticket) {
  const messages = [];
  const outbound = [];
  const events = [{ ...zermatt, entityId: zermatt.ticketNumber, newValue: ticket }];
  const prisma = {
    $transaction: (operation) => operation(prisma),
    $queryRaw: async () => [],
    organizationAudit: {
      findMany: async ({ where }) => (where.entityType === "SupportMessage" ? messages : events).filter(
        (event) => event.organizationId === where.organizationId && event.entityId === where.entityId,
      ),
      create: async ({ data }) => {
        if (data.entityType === "SupportTicket") events.push(data);
        if (data.entityType === "SupportMessage") messages.push(data);
        if (data.entityType === "SupportOutbound") outbound.push(data);
      },
    },
  };
  return { prisma, events, messages, outbound };
}

test("preserves the legacy issue, links a second issue once, and scopes links to the case tenant", async () => {
  const { prisma, events } = fixture({
    status: "ESCALATED",
    githubIssueNumber: 388,
    githubIssueUrl: legacyUrl,
  });

  const updated = await linkGitHubIssue(prisma, { ...zermatt, issueNumber: "389" });
  assert.deepEqual(updated.ticket.githubIssues.map(({ number }) => number), [388, 389]);
  assert.equal(updated.ticket.githubIssueUrl, legacyUrl);

  await linkGitHubIssue(prisma, { ...zermatt, issueNumber: "389" });
  await assert.rejects(linkGitHubIssue(prisma, { ...secondTenant, issueNumber: "389" }), {
    message: "SUPPORT_TICKET_NOT_FOUND",
  });
  assert.equal(events.length, 2);
});

test("an uncertain GitHub response can be reconciled without a second create request", async (context) => {
  const previousToken = process.env.GITHUB_SUPPORT_TOKEN;
  process.env.GITHUB_SUPPORT_TOKEN = "synthetic-test-token";
  context.after(() => {
    if (previousToken === undefined) delete process.env.GITHUB_SUPPORT_TOKEN;
    else process.env.GITHUB_SUPPORT_TOKEN = previousToken;
  });
  const github = context.mock.method(globalThis, "fetch", async () => {
    throw new Error("Synthetic response timeout");
  });
  const { prisma } = fixture({ status: "TRIAGED" });

  await assert.rejects(escalateToEngineering(prisma, zermatt), { message: "Synthetic response timeout" });
  const pending = await escalateToEngineering(prisma, zermatt);
  assert.equal(pending.ticket.engineeringEscalationPending, true);

  await linkGitHubIssue(prisma, { ...zermatt, issueNumber: "388" });
  const reconciled = await escalateToEngineering(prisma, zermatt);
  assert.equal(reconciled.ticket.engineeringEscalationPending, false);
  assert.equal(reconciled.ticket.githubIssueUrl, legacyUrl);
  assert.equal(github.mock.callCount(), 1);
});

test("verified portal confirmation closes the case and records one client-visible closure message", async () => {
  const input = { ...zermatt, actorUserId: "requester", accepted: true };
  const { prisma, messages } = fixture({
    requesterUserId: input.actorUserId,
    status: "CLIENT_VALIDATION",
    channel: "CHRIS_CLIENT_PORTAL",
    resolutionSummary: "Corrected the fixture.",
  });

  await assert.rejects(recordRequesterValidation(prisma, { ...input, actorUserId: "other-user" }), {
    message: "SUPPORT_TICKET_NOT_FOUND",
  });
  const result = await recordRequesterValidation(prisma, input);
  assert.equal(result.ticket.status, "CLOSED");
  assert.ok(result.ticket.clientValidatedAt);
  assert.ok(result.ticket.closedAt);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].newValue.channel, "CHRIS_CLIENT_PORTAL");
  assert.equal(messages[0].newValue.sender, "CHRiS Resolution Agent");
  assert.equal(messages[0].newValue.visibility, "CLIENT");
  await recordRequesterValidation(prisma, input);
  assert.equal(messages.length, 1);
});

test("a requester can return an unsuccessful fix to active work", async () => {
  const input = { ...zermatt, actorUserId: "requester", accepted: false };
  const { prisma, messages } = fixture({
    requesterUserId: input.actorUserId,
    status: "CLIENT_VALIDATION",
    channel: "CHRIS_CLIENT_PORTAL",
  });

  const result = await recordRequesterValidation(prisma, input);
  assert.equal(result.ticket.status, "REOPENED");
  assert.equal(result.ticket.closedAt, null);
  assert.equal(result.ticket.clientValidatedAt, null);
  assert.equal(messages.length, 0);
});

test("WhatsApp confirmation closes the originating case once and queues a same-channel reply", async (t) => {
  const previous = process.env.SUPPORT_PILOT_ORGANIZATION_SLUG;
  process.env.SUPPORT_PILOT_ORGANIZATION_SLUG = "fixture-tenant";
  t.after(() => {
    if (previous === undefined) delete process.env.SUPPORT_PILOT_ORGANIZATION_SLUG;
    else process.env.SUPPORT_PILOT_ORGANIZATION_SLUG = previous;
  });

  const phone = "2348000000000";
  const { prisma, messages, outbound } = fixture({
    channel: "WHATSAPP",
    organizationSlug: "fixture-tenant",
    verifiedWhatsAppOrigin: true,
    sourceMessageId: "fixture-origin",
    contactPhone: phone,
    whatsAppValidationRequestedAt: "2026-12-07T12:00:00.000Z",
    status: "CLIENT_VALIDATION",
  });
  const input = {
    ...zermatt,
    sourceMessageId: "fixture-reply",
    accepted: true,
    from: phone,
    timestamp: Date.parse("2026-12-07T12:01:00.000Z") / 1000,
  };

  assert.equal(await recordWhatsAppValidation(prisma, { ...input, from: "2348000000001" }), null);
  assert.equal(await recordWhatsAppValidation(prisma, { ...input, timestamp: input.timestamp - 120 }), null);
  assert.equal(messages.length + outbound.length, 0);

  const result = await recordWhatsAppValidation(prisma, input);
  assert.equal(result.ticket.status, "CLOSED");
  assert.equal(await recordWhatsAppValidation(prisma, input), null);
  assert.equal(messages.length, 1);
  assert.equal(outbound.length, 1);
  assert.equal(outbound[0].newValue.destination, phone);
  assert.equal(outbound[0].newValue.milestone, "CLOSED");
});
