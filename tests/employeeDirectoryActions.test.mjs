import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const table = readFileSync(new URL("../src/components/employees/EmployeeTable.jsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/components/employees/EmployeeDirectoryActions.css", import.meta.url), "utf8");
const actions = table.slice(table.indexOf('className="employee-directory-action-cell"'), table.indexOf('</td>', table.indexOf('className="employee-directory-action-cell"')));
test("directory actions collapse into a compact disclosure for authorized staff only", () => {
  assert.match(actions, /View \$\{employee.name\}/);
  assert.match(actions, /\{canUpdateEmployees && \(/);
  assert.match(actions, /aria-expanded=\{expandedActionEmployee === employee.databaseId\}/);
  assert.match(actions, /current === employee.databaseId \? null : employee.databaseId/);
  assert.match(actions, /canUpdateEmployees && expandedActionEmployee === employee.databaseId/);
  assert.match(actions, /event.key === "Escape"/);
  assert.doesNotMatch(table, /"310px"/);
  assert.match(css, /min-width: 150px/);
  assert.doesNotMatch(css, /position:\s*absolute/);
});
test("existing employee status gates and action handlers remain intact", () => {
  const active = actions.slice(actions.indexOf("!exited && !suspended && !inactive"), actions.indexOf("{(suspended || inactive)"));
  for (const handler of ["handleSuspend", "handleDeactivate", "openExitForm"]) assert.ok(active.includes(handler + "(employee)"));
  assert.match(actions, /\(suspended \|\| inactive\)[\s\S]*?handleReactivate\(employee\)/);
  assert.match(actions, /\{exited && \([\s\S]*?openReinstateForm\(employee\)[\s\S]*?openRehireForm\(employee\)/);
  assert.equal((actions.match(/disabled=\{updating\}/g) || []).length, 6);
  assert.match(table, /hasPermission\(\s*"employees.update"/);
});
test("neutral, warning and exit controls have legible theme-specific colors", () => {
  assert.match(css, /employee-directory-action-neutral[\s\S]*?--directory-action-color: #e4eee9/);
  assert.match(css, /employee-directory-action-warning[\s\S]*?--directory-action-color: #ffd997/);
  assert.match(css, /employee-directory-action-danger[\s\S]*?--directory-action-color: #ffb5b5/);
});
