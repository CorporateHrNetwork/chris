const assert = require("node:assert/strict");
const test = require("node:test");
const {
  escalateToEngineering,
  linkGitHubIssue,
  recordRequesterValidation,
} = require("../src/services/supportDeskService");

const zermatt = { organizationId: "fixture-zermatt", ticketNumber: "fixture-case" };
const secondTenant = { ...zermatt, organizationId: "fixture-second-tenant" };
const legacyUrl = "https://github.com/CorporateHrNetwork/chris/issues/388";

function fixture(ticket) {
  const messages = [];
  const events = [{ ...zermatt, entityId: zermatt.ticketNumber, newValue: ticket }];
  const prisma = {
    $transaction: (operation) => operation(prisma),
    $queryRaw: async () => [],
    organizationAudit: {
      findMany: async ({ where }) => events.filter(
        (event) => event.organizationId === where.organizationId && event.entityId === where.entityId,
      ),
      create: async ({ data }) => {
        if (data.entityType === "SupportTicket") events.push(data);
        if (data.entityType === "SupportMessage") messages.push(data);
      },
    },
  };
  return { prisma, events, messages };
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
