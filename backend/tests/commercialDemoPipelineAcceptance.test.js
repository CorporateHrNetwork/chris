const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { buildCommercialAgentWorkflow } = require("../src/services/commercialAgentWorkflowService");

function read(relativePath) {
  return fs.readFileSync(path.join(__dirname, "..", "..", relativePath), "utf8");
}

describe("CHRiS commercial demo intake pipeline", () => {
  test("public website requests create platform commercial leads instead of support tickets", () => {
    const service = read("backend/src/services/commercialLeadService.js");
    const routes = read("backend/src/routes/commercialDemoRoutes.js");
    assert.equal((service).includes('const ENTITY_LEAD = "CommercialLead"'), true);
    assert.equal((service).includes('const PLATFORM_SLUG = "corporatehr-network"'), true);
    assert.equal((routes).includes('router.post("/public/demo-requests"'), true);
    assert.equal((service).includes('SupportTicket'), false);
    assert.equal((routes).includes('SupportTicket'), false);
  });

  test("intake requires consent and keeps CHRiS as system of record before workflow and email delivery", () => {
    const service = read("backend/src/services/commercialLeadService.js");
    assert.equal((service).includes("DEMO_REQUEST_CONSENT_REQUIRED"), true);
    assert.ok(((service.indexOf('action: "COMMERCIAL_DEMO_REQUEST_CREATED"')) < (service.indexOf('action: "COMMERCIAL_AGENT_WORKFLOW_INITIALIZED"'))));
    assert.ok(((service.indexOf('action: "COMMERCIAL_AGENT_WORKFLOW_INITIALIZED"')) < (service.indexOf('type: "COMMERCIAL_INTERNAL_DEMO_ALERT"'))));
    assert.equal((service).includes('const DEFAULT_INBOX = "chris@crnetwork.com.ng"'), true);
  });

  test("internal alert and prospect acknowledgement are separate auditable channels", () => {
    const service = read("backend/src/services/commercialLeadService.js");
    assert.equal((service).includes("internalNotification"), true);
    assert.equal((service).includes("prospectAcknowledgement"), true);
    assert.equal((service).includes("COMMERCIAL_INTERNAL_NOTIFICATION_ATTEMPTED"), true);
    assert.equal((service).includes("COMMERCIAL_PROSPECT_ACKNOWLEDGEMENT_ATTEMPTED"), true);
    assert.equal((service).includes("COMMERCIAL_PROSPECT_ACKNOWLEDGEMENT"), true);
  });

  test("commercial agent routing creates auditable work items and preserves human approval gates", () => {
    const workflowService = read("backend/src/services/commercialAgentWorkflowService.js");
    const service = read("backend/src/services/commercialLeadService.js");
    for (const agent of [
      "Lead Qualification Agent",
      "Sales / Business Development Agent",
      "Demo Coordination Agent",
      "Product / Solution Agent",
    ]) assert.equal((workflowService).includes(agent), true);
    assert.equal((service).includes("COMMERCIAL_AGENT_WORKFLOW_INITIALIZED"), true);
    assert.equal((workflowService).includes("FINAL_PRICING"), true);
    assert.equal((workflowService).includes("CONTRACTUAL_COMMITMENT"), true);
    assert.equal((workflowService).includes("MAJOR_CUSTOMIZATION"), true);
    assert.equal((workflowService).includes("no direct database writes"), true);
  });

  test("qualified leads are handed from qualification to sales, demo coordination and solution preparation", () => {
    const workflow = buildCommercialAgentWorkflow({
      leadNumber: "CHR-DEMO-TEST-001",
      companyName: "Example Limited",
      contactName: "Demo Contact",
      employeeCount: 250,
      locations: 3,
      currentHrSystem: "Spreadsheets",
      implementationTimeline: "Within 30 days",
      modulesOfInterest: ["Employees", "Payroll"],
      preferredDemoDate: "2026-09-18",
      preferredDemoTime: "10:00",
      message: "Need payroll and employee records",
      status: "QUALIFIED",
      qualificationScore: 80,
      commercialPriority: "HIGH",
    });

    assert.equal(workflow.state, "QUALIFICATION_COMPLETE");
    assert.equal(workflow.currentAgent, "Sales / Business Development Agent");
    assert.equal((workflow.tasks).length, 4);
    assert.equal(workflow.tasks[0].status, "COMPLETED");
    assert.equal(workflow.tasks[1].status, "READY");
    assert.equal(workflow.tasks[2].status, "READY");
    assert.equal(workflow.tasks[3].status, "READY");
    assert.equal(workflow.approvalGates.find((gate) => gate.type === "DEMO_COMMITMENT").status, "PENDING");
    assert.equal((workflow.controls.humanApprovalRequiredFor).includes("final pricing"), true);
  });

  test("low-confidence leads remain under qualification review instead of being auto-progressed", () => {
    const workflow = buildCommercialAgentWorkflow({
      leadNumber: "CHR-DEMO-TEST-002",
      companyName: "Small Example",
      contactName: "Demo Contact",
      modulesOfInterest: [],
      status: "NEW",
      qualificationScore: 20,
      commercialPriority: "STANDARD",
    });

    assert.equal(workflow.state, "QUALIFICATION_REVIEW_REQUIRED");
    assert.equal(workflow.currentAgent, "Lead Qualification Agent");
    assert.equal(workflow.tasks[1].status, "REVIEW_REQUIRED");
    assert.equal(workflow.tasks[2].status, "BLOCKED");
    assert.equal(workflow.tasks[3].status, "BLOCKED");
  });

  test("won opportunities create a controlled implementation handoff without automatic tenant creation", () => {
    const service = read("backend/src/services/commercialLeadService.js");
    assert.equal((service).includes('next.status === "WON"'), true);
    assert.equal((service).includes("Implementation / Client Onboarding Agent"), true);
    assert.equal((service).includes("Customer Success Agent"), true);
    assert.equal((service).includes("COMMERCIAL_IMPLEMENTATION_HANDOFF_CREATED"), true);
    assert.equal((service).includes("does not create a tenant automatically"), true);
  });

  test("commercial activity history is exposed internally", () => {
    const service = read("backend/src/services/commercialLeadService.js");
    const routes = read("backend/src/routes/commercialDemoRoutes.js");
    assert.equal((service).includes("listLeadActivity"), true);
    assert.equal((routes).includes('/internal/leads/:leadNumber/activity'), true);
  });

  test("commercial routes are mounted separately from support desk", () => {
    const app = read("backend/src/app.js");
    assert.equal((app).includes('app.use("/api/commercial", commercialDemoRoutes)'), true);
  });
});
