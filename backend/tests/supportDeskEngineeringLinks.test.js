const assert = require("node:assert/strict");
const test = require("node:test");
const {
  escalateToEngineering,
  linkGitHubIssue,
} = require("../src/services/supportDeskService");

const zermatt = { organizationId: "fixture-zermatt", ticketNumber: "fixture-case" };
const secondTenant = { ...zermatt, organizationId: "fixture-second-tenant" };
const legacyUrl = "https://github.com/CorporateHrNetwork/chris/issues/388";

function fixture(ticket) {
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
      },
    },
  };
  return { prisma, events };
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
