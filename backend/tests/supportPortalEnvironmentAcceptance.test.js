const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

function read(relativePath) {
  return fs.readFileSync(path.join(__dirname, "..", "..", relativePath), "utf8");
}

describe("CHRiS support portal environment separation", () => {
  test("client and platform support navigation are tenant-specific", () => {
    const sidebar = read("src/components/layout/Sidebar/Sidebar.jsx");
    assert.equal((sidebar).includes('label:"My Support Requests"'), true);
    assert.equal((sidebar).includes("clientTenantOnly:true"), true);
    assert.equal((sidebar).includes('label:"CHRiS Support Desk"'), true);
    assert.equal((sidebar).includes("platformTenantOnly:true"), true);
    assert.equal((sidebar).includes('PLATFORM_ORGANIZATION_SLUG = "corporatehr-network"'), true);
  });

  test("platform tenant cannot use client support APIs", () => {
    const guard = read("backend/src/routes/supportDeskClientLifecycleGuardRoutes.js");
    assert.equal((guard).includes('router.use("/client", requireAuth'), true);
    assert.equal((guard).includes("CLIENT_SUPPORT_PORTAL_TENANT_ONLY"), true);
    assert.equal((guard).includes('PLATFORM_ORGANIZATION_SLUG = "corporatehr-network"'), true);
  });

  test("client tickets feed the central support desk and client-visible feedback returns", () => {
    const routes = read("backend/src/routes/supportDeskRoutes.js");
    const service = read("backend/src/services/supportDeskService.js");
    assert.equal((routes).includes('router.post("/client/tickets"'), true);
    assert.equal((routes).includes('channel: "CHRIS_CLIENT_PORTAL"'), true);
    assert.equal((routes).includes('router.get("/internal/tickets"'), true);
    assert.equal((routes).includes("listAllTickets"), true);
    assert.equal((routes).includes('visibility: req.body?.visibility === "INTERNAL" ? "INTERNAL" : "CLIENT"'), true);
    assert.equal((service).includes("clientVisibleOnly"), true);
    assert.equal((service).includes('message.visibility !== "INTERNAL"'), true);
    assert.equal((service).includes("supportAgent"), true);
    assert.equal((service).includes("triageAgent"), true);
  });
});
