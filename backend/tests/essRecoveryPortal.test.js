const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
test("ESS recovery requests an employee reset while activation retains employee verification", () => {
  const page=fs.readFileSync(path.join(__dirname,"../../src/pages/ESSPortal.jsx"),"utf8");
  const block=page.slice(page.indexOf("const endpoint=mode==="),page.indexOf("const response=await fetch",page.indexOf("const endpoint=mode===")));
  const request = mode => vm.runInNewContext(block+";({endpoint,body})", {mode,employeeNumber:"EXAMPLE",supportEmail:"test@example.invalid",ORG_SLUG:"example"});
  const reset=request("forgot");
  assert.equal(reset.endpoint,"/api/auth/forgot-password");
  assert.equal(reset.body.portal,"ess");
  assert.equal(reset.body.organizationSlug,"example");
  const activation=request("activate");
  assert.equal(activation.endpoint,"/api/auth/activate-employee");
  assert.equal(activation.body.employeeNumber,"EXAMPLE");
});