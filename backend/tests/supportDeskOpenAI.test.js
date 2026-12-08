const assert = require("node:assert/strict");
const { test } = require("node:test");
const { recommendSupportRoute } = require("../src/services/supportDeskOpenAI");

test("Support Desk routing sends only allowlisted metadata for opted-in cases", async (t) => {
  const keys = ["OPENAI_API_KEY", "OPENAI_SUPPORT_MODEL", "OPENAI_SUPPORT_TENANTS"];
  const original = keys.map((key) => process.env[key]);
  t.after(() => keys.forEach((key, index) => {
    if (original[index] === undefined) delete process.env[key];
    else process.env[key] = original[index];
  }));
  process.env.OPENAI_API_KEY = "synthetic-key";
  process.env.OPENAI_SUPPORT_MODEL = "synthetic-model";
  process.env.OPENAI_SUPPORT_TENANTS = "fictional-tenant";

  const request = {
    organizationSlug: "fictional-tenant",
    privacySafe: true,
    triage: {
      category: "BUG",
      severity: "P3_MEDIUM",
      module: "unrecognized module containing private text",
      missingInformation: ["private case details"],
      needsEngineering: true,
    },
  };

  const fetchMock = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.store, false);
    assert.deepEqual(JSON.parse(payload.input), {
      category: "BUG",
      priority: "P3_MEDIUM",
      module: "general",
      informationMissing: true,
      engineeringSuggested: true,
    });
    assert.equal(JSON.stringify(payload).includes(request.organizationSlug), false);
    return {
      ok: true,
      json: async () => ({ output: [{ content: [
        { type: "output_text", text: JSON.stringify({ route: "REQUEST_INFORMATION" }) },
      ] }] }),
    };
  });

  assert.equal(await recommendSupportRoute({ ...request, organizationSlug: "other-tenant" }), null);
  assert.equal(await recommendSupportRoute({ ...request, privacySafe: false }), null);
  assert.equal(await recommendSupportRoute({
    ...request,
    triage: { ...request.triage, severity: "P1_CRITICAL" },
  }), null);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(await recommendSupportRoute(request), "REQUEST_INFORMATION");
  assert.equal(fetchMock.mock.callCount(), 1);

  fetchMock.mock.mockImplementation(async () => { throw new Error("provider unavailable"); });
  assert.equal(await recommendSupportRoute(request), null);
});
