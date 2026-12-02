"use strict";

/**
 * Email-only recovery transport. A reset token is never returned to a browser
 * in production and is sent only to the account's already registered email.
 * The operator must separately verify any alternate recovery destination.
 */
function configured(env = process.env) {
  return Boolean(
    String(env.RESEND_API_KEY || "").trim() &&
    /^.+@[^@]+\.[^@]+$/.test(String(env.CHRIS_RECOVERY_FROM || "").trim()) &&
    /^https:\/\/[^\s/]+(?:\/[^\s]*)?$/.test(String(env.CHRIS_RECOVERY_WEB_ORIGIN || "").trim())
  );
}

async function sendRecoveryEmail({ to, token, organizationSlug, env = process.env, transport = fetch }) {
  if (!configured(env)) return { delivered: false, reason: "NOT_CONFIGURED" };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return { delivered: false, reason: "INVALID_RECIPIENT" };
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid token format");
  const origin = new URL(env.CHRIS_RECOVERY_WEB_ORIGIN);
  if (origin.protocol !== "https:") throw new Error("Recovery origin requires HTTPS");
  const resetPage = new URL("/reset-password", origin).toString();
  const text = [
    "A password reset was requested for your CHRiS account.",
    "If you did not request it, ignore this message.",
    "",
    "Open the secure password reset form:",
    resetPage,
    "",
    "One-time recovery token (expires in 15 minutes):",
    token,
    "",
    "Do not share the recovery token. The organization for this request is:",
    organizationSlug
  ].join("\n");
  const response = await transport("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.CHRIS_RECOVERY_FROM,
      to: [to],
      subject: "CHRiS password recovery",
      text,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return { delivered: false, reason: "DELIVERY_FAILED" };
  return { delivered: true };
}

module.exports = { configured, sendRecoveryEmail };
