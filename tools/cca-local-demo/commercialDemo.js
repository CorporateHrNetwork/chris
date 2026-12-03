"use strict";

const { createCommercialSandbox } = require("../../backend/src/cca/commercialSandbox");
const { PERMISSIONS: P } = require("../../backend/src/cca/controlPlanePolicy");

const tenants = ["demo-chris", "demo-cedar"];

function createCommercialDemo({ store } = {}) {
  const sandbox = createCommercialSandbox({ mode: "FICTIONAL", store });
  function role(principalId, tenantId, ...grants) {
    if (!tenants.includes(tenantId)) throw Error("CCA_DEMO_TENANT_UNAVAILABLE");
    return {
      accepted: true, platformScope: "CCA", platformIdentityVerified: true, principalId,
      platformGrants: grants, tenantGrants: { [tenantId]: grants },
    };
  }

  return {
    state(tenantId) {
      const reader = role("fictional-customer", tenantId, P.LIFECYCLE_READ, P.BILLING_READ);
      const auditor = role("fictional-auditor", tenantId, P.AUDIT_READ);
      return {
        mode: "FICTIONAL",
        persistent: Boolean(store),
        pricing: sandbox.pricing(),
        customer: sandbox.customerDashboard(reader, tenantId),
        activity: sandbox.administrativeActivity(auditor, tenantId),
      };
    },
    act({ action, tenantId, serviceCode, requestKey, subscriptionId, period, health, backupId, alias, invoiceId } = {}) {
      switch (action) {
        case "ONBOARD":
          return sandbox.registerTenant(role("fictional-manager", tenantId, P.LIFECYCLE_MANAGE), tenantId);
        case "INVITE_CUSTOMER":
          return sandbox.inviteCustomer(role("fictional-manager", tenantId, P.LIFECYCLE_MANAGE), tenantId, alias);
        case "CONFIRM_FICTIONAL_MFA":
        case "REVOKE_CUSTOMER":
          return sandbox.changeCustomerAccess(role("fictional-approver", tenantId, P.APPROVALS_GRANT),
            tenantId, alias, action);
        case "REQUEST":
          return sandbox.requestSubscription(role("fictional-manager", tenantId, P.LIFECYCLE_MANAGE),
            tenantId, serviceCode, requestKey);
        case "APPROVE":
          return sandbox.approveSubscription(role("fictional-approver", tenantId, P.APPROVALS_GRANT),
            tenantId, requestKey);
        case "SETTLE_INVOICE":
          return sandbox.settleFictionalInvoice(role("fictional-billing", tenantId, P.BILLING_MANAGE),
            tenantId, invoiceId);
        case "INVOICE":
          return sandbox.issueInvoice(role("fictional-billing", tenantId, P.BILLING_MANAGE),
            tenantId, subscriptionId, period);
        case "BACKUP":
          return sandbox.backUp(role("fictional-manager", tenantId, P.LIFECYCLE_MANAGE),
            tenantId, subscriptionId);
        case "RESTORE":
          return sandbox.verifyRestore(role("fictional-approver", tenantId, P.APPROVALS_GRANT),
            tenantId, backupId);
        case "SUSPEND":
        case "RESTORE_SERVICE":
        case "DECOMMISSION":
          return sandbox.changeServiceState(role("fictional-approver", tenantId, P.APPROVALS_GRANT),
            tenantId, subscriptionId, action);
        case "HEALTH":
          return sandbox.reportHealth(role("fictional-support", tenantId, P.TICKETS_MANAGE),
            tenantId, subscriptionId, health);
        default: throw Error("CCA_DEMO_ACTION_UNAVAILABLE");
      }
    },
  };
}
module.exports = { createCommercialDemo };
