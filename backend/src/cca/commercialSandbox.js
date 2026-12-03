"use strict";

const { createCipheriv, createDecipheriv, randomBytes, randomUUID } = require("node:crypto");
const { PERMISSIONS, canAccessTenantCase } = require("./controlPlanePolicy");
const { SERVICES } = require("./serviceCataloguePolicy");

const firstParty = Object.freeze({ id: "demo-chris", name: "CHRiS", firstParty: true });
const transitions = Object.freeze({
  SUSPEND: { from: ["SIMULATED_ACTIVE"], to: "SIMULATED_SUSPENDED" },
  RESTORE_SERVICE: { from: ["SIMULATED_SUSPENDED"], to: "SIMULATED_ACTIVE" },
  DECOMMISSION: { from: ["SIMULATED_SUSPENDED"], to: "SIMULATED_DECOMMISSIONED" },
});
const prices = Object.freeze({
  MANAGED_POSTGRESQL: 2500,
  MANAGED_SERVER_VPS: 3500,
  APPLICATION_HOSTING: 1200,
  DOMAIN_REGISTRATION: 1100,
  DNS_MANAGEMENT: 600,
  SSL_TLS_CERTIFICATE: 500,
  BACKUP_RECOVERY: 1500,
  MONITORING_SUPPORT: 900,
});

const simulatedProvider = Object.freeze({
  provision({ requestId }) {
    return { status: "PROVISIONED", resourceId: "demo-" + requestId };
  },
});

function createCommercialSandbox({ mode, now = () => new Date(), store, provider = simulatedProvider } = {}) {
  if (mode !== "FICTIONAL") throw Error("CCA_COMMERCIAL_SANDBOX_REQUIRED");
  if (typeof provider?.provision !== "function") throw Error("CCA_FICTIONAL_PROVIDER_REQUIRED");
  function emptyState() {
    return {
      tenants: new Map([[firstParty.id, firstParty]]),
      requests: new Map(), subscriptions: new Map(), invoices: new Map(),
      health: new Map(), incidents: new Map(), identities: new Map(), backups: new Map(),
      events: [], recoveryKey: randomBytes(32),
    };
  }
  let state = emptyState();

  function authorize(actor, tenantId, permission) {
    if (actor?.accepted !== true || typeof actor.principalId !== "string" ||
        !actor.principalId || !canAccessTenantCase(actor, permission, tenantId)) {
      throw Error("CCA_COMMERCIAL_SCOPE_DENIED");
    }
  }

  function record(actor, tenantId, action, subjectId) {
    state.events.push({ actorId: actor.principalId, tenantId, action, subjectId, at: now().toISOString() });
  }

  function requireTenant(tenantId) {
    if (!state.tenants.has(tenantId)) throw Error("CCA_FICTIONAL_TENANT_NOT_ENROLLED");
  }

  const operations = {
    registerTenant(actor, tenantId) {
      if (typeof tenantId !== "string" || !/^demo-[a-z0-9-]{2,40}$/.test(tenantId)) {
        throw Error("CCA_FICTIONAL_TENANT_REQUIRED");
      }
      authorize(actor, tenantId, PERMISSIONS.LIFECYCLE_MANAGE);
      if (!state.tenants.has(tenantId)) {
        state.tenants.set(tenantId, { id: tenantId, name: tenantId, firstParty: false });
        record(actor, tenantId, "FICTIONAL_TENANT_REGISTERED", tenantId);
      }
      return structuredClone(state.tenants.get(tenantId));
    },

    inviteCustomer(actor, tenantId, alias) {
      authorize(actor, tenantId, PERMISSIONS.LIFECYCLE_MANAGE);
      requireTenant(tenantId);
      if (typeof alias !== "string" || !/^demo-[a-z0-9-]{2,32}$/.test(alias)) {
        throw Error("CCA_FICTIONAL_IDENTITY_REQUIRED");
      }
      const key = JSON.stringify([tenantId, alias]);
      if (!state.identities.has(key)) {
        const identity = { id: randomUUID(), tenantId, alias, createdBy: actor.principalId, state: "SIMULATED_INVITED" };
        state.identities.set(key, identity);
        record(actor, tenantId, "SIMULATED_IDENTITY_INVITED", identity.id);
      }
      const { createdBy, ...identity } = state.identities.get(key);
      return structuredClone(identity);
    },

    changeCustomerAccess(actor, tenantId, alias, action) {
      authorize(actor, tenantId, PERMISSIONS.APPROVALS_GRANT);
      const identity = state.identities.get(JSON.stringify([tenantId, alias]));
      if (!identity || identity.createdBy === actor.principalId) throw Error("CCA_INDEPENDENT_APPROVAL_REQUIRED");
      const next = action === "CONFIRM_FICTIONAL_MFA" && identity.state === "SIMULATED_INVITED"
        ? "SIMULATED_ACTIVE" : action === "REVOKE_CUSTOMER" && identity.state === "SIMULATED_ACTIVE"
          ? "SIMULATED_REVOKED" : null;
      if (!next) throw Error("CCA_FICTIONAL_IDENTITY_TRANSITION_INVALID");
      identity.state = next;
      record(actor, tenantId, action, identity.id);
      const { createdBy, ...result } = identity;
      return structuredClone(result);
    },

    requestSubscription(actor, tenantId, serviceCode, requestKey) {
      authorize(actor, tenantId, PERMISSIONS.LIFECYCLE_MANAGE);
      requireTenant(tenantId);
      if (!Object.hasOwn(SERVICES, serviceCode) ||
          typeof requestKey !== "string" || !/^[a-zA-Z0-9_-]{8,64}$/.test(requestKey)) {
        throw Error("CCA_FICTIONAL_SUBSCRIPTION_INVALID");
      }
      const key = JSON.stringify([tenantId, requestKey]);
      const prior = state.requests.get(key);
      if (prior && prior.serviceCode !== serviceCode) throw Error("CCA_REQUEST_KEY_CONFLICT");
      if (prior) return structuredClone(prior);
      const request = {
        id: randomUUID(), tenantId, serviceCode, requestKey, requestedBy: actor.principalId,
        state: "AWAITING_APPROVAL",
      };
      state.requests.set(key, request);
      record(actor, tenantId, "SIMULATED_SUBSCRIPTION_REQUESTED", request.id);
      return structuredClone(request);
    },

    approveSubscription(actor, tenantId, requestKey) {
      authorize(actor, tenantId, PERMISSIONS.APPROVALS_GRANT);
      const request = state.requests.get(JSON.stringify([tenantId, requestKey]));
      if (!request || request.requestedBy === actor.principalId) {
        throw Error("CCA_INDEPENDENT_APPROVAL_REQUIRED");
      }
      if (state.subscriptions.has(request.id)) return structuredClone(state.subscriptions.get(request.id));
      if (request.state === "SIMULATED_PROVISIONING_FAILED") return structuredClone(request);
      // Only synchronous fictional adapters are used here. The request ID is
      // stable across retry attempts and reopening the store.
      let outcome;
      for (let attempt = 1; attempt <= 3; attempt++) {
        outcome = provider.provision(Object.freeze({
          mode: "FICTIONAL", tenantId, serviceCode: request.serviceCode, requestId: request.id, attempt,
        }));
        if (outcome?.status !== "RETRYABLE_FAILURE") break;
        record(actor, tenantId, "SIMULATED_PROVISIONING_ATTEMPT_FAILED", request.id);
      }
      if (["RETRYABLE_FAILURE", "REJECTED"].includes(outcome?.status)) {
        request.state = "SIMULATED_PROVISIONING_FAILED";
        record(actor, tenantId, request.state, request.id);
        return structuredClone(request);
      }
      if (outcome?.status !== "PROVISIONED" || outcome.resourceId !== "demo-" + request.id) {
        throw Error("CCA_FICTIONAL_PROVIDER_RESULT_INVALID");
      }
      const subscription = {
        id: request.id, tenantId, serviceCode: request.serviceCode,
        state: "SIMULATED_ACTIVE",
        simulatedResourceId: outcome.resourceId,
        monthlyPriceMinor: prices[request.serviceCode],
        currency: "USD",
      };
      state.subscriptions.set(request.id, subscription);
      request.state = "APPROVED";
      record(actor, tenantId, "SIMULATED_PROVISIONED", request.id);
      return structuredClone(subscription);
    },

    issueInvoice(actor, tenantId, subscriptionId, period) {
      authorize(actor, tenantId, PERMISSIONS.BILLING_MANAGE);
      const subscription = state.subscriptions.get(subscriptionId);
      if (!subscription || subscription.tenantId !== tenantId || subscription.state !== "SIMULATED_ACTIVE" ||
          typeof period !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
        throw Error("CCA_FICTIONAL_INVOICE_INVALID");
      }
      const key = JSON.stringify([subscriptionId, period]);
      if (!state.invoices.has(key)) {
        const invoice = {
          id: randomUUID(), tenantId, subscriptionId, period,
          state: "SIMULATED_INVOICE", amountMinor: subscription.monthlyPriceMinor,
          currency: subscription.currency, payable: false,
        };
        state.invoices.set(key, invoice);
        record(actor, tenantId, "SIMULATED_INVOICE_ISSUED", invoice.id);
      }
      return structuredClone(state.invoices.get(key));
    },

    settleFictionalInvoice(actor, tenantId, invoiceId) {
      authorize(actor, tenantId, PERMISSIONS.BILLING_MANAGE);
      const invoice = [...state.invoices.values()].find(item => item.id === invoiceId);
      if (invoice?.tenantId !== tenantId) throw Error("CCA_FICTIONAL_INVOICE_INVALID");
      if (invoice.state !== "SIMULATED_SETTLED") {
        invoice.state = "SIMULATED_SETTLED";
        record(actor, tenantId, "SIMULATED_INVOICE_SETTLED", invoice.id);
      }
      return structuredClone(invoice);
    },

    changeServiceState(actor, tenantId, subscriptionId, action) {
      authorize(actor, tenantId, PERMISSIONS.APPROVALS_GRANT);
      const subscription = state.subscriptions.get(subscriptionId);
      const transition = Object.hasOwn(transitions, action) ? transitions[action] : null;
      if (subscription?.tenantId !== tenantId || !transition) {
        throw Error("CCA_FICTIONAL_LIFECYCLE_INVALID");
      }
      const provisionRequest = [...state.requests.values()].find(item => item.id === subscriptionId);
      if (provisionRequest.requestedBy === actor.principalId) throw Error("CCA_INDEPENDENT_APPROVAL_REQUIRED");
      if (subscription.state === transition.to) return structuredClone(subscription);
      if (!transition.from.includes(subscription.state)) throw Error("CCA_FICTIONAL_LIFECYCLE_INVALID");
      subscription.state = transition.to;
      record(actor, tenantId, "SIMULATED_" + action, subscriptionId);
      return structuredClone(subscription);
    },

    reportHealth(actor, tenantId, subscriptionId, status) {
      authorize(actor, tenantId, PERMISSIONS.TICKETS_MANAGE);
      const subscription = state.subscriptions.get(subscriptionId);
      if (!subscription || subscription.tenantId !== tenantId || subscription.state !== "SIMULATED_ACTIVE" ||
          !["HEALTHY", "UNAVAILABLE"].includes(status)) {
        throw Error("CCA_FICTIONAL_HEALTH_INVALID");
      }
      if (state.health.get(subscriptionId) !== status) {
        state.health.set(subscriptionId, status);
        record(actor, tenantId, "SIMULATED_" + status, subscriptionId);
        const incident = [...state.incidents.values()].find(item =>
          item.subscriptionId === subscriptionId && item.state === "OPEN");
        if (status === "UNAVAILABLE" && !incident) {
          const id = randomUUID();
          state.incidents.set(id, { id, tenantId, subscriptionId, state: "OPEN" });
          record(actor, tenantId, "SIMULATED_INCIDENT_OPENED", id);
        }
        if (status === "HEALTHY" && incident) {
          incident.state = "RESOLVED";
          record(actor, tenantId, "SIMULATED_INCIDENT_RESOLVED", incident.id);
        }
      }
      return { subscriptionId, mode: "FICTIONAL", status };
    },

    backUp(actor, tenantId, subscriptionId) {
      authorize(actor, tenantId, PERMISSIONS.LIFECYCLE_MANAGE);
      const subscription = state.subscriptions.get(subscriptionId);
      if (subscription?.tenantId !== tenantId || subscription.serviceCode !== "BACKUP_RECOVERY" ||
          subscription.state !== "SIMULATED_ACTIVE") {
        throw Error("CCA_FICTIONAL_RECOVERY_SCOPE_INVALID");
      }
      const id = randomUUID();
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", state.recoveryKey, iv);
      cipher.setAAD(Buffer.from(JSON.stringify([tenantId, subscriptionId, id])));
      const payload = Buffer.concat([cipher.update(JSON.stringify({ tenantId, subscriptionId }), "utf8"), cipher.final()]);
      state.backups.set(id, { id, subscriptionId, tenantId, iv, payload, tag: cipher.getAuthTag(), verified: false });
      record(actor, tenantId, "SIMULATED_ENCRYPTED_BACKUP_CREATED", id);
      return { id, subscriptionId, verified: false };
    },

    verifyRestore(actor, tenantId, backupId) {
      authorize(actor, tenantId, PERMISSIONS.APPROVALS_GRANT);
      const backup = state.backups.get(backupId);
      if (backup?.tenantId !== tenantId || state.subscriptions.get(backup.subscriptionId)?.state !== "SIMULATED_ACTIVE") {
        throw Error("CCA_FICTIONAL_RECOVERY_SCOPE_INVALID");
      }
      const decipher = createDecipheriv("aes-256-gcm", state.recoveryKey, backup.iv);
      decipher.setAAD(Buffer.from(JSON.stringify([tenantId, backup.subscriptionId, backup.id])));
      decipher.setAuthTag(backup.tag);
      const recovered = JSON.parse(Buffer.concat([decipher.update(backup.payload), decipher.final()]).toString("utf8"));
      if (recovered.tenantId !== tenantId || recovered.subscriptionId !== backup.subscriptionId) {
        throw Error("CCA_FICTIONAL_RESTORE_MISMATCH");
      }
      if (!backup.verified) record(actor, tenantId, "SIMULATED_RESTORE_VERIFIED", backupId);
      backup.verified = true;
      return { id: backup.id, subscriptionId: backup.subscriptionId, verified: true };
    },

    pricing() {
      return Object.entries(SERVICES).map(([code, service]) => ({
        code, title: service.title, monthlyPriceMinor: prices[code], currency: "USD", simulated: true,
      }));
    },

    customerDashboard(actor, tenantId) {
      authorize(actor, tenantId, PERMISSIONS.LIFECYCLE_READ);
      requireTenant(tenantId);
      const visibleInvoices = canAccessTenantCase(actor, PERMISSIONS.BILLING_READ, tenantId);
      return structuredClone({
        mode: "FICTIONAL", tenant: state.tenants.get(tenantId),
        identities: [...state.identities.values()]
          .filter(item => item.tenantId === tenantId)
          .map(({ id, alias, state }) => ({ id, alias, state })),
        pendingRequests: [...state.requests.values()]
          .filter(item => item.tenantId === tenantId && item.state === "AWAITING_APPROVAL")
          .map(({ id, serviceCode, requestKey }) => ({ id, serviceCode, requestKey })),
        services: [...state.subscriptions.values()]
          .filter(item => item.tenantId === tenantId)
          .map(({ monthlyPriceMinor, currency, ...service }) => ({
            ...service, health: state.health.get(service.id) || "NOT_CHECKED",
            ...(visibleInvoices ? { monthlyPriceMinor, currency } : {}),
          })),
        incidents: [...state.incidents.values()].filter(item => item.tenantId === tenantId),
        recoveryExercises: [...state.backups.values()]
          .filter(item => item.tenantId === tenantId)
          .map(({ id, subscriptionId, verified }) => ({ id, subscriptionId, verified })),
        invoices: visibleInvoices ? [...state.invoices.values()].filter(item => item.tenantId === tenantId) : [],
      });
    },

    administrativeActivity(actor, tenantId) {
      authorize(actor, tenantId, PERMISSIONS.AUDIT_READ);
      requireTenant(tenantId);
      return structuredClone(state.events.filter(event => event.tenantId === tenantId));
    },
  };
  if (!store) return Object.freeze(operations);
  const reads = new Set(["pricing", "customerDashboard", "administrativeActivity"]);
  return Object.freeze(Object.fromEntries(Object.entries(operations).map(([name, operation]) => [
    name, (...args) => store.transact(!reads.has(name), saved => {
      state = saved || emptyState();
      return { result: operation(...args), next: state };
    }),
  ])));
}

module.exports = { createCommercialSandbox };
