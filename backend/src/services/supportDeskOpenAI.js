const ROUTES = ["SUPPORT_REVIEW", "REQUEST_INFORMATION", "ENGINEERING_REVIEW"];
const CATEGORIES = new Set(["QUERY", "INCIDENT", "BUG", "ACCESS_ISSUE", "CONFIGURATION_REQUEST", "IMPROVEMENT_REQUEST", "DATA_ISSUE"]);
const MODULES = new Set(["general", "payroll", "employees", "leave", "attendance", "recruitment", "loans", "reports", "settings"]);

async function recommendSupportRoute({ organizationSlug, triage, privacySafe }) {
  const { OPENAI_API_KEY: key, OPENAI_SUPPORT_MODEL: model, OPENAI_SUPPORT_TENANTS: tenants } = process.env;
  const enabled = tenants?.split(",").some((slug) => slug.trim() === organizationSlug);
  if (!key || !model || !enabled || !privacySafe || !CATEGORIES.has(triage.category) ||
      !["P3_MEDIUM", "P4_LOW"].includes(triage.severity)) return null;

  // Keep case text, identifiers and contact details inside CHRiS.
  const metadata = {
    category: triage.category,
    priority: triage.severity,
    module: MODULES.has(triage.module) ? triage.module : "general",
    informationMissing: Boolean(triage.missingInformation?.length),
    engineeringSuggested: triage.needsEngineering === true,
  };
  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      signal: AbortSignal.timeout(2500),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        store: false,
        instructions: "Recommend a support queue from the metadata. Prefer requesting information when required details are missing. Recommend engineering review for adequately documented engineering cases. Otherwise recommend support review.",
        input: JSON.stringify(metadata),
        max_output_tokens: 256,
        text: { format: {
          type: "json_schema",
          name: "support_route",
          strict: true,
          schema: {
            type: "object",
            properties: { route: { type: "string", enum: ROUTES } },
            required: ["route"],
            additionalProperties: false,
          },
        } },
      }),
    });
    if (!response.ok) return null;
    const body = await response.json();
    const output = body.output?.flatMap((item) => item.content || []).find((part) => part.type === "output_text");
    const route = JSON.parse(output?.text || "{}").route;
    return ROUTES.includes(route) ? route : null;
  } catch {
    return null;
  }
}

module.exports = { recommendSupportRoute };
