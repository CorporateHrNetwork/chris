"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { configured, sendRecoveryEmail } = require("../src/services/passwordRecoveryEmailService");

const env = {
  RESEND_API_KEY: "fake-test-key",
  CHRIS_RECOVERY_FROM: "CHRiS <noreply@crnetwork.com.ng>",
  CHRIS_RECOVERY_WEB_ORIGIN: "https://chris-compliance-staging-web.onrender.com",
};
const raw = "a".repeat(64);

test("not configured without sender credentials and recovery origin", () => {
  assert.equal(configured({}), false);
  assert.equal(configured({ ...env, RESEND_API_KEY: "" }), false);
  assert.equal(configured({ ...env, CHRIS_RECOVERY_WEB_ORIGIN: "http://localhost:1234" }), false);
});

test("single-use recovery message goes only to registered recipient", async () => {
  let payload = null;
  const result = await sendRecoveryEmail({
    to: "registered@example.com", token: raw, organizationSlug: "test-tenant", env,
    transport: async (_url, options) => {
      payload = JSON.parse(options.body);
      return { ok: true };
    },
  });
  assert.deepEqual(result, { delivered: true });
  assert.deepEqual(payload.to, ["registered@example.com"]);
  assert.match(payload.text, /15 minutes/);
  assert.match(payload.text, /reset-password/);
  assert.match(payload.text, new RegExp(raw));
  assert.equal(payload.to.includes("unverified@example.com"), false);
});

test("delivery failures return no token", async () => {
  const result = await sendRecoveryEmail({
    to: "registered@example.com", token: raw, organizationSlug: "test-tenant", env,
    transport: async () => ({ ok: false }),
  });
  assert.deepEqual(result, { delivered: false, reason: "DELIVERY_FAILED" });
  assert.equal("token" in result, false);
});

test("disallows malformed token or unconfigured delivery", async () => {
  assert.deepEqual(await sendRecoveryEmail({ to: "a@b.com", token: raw, env: {} }), {delivered:false,reason:"NOT_CONFIGURED"});
  await assert.rejects(
    sendRecoveryEmail({ to: "a@b.com", token: "bad", env, transport: async()=>({ok:true}) }),
    /token format/,
  );
});
