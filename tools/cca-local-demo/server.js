"use strict";
/**
 * Local-only CCA prototype. No CHRiS app routes, database, or live users.
 * IMPORTANT: demo personas are NOT authentication. NEVER deploy to the internet.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createSyntheticSupportWorkflow } = require("../../backend/src/cca/syntheticSupportWorkflow");
const { derivePlatformContext } = require("../../backend/src/cca/platformDirectoryPolicy");
const { createCommercialDemo } = require("./commercialDemo");
const { createLocalSnapshotStore } = require("./localSnapshotStore");

const HOST = "127.0.0.1";
const TENANTS = Object.freeze([
  { id: "demo-cedar", name: "Cedar Demo Services", requester: "cedar-requester" },
  { id: "demo-atlas", name: "Atlas Demo Works", requester: "atlas-requester" },
]);

function platformContext(id, role, tenantId) {
  return derivePlatformContext({
    sessionResult: { accepted: true, platformPrincipalId: id, sessionId: "demo-session-" + id },
    principal: { id, active: true },
    assignments: [
      { assignmentId: id + "-p", principalId: id, active: true, scope: "PLATFORM", role },
      { assignmentId: id + "-t", principalId: id, active: true, scope: "TENANT", role, tenantId },
    ],
  });
}

function createDemoState(savedSnapshot) {
  if (savedSnapshot && (!savedSnapshot.workflow || !Array.isArray(savedSnapshot.index)))
    throw new Error("CCA_INVALID_DEMO_SNAPSHOT");
  const flow = createSyntheticSupportWorkflow(savedSnapshot?.workflow);
  const index = new Map();
  if (savedSnapshot) {
    for (const pair of savedSnapshot.index) {
      if (!Array.isArray(pair) || pair.length !== 2 ||
          typeof pair[0] !== "string" ||
          !TENANTS.some(t => t.id === pair[1])) throw new Error("CCA_INVALID_DEMO_INDEX");
      if (index.has(pair[0]) || !savedSnapshot.workflow.cases.some(c => c.id === pair[0] && c.tenantId === pair[1]))
        throw new Error("CCA_INVALID_DEMO_INDEX");
      index.set(pair[0], pair[1]);
    }
    if (index.size !== savedSnapshot.workflow.cases.length) throw new Error("CCA_INCOMPLETE_DEMO_INDEX");
  }
  function submit(tenantId, description, requestId = crypto.randomUUID()) {
    const tenant = TENANTS.find(t => t.id === tenantId);
    if (!tenant) return { ok: false, code: "UNKNOWN_DEMO_TENANT" };
    const result = flow.submit({
      channel: "CHRIS_PORTAL",
      payload: { description, idempotencyKey: requestId },
      identity: { verified: true, channel: "CHRIS_PORTAL", tenantId, subjectId: tenant.requester, tenantActive: true }
    });
    if (result.ok) index.set(result.case.id, tenant.id);
    return result;
  }
  // Fictional seeded cases; no integration with the live CHRiS demo tenants.
  if (!savedSnapshot) {
    submit("demo-cedar", "Synthetic onboarding request: explain the employee record workflow.");
    submit("demo-atlas", "Synthetic support request: report filtering needs clarification.");
  }

  function state(scope) {
    const cases = [...index].filter(([, tenantId]) => !scope || tenantId === scope).map(([id, tenantId]) => {
      const context = platformContext("demo-reader", "SERVICE_AGENT", tenantId);
      return flow.getCase({ caseId: id, context }).case;
    });
    return { ok: true, demonstration: true, tenants: TENANTS.filter(tenant => !scope || tenant.id === scope), cases,
      notice: "FICTIONAL DATA ONLY — NOT CONNECTED TO CHRiS PRODUCTION" };
  }
  function operate({ caseId, operation, recommendation, resolution }) {
    const tenantId = index.get(caseId);
    if (!tenantId) return { ok: false, code: "CASE_NOT_FOUND" };
    const context = platformContext("demo-support", "SERVICE_AGENT", tenantId);
    if (operation === "CONFIRM") {
      const tenant = TENANTS.find(t => t.id === tenantId);
      return flow.clientConfirm({ caseId, verifiedTenantId: tenantId, verifiedSubjectId: tenant.requester });
    }
    const approval = operation === "APPROVE" ? {
      approverId: "demo-independent-approver",
      context: platformContext("demo-independent-approver", "PLATFORM_APPROVER", tenantId),
      reference: "DEMO-APPROVAL-" + crypto.randomUUID().slice(0, 8)
    } : undefined;
    return flow.act({ caseId, operation, context, approval, recommendation, resolution });
  }
  function simulate(tenantId, actor, { caseId, version, operation, text }) {
    if (index.get(caseId) !== tenantId) return { ok: false, code: "CASE_NOT_FOUND" };
    const context = platformContext(actor, "SERVICE_AGENT", tenantId);
    const { case: ticket } = flow.getCase({ caseId, context });
    if (ticket.version !== version) return { ok: false, code: "CASE_CHANGED" };
    const tenant = TENANTS.find(t => t.id === tenantId);
    const client = { caseId, verifiedTenantId: tenantId, verifiedSubjectId: tenant.requester };
    if (operation === "CONFIRM") return flow.clientConfirm(client);
    if (operation === "REPLY") return flow.clientReply({ ...client, reply: text });
    if (operation === "APPROVE" && (typeof ticket.recommendation !== "string" || !ticket.recommendation.trim()))
      return { ok: false, code: "REVIEW_RESPONSE_REQUIRED" };
    const action = { caseId, context, operation, recommendation: text, reason: text };
    if (["APPROVE", "RETURN"].includes(operation)) {
      const approverId = "demo-independent-approver";
      action.approval = { approverId, context: platformContext(approverId, "PLATFORM_APPROVER", tenantId),
        reference: "DEMO-APPROVAL-" + crypto.randomUUID().slice(0, 8) };
    }
    const result = flow.act(action);
    if (!result.ok || operation !== "APPROVE") return result;
    return flow.act({ caseId, context, operation: "RESOLVE", resolution: ticket.recommendation });
  }

  function audit(caseId) {
    const tenantId = index.get(caseId);
    if (!tenantId) return { ok: false, code: "CASE_NOT_FOUND" };
    return flow.getEvents({ caseId, context: platformContext("demo-audit-reader", "SERVICE_AGENT", tenantId) });
  }
  function exportSnapshot() {
    return { workflow: flow.exportSnapshot(), index: [...index.entries()] };
  }
  return Object.freeze({ state, submit, operate, simulate, audit, exportSnapshot });
}

/** Persist before acknowledging a successful mutation. Restore the previous
 * in-memory state if disk writing fails, instead of reporting false success. */
function createDurableDemoState({ dataDir } = {}) {
  const store = createLocalSnapshotStore({ dataDir });
  const existing = store.load();
  let demo = createDemoState(existing || undefined);
  const initial = demo.exportSnapshot();
  if (!existing || initial.workflow.events.length !== existing.workflow.events.length) store.save(initial);
  function mutation(method, ...args) {
    const previous = demo.exportSnapshot();
    const result = demo[method](...args);
    if (!result.ok || result.replayed) return result;
    try {
      store.save(demo.exportSnapshot());
      return result;
    } catch {
      demo = createDemoState(previous);
      return { ok: false, code: "CCA_LOCAL_SAVE_FAILED" };
    }
  }
  return Object.freeze({
    state: (tenantId) => demo.state(tenantId),
    audit: (caseId) => demo.audit(caseId),
    submit: (tenantId, description, requestId) => mutation("submit", tenantId, description, requestId),
    operate: (operation) => mutation("operate", operation),
    simulate: (tenantId, actor, action) => mutation("simulate", tenantId, actor, action),
    storageInfo: () => ({ primary: store.primary, backup: store.backup }),
  });
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (raw.length > 16000) { reject(new Error("BODY_TOO_LARGE")); req.destroy(); }
    });
    req.on("end", () => {
      try { resolve(JSON.parse(raw || "{}")); } catch { reject(new Error("INVALID_JSON")); }
    });
    req.on("error", reject);
  });
}
function send(res, code, data) {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  });
  res.end(JSON.stringify(data));
}

function createServer(demo = createDemoState(), { commercialStore } = {}) {
  const commercial = createCommercialDemo({ store: commercialStore });
  const commercialError = error => /^CCA_[A-Z_]+$/.test(error.message)
    ? error.message : "CCA_COMMERCIAL_UNAVAILABLE";
  const html = path.join(__dirname, "index.html");
  const js = path.join(__dirname, "client.js");
  return http.createServer(async (req, res) => {
    const host = (req.headers.host || "").split(":")[0];
    if (!["127.0.0.1", "localhost"].includes(host)) return send(res, 403, { ok: false, code: "LOCAL_ONLY" });
    const url = new URL(req.url, "http://localhost");
    const origin = req.headers.origin;
    if (origin && !["http://127.0.0.1:" + req.socket.localPort, "http://localhost:" + req.socket.localPort].includes(origin)) {
      return send(res, 403, { ok: false, code: "INVALID_ORIGIN" });
    }
    const staticPages = Object.freeze({
      "/": html, "/client.js": js,
      "/control-centre": path.join(__dirname, "control-centre.html"),
      "/control-centre.js": path.join(__dirname, "control-centre.js"),
      "/commercial": path.join(__dirname, "commercial.html"),
      "/commercial.js": path.join(__dirname, "commercial.js"),
    });
    if (req.method === "GET" && Object.prototype.hasOwnProperty.call(staticPages, url.pathname)) {
      const isJS = url.pathname.endsWith(".js");
      res.writeHead(200, { "Content-Type": isJS ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8",
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
      return fs.createReadStream(staticPages[url.pathname]).pipe(res);
    }
    if (req.method === "GET" && url.pathname === "/api/commercial") {
      try { return send(res, 200, commercial.state(url.searchParams.get("tenant"))); }
      catch (error) { return send(res, 400, { ok: false, code: commercialError(error) }); }
    }
    if (req.method === "GET" && url.pathname === "/api/state") return send(res, 200, demo.state());
    if (req.method === "GET" && url.pathname === "/api/audit")
      return send(res, 200, demo.audit(url.searchParams.get("caseId")));
    if (req.method === "POST" && ["/api/submit", "/api/act", "/api/commercial"].includes(url.pathname)) {
      if (!origin) return send(res, 403, { ok: false, code: "ORIGIN_REQUIRED" });
      if (!String(req.headers["content-type"] || "").startsWith("application/json")) {
        return send(res, 415, { ok: false, code: "JSON_REQUIRED" });
      }
      try {
        const body = await parseBody(req);
        if (url.pathname === "/api/commercial") {
          return send(res, 200, { ok: true, data: commercial.act(body) });
        }
        const result = url.pathname === "/api/submit"
          ? demo.submit(body.tenantId, body.description)
          : demo.operate(body);
        return send(res, result.ok ? 200 : 400, result);
      } catch (e) {
        const code = url.pathname === "/api/commercial" ? commercialError(e) : e.message;
        return send(res, 400, { ok: false, code });
      }
    }
    return send(res, 404, { ok: false, code: "NOT_FOUND" });
  });
}

if (require.main === module) {
  let demo;
  let commercialStore;
  try {
    demo = createDurableDemoState();
    const directory = process.env.CCA_COMMERCIAL_DATA_DIR;
    const keyHex = process.env.CCA_COMMERCIAL_STORE_KEY;
    if (directory || keyHex) {
      const { openCommercialStore } = require("../../backend/src/cca/commercialStore");
      commercialStore = openCommercialStore({ directory, keyHex });
    }
  }
  catch (error) {
    console.error("CCA local persistence unavailable; no server started:", error.message);
    process.exitCode = 1;
  }
  if (demo && !process.exitCode) {
  const server = createServer(demo, { commercialStore });
  if (commercialStore) server.once("close", () => commercialStore.close());
  const port = Number(process.env.CCA_LOCAL_PORT || 4179);
  server.listen(port, HOST, () => {
    console.log("CCA fictional local prototype: http://" + HOST + ":" + server.address().port);
    console.log("Fictional cases saved locally. No CHRiS production connection.");
    console.log("Local data: " + demo.storageInfo().primary);
    console.log("Close with Ctrl+C.");
  });
  }
}
module.exports = { createServer, createDemoState, createDurableDemoState, HOST };
