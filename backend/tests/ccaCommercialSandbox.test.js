"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { PERMISSIONS } = require("../src/cca/controlPlanePolicy");
const { SERVICES } = require("../src/cca/serviceCataloguePolicy");
const { createCommercialSandbox } = require("../src/cca/commercialSandbox");

function actor(principalId, tenantId, ...grants) {
  return {
    accepted: true, platformIdentityVerified: true, platformScope: "CCA", principalId,
    platformGrants: grants, tenantGrants: { [tenantId]: grants },
  };
}
const tenant = "demo-chris";
const manager = actor("manager", tenant, PERMISSIONS.LIFECYCLE_MANAGE, PERMISSIONS.LIFECYCLE_READ);
const approver = actor("approver", tenant, PERMISSIONS.APPROVALS_GRANT);
const billing = actor("billing", tenant, PERMISSIONS.BILLING_MANAGE, PERMISSIONS.BILLING_READ, PERMISSIONS.LIFECYCLE_READ);
const auditor = actor("auditor", tenant, PERMISSIONS.AUDIT_READ);

test("CHRiS is the first-party sandbox tenant and all eight services provision using simulation", () => {
  assert.throws(() => createCommercialSandbox({ mode: "production" }), /SANDBOX_REQUIRED/);
  const sandbox = createCommercialSandbox({ mode: "FICTIONAL" });
  assert.equal(sandbox.customerDashboard(manager, tenant).tenant.firstParty, true);
  for (const [index, code] of Object.keys(SERVICES).entries()) {
    const key = "order-key-" + index;
    const request = sandbox.requestSubscription(manager, tenant, code, key);
    assert.deepEqual(sandbox.requestSubscription(manager, tenant, code, key), request);
    const approved = sandbox.approveSubscription(approver, tenant, key);
    assert.equal(approved.state, "SIMULATED_ACTIVE");
    assert.match(approved.simulatedResourceId, /^demo-/);
    assert.deepEqual(sandbox.approveSubscription(approver, tenant, key), approved);
    const invoice = sandbox.issueInvoice(billing, tenant, approved.id, "2026-12");
    assert.equal(invoice.payable, false);
    assert.deepEqual(sandbox.issueInvoice(billing, tenant, approved.id, "2026-12"), invoice);
  }
  assert.equal(sandbox.customerDashboard(billing, tenant).invoices.length, 8);
  assert.equal(sandbox.customerDashboard(manager, tenant).invoices.length, 0);
  assert.equal(sandbox.administrativeActivity(auditor, tenant).length, 24);
});

test("fictional onboarding and billing enforce tenant scope and independent approval", () => {
  const sandbox = createCommercialSandbox({ mode: "FICTIONAL" });
  const other = "demo-cedar";
  const cedar = actor("cedar", other, PERMISSIONS.LIFECYCLE_MANAGE, PERMISSIONS.LIFECYCLE_READ,
    PERMISSIONS.APPROVALS_GRANT, PERMISSIONS.BILLING_MANAGE, PERMISSIONS.AUDIT_READ);
  assert.equal(sandbox.registerTenant(cedar, other).firstParty, false);
  assert.throws(() => sandbox.registerTenant(cedar, "live-tenant"), /FICTIONAL_TENANT_REQUIRED/);
  const key = "same-order";
  sandbox.requestSubscription(manager, tenant, "DNS_MANAGEMENT", key);
  sandbox.requestSubscription(cedar, other, "MONITORING_SUPPORT", key);
  assert.throws(() => sandbox.requestSubscription(cedar, other, "SSL_TLS_CERTIFICATE", key), /KEY_CONFLICT/);
  assert.throws(() => sandbox.approveSubscription(cedar, other, key), /INDEPENDENT_APPROVAL/);
  const service = sandbox.approveSubscription(approver, tenant, key);
  assert.throws(() => sandbox.issueInvoice(cedar, other, service.id, "2026-12"), /INVOICE_INVALID/);
  assert.throws(() => sandbox.customerDashboard(cedar, tenant), /SCOPE_DENIED/);
  assert.throws(() => sandbox.administrativeActivity(cedar, tenant), /SCOPE_DENIED/);
});

test("loopback sandbox serves the commercial dashboard and rejects untrusted writes", async t => {
  const { createServer } = require("../../tools/cca-local-demo/server");
  const server = createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const root = "http://127.0.0.1:" + server.address().port;
  const action = (body, origin = root) => fetch(root + "/api/commercial", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ tenantId: tenant, ...body }),
  });
  assert.equal((await fetch(root + "/commercial")).status, 200);
  assert.equal((await action({ action: "ONBOARD" }, "https://untrusted.example")).status, 403);
  const requestKey = "dashboard-order";
  assert.equal((await action({ action: "REQUEST", serviceCode: "BACKUP_RECOVERY", requestKey })).status, 200);
  const pending = await (await fetch(root + "/api/commercial?tenant=" + tenant)).json();
  assert.equal(pending.customer.pendingRequests[0].requestKey, requestKey);
  const approved = await (await action({ action: "APPROVE", requestKey })).json();
  assert.equal(approved.data.state, "SIMULATED_ACTIVE");
  for (const health of ["UNAVAILABLE", "UNAVAILABLE", "HEALTHY"]) {
    assert.equal((await action({ action: "HEALTH", subscriptionId: approved.data.id, health })).status, 200);
  }
  assert.equal((await action({ action: "INVOICE", subscriptionId: approved.data.id, period: "2026-12" })).status, 200);
  const backup = await (await action({ action: "BACKUP", subscriptionId: approved.data.id })).json();
  assert.equal(backup.data.verified, false);
  assert.equal((await action({ action: "RESTORE", tenantId: "demo-cedar", backupId: backup.data.id })).status, 400);
  const restore = await (await action({ action: "RESTORE", backupId: backup.data.id })).json();
  assert.equal(restore.data.verified, true);
  const dashboard = await (await fetch(root + "/api/commercial?tenant=" + tenant)).json();
  assert.equal(dashboard.customer.pendingRequests.length, 0);
  assert.equal(dashboard.customer.incidents.length, 1);
  assert.equal(dashboard.customer.incidents[0].state, "RESOLVED");
  assert.equal(dashboard.customer.services[0].health, "HEALTHY");
  assert.equal(dashboard.customer.invoices[0].payable, false);
  assert.equal(dashboard.customer.recoveryExercises[0].verified, true);
  assert.equal(dashboard.activity.filter(event => event.action === "SIMULATED_UNAVAILABLE").length, 1);
  const unrelated = await (await fetch(root + "/api/commercial?tenant=demo-cedar")).json();
  assert.equal(unrelated.code, "CCA_FICTIONAL_TENANT_NOT_ENROLLED");
});

test("managed PostgreSQL suspension, restoration and decommission enforce lifecycle approvals", () => {
  const sandbox = createCommercialSandbox({ mode: "FICTIONAL" });
  const order = sandbox.requestSubscription(manager, tenant, "MANAGED_POSTGRESQL", "postgres-lifecycle");
  sandbox.approveSubscription(approver, tenant, "postgres-lifecycle");
  const move = (actor, action) => sandbox.changeServiceState(actor, tenant, order.id, action);
  assert.throws(() => move(manager, "SUSPEND"), /SCOPE_DENIED/);
  assert.throws(() => move(approver, "DECOMMISSION"), /LIFECYCLE_INVALID/);
  assert.equal(move(approver, "SUSPEND").state, "SIMULATED_SUSPENDED");
  assert.throws(() => sandbox.issueInvoice(billing, tenant, order.id, "2026-12"), /INVOICE_INVALID/);
  assert.equal(move(approver, "RESTORE_SERVICE").state, "SIMULATED_ACTIVE");
  assert.equal(move(approver, "SUSPEND").state, "SIMULATED_SUSPENDED");
  assert.equal(move(approver, "DECOMMISSION").state, "SIMULATED_DECOMMISSIONED");
  assert.throws(() => move(approver, "RESTORE_SERVICE"), /LIFECYCLE_INVALID/);
  assert.equal(sandbox.administrativeActivity(auditor, tenant).length, 6);
});

test("fictional customer identity needs independent approval and cannot be reactivated after revocation", () => {
  const sandbox = createCommercialSandbox({ mode: "FICTIONAL" });
  const alias = "demo-customer-user";
  const invite = sandbox.inviteCustomer(manager, tenant, alias);
  assert.equal(invite.state, "SIMULATED_INVITED");
  assert.deepEqual(sandbox.inviteCustomer(manager, tenant, alias), invite);
  const conflicted = actor("manager", tenant, PERMISSIONS.APPROVALS_GRANT);
  assert.throws(() => sandbox.changeCustomerAccess(conflicted, tenant, alias, "CONFIRM_FICTIONAL_MFA"), /INDEPENDENT_APPROVAL/);
  assert.throws(() => sandbox.changeCustomerAccess(approver, tenant, alias, "REVOKE_CUSTOMER"), /TRANSITION_INVALID/);
  assert.equal(sandbox.changeCustomerAccess(approver, tenant, alias, "CONFIRM_FICTIONAL_MFA").state, "SIMULATED_ACTIVE");
  assert.equal(sandbox.changeCustomerAccess(approver, tenant, alias, "REVOKE_CUSTOMER").state, "SIMULATED_REVOKED");
  assert.throws(() => sandbox.changeCustomerAccess(approver, tenant, alias, "CONFIRM_FICTIONAL_MFA"), /TRANSITION_INVALID/);
  assert.equal(sandbox.customerDashboard(manager, tenant).identities[0].id, invite.id);
  assert.equal(sandbox.administrativeActivity(auditor, tenant).length, 3);
});

test("encrypted SQLite state survives restart, retaining approval, invoice, audit and recovery", t => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { openCommercialStore } = require("../src/cca/commercialStore");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cca-commercial-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const keyHex = "a".repeat(64);
  let store = openCommercialStore({ directory, keyHex });
  const start = createCommercialSandbox({ mode: "FICTIONAL", store });
  const order = start.requestSubscription(manager, tenant, "BACKUP_RECOVERY", "persistent-order");
  start.approveSubscription(approver, tenant, order.requestKey);
  const invoice = start.issueInvoice(billing, tenant, order.id, "2026-12");
  const backup = start.backUp(manager, tenant, order.id);
  start.inviteCustomer(manager, tenant, "demo-restart-check");
  store.close();
  assert.equal(fs.readFileSync(path.join(directory, "commercial.sqlite")).includes(Buffer.from("demo-restart-check")), false);
  assert.throws(() => openCommercialStore({ directory, keyHex: "b".repeat(64) }), /AUTHENTICATION_FAILED/);
  store = openCommercialStore({ directory, keyHex });
  try {
    const restarted = createCommercialSandbox({ mode: "FICTIONAL", store });
    assert.deepEqual(restarted.issueInvoice(billing, tenant, order.id, "2026-12"), invoice);
    assert.equal(restarted.verifyRestore(approver, tenant, backup.id).verified, true);
    const settled = restarted.settleFictionalInvoice(billing, tenant, invoice.id);
    assert.equal(settled.state, "SIMULATED_SETTLED");
    assert.equal(settled.payable, false);
    assert.deepEqual(restarted.settleFictionalInvoice(billing, tenant, invoice.id), settled);
    assert.equal(restarted.customerDashboard(manager, tenant).identities[0].alias, "demo-restart-check");
    assert.equal(restarted.administrativeActivity(auditor, tenant).length, 7);
  } finally { store.close(); }
});

test("commercial store rotates keys and restores an independently encrypted backup", t => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { openCommercialStore } = require("../src/cca/commercialStore");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cca-commercial-recovery-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  const destination = path.join(root, "backup");
  const oldKey = "a".repeat(64);
  const newKey = "b".repeat(64);
  const backupKey = "c".repeat(64);
  const store = openCommercialStore({ directory: source, keyHex: oldKey });
  try {
    const sandbox = createCommercialSandbox({ mode: "FICTIONAL", store });
    sandbox.inviteCustomer(manager, tenant, "demo-recovered-user");
    store.backupTo({ directory: destination, keyHex: backupKey });
    assert.throws(() => store.backupTo({ directory: destination, keyHex: backupKey }), { code: "EEXIST" });
    store.rotateKey(newKey);
    sandbox.inviteCustomer(manager, tenant, "demo-after-backup");
  } finally {
    store.close();
  }

  assert.throws(() => openCommercialStore({ directory: source, keyHex: oldKey }), /AUTHENTICATION_FAILED/);
  assert.throws(() => openCommercialStore({ directory: destination, keyHex: newKey }), /AUTHENTICATION_FAILED/);
  const reopened = openCommercialStore({ directory: source, keyHex: newKey });
  const restored = openCommercialStore({ directory: destination, keyHex: backupKey });
  try {
    const live = createCommercialSandbox({ mode: "FICTIONAL", store: reopened });
    const recovery = createCommercialSandbox({ mode: "FICTIONAL", store: restored });
    assert.equal(live.customerDashboard(manager, tenant).identities.length, 2);
    assert.deepEqual(recovery.customerDashboard(manager, tenant).identities.map(row => row.alias), ["demo-recovered-user"]);
  } finally {
    reopened.close();
    restored.close();
  }
});

test("fictional provider retries with one request ID and never bills a failed provision", () => {
  const calls = [];
  const sandbox = createCommercialSandbox({
    mode: "FICTIONAL",
    provider: { provision(input) {
      assert.equal(input.mode, "FICTIONAL");
      assert.equal(input.tenantId, tenant);
      calls.push(input);
      if (input.attempt === 1 || input.serviceCode === "DNS_MANAGEMENT") {
        return { status: "RETRYABLE_FAILURE" };
      }
      return { status: "PROVISIONED", resourceId: "demo-" + input.requestId };
    } },
  });
  const order = sandbox.requestSubscription(manager, tenant, "MANAGED_POSTGRESQL", "recover-order");
  const active = sandbox.approveSubscription(approver, tenant, order.requestKey);
  assert.equal(active.state, "SIMULATED_ACTIVE");
  assert.deepEqual(calls.map(({ requestId, attempt }) => [requestId, attempt]), [[order.id, 1], [order.id, 2]]);
  sandbox.approveSubscription(approver, tenant, order.requestKey);
  assert.equal(calls.length, 2);
  const doomed = sandbox.requestSubscription(manager, tenant, "DNS_MANAGEMENT", "failed-order");
  const failed = sandbox.approveSubscription(approver, tenant, doomed.requestKey);
  assert.equal(failed.state, "SIMULATED_PROVISIONING_FAILED");
  assert.deepEqual(sandbox.approveSubscription(approver, tenant, doomed.requestKey), failed);
  assert.equal(calls.length, 5);
  assert.throws(() => sandbox.issueInvoice(billing, tenant, doomed.id, "2026-12"), /FICTIO.*INVOICE_INVALID/);
  assert.equal(sandbox.administrativeActivity(auditor, tenant).filter(event =>
    event.action === "SIMULATED_PROVISIONING_ATTEMPT_FAILED").length, 4);
});
