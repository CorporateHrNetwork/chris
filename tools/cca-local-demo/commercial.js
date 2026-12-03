"use strict";

const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map(element => [element.id, element]));
const money = (value, currency) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value / 100);
const pending = new Map();
let busy = false;
const titles = new Map();
ui.period.value = new Date().toISOString().slice(0, 7);

function el(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

async function request(options, tenantId = ui.tenant.value) {
  const response = await fetch("/api/commercial?tenant=" + encodeURIComponent(tenantId), options);
  const result = await response.json();
  if (!response.ok) throw Error(result.code);
  return result;
}

async function act(action, data = {}, tenantId = ui.tenant.value) {
  const result = await request({
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, tenantId, ...data }),
  }, tenantId);
  return result.data;
}

async function refresh() {
  const tenantId = ui.tenant.value;
  const draft = pending.get(tenantId);
  ui.approve.disabled = !draft;
  ui["order-state"].textContent = draft ? "Subscription awaiting independent approval" : "";
  const state = await request(undefined, tenantId);
  if (tenantId !== ui.tenant.value) return;
  ui.persistence.textContent = state.persistent
    ? "Fictional commercial records are stored in the encrypted local database."
    : "Commercial records reset when the local server stops.";
  const latestDraft = state.customer.pendingRequests[0];
  if (latestDraft) pending.set(tenantId, latestDraft.requestKey);
  else pending.delete(tenantId);
  ui.approve.disabled = !latestDraft;
  ui["order-state"].textContent = latestDraft ? "Subscription awaiting independent approval" : "";
  ui.plan.replaceChildren(...state.pricing.map(plan => {
    titles.set(plan.code, plan.title);
    const option = el("option", plan.title + " • " + money(plan.monthlyPriceMinor, plan.currency) + "/month");
    option.value = plan.code;
    return option;
  }));
  ui.identities.replaceChildren(...state.customer.identities.map(identity => {
    const row = el("li", identity.alias + " • " + identity.state);
    const action = identity.state === "SIMULATED_INVITED" ? "CONFIRM_FICTIONAL_MFA"
      : identity.state === "SIMULATED_ACTIVE" ? "REVOKE_CUSTOMER" : null;
    if (action) {
      const button = el("button", action === "CONFIRM_FICTIONAL_MFA" ? "Simulate MFA approval" : "Simulate revocation");
      button.type = "button";
      button.addEventListener("click", () => run(async () => {
        await act(action, { alias: identity.alias }, tenantId);
        await refresh();
      }));
      row.append(" ", button);
    }
    return row;
  }));
  ui.activity.replaceChildren(...state.activity.map(event => el("li", event.action.replaceAll("_", " "))));
  ui.services.replaceChildren(...state.customer.services.map(service => {
    const row = el("tr", "");
    row.append(el("td", titles.get(service.serviceCode)), el("td", service.state), el("td", service.health));
    const controls = el("td", "");
    const invoice = el("button", "Issue simulated invoice");
    invoice.type = "button";
    invoice.addEventListener("click", () => run(async () => {
      await act("INVOICE", { subscriptionId: service.id, period: ui.period.value }, tenantId);
      await refresh();
    }));
    const health = el("button", service.health === "UNAVAILABLE" ? "Simulate recovery" : "Simulate outage");
    health.type = "button";
    health.addEventListener("click", () => run(async () => {
      await act("HEALTH", { subscriptionId: service.id, health: service.health === "UNAVAILABLE" ? "HEALTHY" : "UNAVAILABLE" }, tenantId);
      await refresh();
    }));
    if (service.state === "SIMULATED_ACTIVE") controls.append(invoice, health);
    const actions = service.state === "SIMULATED_ACTIVE" ? [["SUSPEND", "Simulate suspension"]]
      : service.state === "SIMULATED_SUSPENDED"
        ? [["RESTORE_SERVICE", "Simulate reactivation"], ["DECOMMISSION", "Simulate decommission"]]
        : [];
    for (const [action, label] of actions) {
      const button = el("button", label);
      button.type = "button";
      button.addEventListener("click", () => run(async () => {
        await act(action, { subscriptionId: service.id }, tenantId);
        await refresh();
      }));
      controls.append(button);
    }
    if (service.serviceCode === "BACKUP_RECOVERY" && service.state === "SIMULATED_ACTIVE") {
      const backup = el("button", "Create encrypted fixture");
      backup.type = "button";
      backup.addEventListener("click", () => run(async () => {
        await act("BACKUP", { subscriptionId: service.id }, tenantId);
        await refresh();
      }));
      controls.append(backup);
    }
    row.append(controls);
    return row;
  }));
  ui.recovery.replaceChildren(...state.customer.recoveryExercises.map(exercise => {
    const entry = el("li", exercise.verified ? "Fictional restore verified" : "Encrypted fictional fixture");
    if (!exercise.verified) {
      const verify = el("button", "Verify simulated restore");
      verify.type = "button";
      verify.addEventListener("click", () => run(async () => {
        await act("RESTORE", { backupId: exercise.id }, tenantId);
        await refresh();
      }));
      entry.append(" ", verify);
    }
    return entry;
  }));
  ui.incidents.replaceChildren(...state.customer.incidents.map(incident => {
    const service = state.customer.services.find(item => item.id === incident.subscriptionId);
    return el("li", (titles.get(service?.serviceCode) || "Service") + " • " + incident.state);
  }));
  ui.invoices.replaceChildren(...state.customer.invoices.map(invoice => {
    const item = el("li", invoice.period + " • " + money(invoice.amountMinor, invoice.currency) + " • " + invoice.state);
    if (invoice.state !== "SIMULATED_SETTLED") {
      const settle = el("button", "Simulate settlement");
      settle.type = "button";
      settle.addEventListener("click", () => run(async () => {
        await act("SETTLE_INVOICE", { invoiceId: invoice.id }, tenantId);
        await refresh();
      }));
      item.append(" ", settle);
    }
    return item;
  }));
}

async function run(operation) {
  if (busy) return;
  busy = true;
  ui.tenant.disabled = true;
  ui.feedback.textContent = "";
  try { await operation(); }
  catch (error) { ui.feedback.textContent = error.message; }
  finally { busy = false; ui.tenant.disabled = false; }
}
ui.tenant.addEventListener("change", () => {
  ui.activity.replaceChildren();
  ui.identities.replaceChildren();
  ui.services.replaceChildren();
  ui.invoices.replaceChildren();
  ui.recovery.replaceChildren();
  ui.incidents.replaceChildren();
  ui.approve.disabled = true;
  run(refresh);
});
ui.onboard.addEventListener("click", () => run(async () => { await act("ONBOARD"); await refresh(); }));
ui["identity-form"].addEventListener("submit", event => {
  event.preventDefault();
  run(async () => {
    await act("INVITE_CUSTOMER", { alias: ui.alias.value });
    ui.alias.value = "";
    await refresh();
  });
});
ui.order.addEventListener("submit", event => {
  event.preventDefault();
  run(async () => {
    const tenantId = ui.tenant.value;
    if (pending.has(tenantId)) throw Error("Approve the pending subscription first.");
    const requestKey = crypto.randomUUID();
    await act("REQUEST", { serviceCode: ui.plan.value, requestKey }, tenantId);
    pending.set(tenantId, requestKey);
    await refresh();
  });
});
ui.approve.addEventListener("click", () => run(async () => {
  const tenantId = ui.tenant.value;
  await act("APPROVE", { requestKey: pending.get(tenantId) }, tenantId);
  pending.delete(tenantId);
  await refresh();
}));
run(refresh);
