import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import React, { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { transformWithOxc } from "vite";

const source = fs.readFileSync(new URL("../src/pages/EmployeeExits.jsx", import.meta.url), "utf8");
const extract = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const name = extract("function nameOf(", "function titleCase(");
const filter = extract("function filterExitedEmployees(", "function ExpandableExitRow(");
const filterExitedEmployees = new Function(name + filter + "\nreturn filterExitedEmployees;")();
test("employee search matches names and numbers case-insensitively and returns all records when cleared", () => {
  const employees = [
    { firstName: "Synthetic", middleName: "Middle", lastName: "Person", employeeNumber: "ZLL000001" },
    { firstName: "Other", lastName: "Person", employeeNumber: "ZLL000002" },
    { firstName: "Example", lastName: "Employee", employeeNumber: "ZLL000003" },
  ];
  assert.deepEqual(filterExitedEmployees(employees, "  person middle "), [employees[0]]);
  assert.deepEqual(filterExitedEmployees(employees, "zll000002"), [employees[1]]);
  assert.deepEqual(filterExitedEmployees(employees, "person"), employees.slice(0, 2));
  assert.equal(filterExitedEmployees(employees, "nonmatching").length, 0);
  assert.equal(filterExitedEmployees(employees, "  "), employees);
});
test("action icon is collapsed by default, expands one row, respects disabled actions and Escape", async () => {
  const dom = new JSDOM("<div id='root'></div>");
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const row = extract("function ExpandableExitRow(", "function PageHero(");
  const { code } = await transformWithOxc(row, "ExpandableExitRow.jsx", { jsx: { runtime: "classic" } });
  const Icon = () => React.createElement("span");
  const ExpandableExitRow = new Function("React", "useRef", "FaChevronUp", "FaEllipsisH", "td", "exitActionIcon", "exitExpandedActionCell", "exitExpandedActionRow", code + "\nreturn ExpandableExitRow;")(React, useRef, Icon, Icon, {}, {}, {}, {});
  let selected = "";
  function Harness() {
    const [open, setOpen] = useState(null);
    return React.createElement("table", null, React.createElement("tbody", null, ["First", "Second"].map(id =>
      React.createElement(ExpandableExitRow, { key: id, rowId: id, employeeName: id, columnCount: 2,
        expanded: open === id, onToggle: () => setOpen(current => current === id ? null : id), onClose: () => setOpen(null),
        actions: React.createElement(React.Fragment, null,
          React.createElement("button", { onClick: () => { selected = id; } }, "Settlement"),
          React.createElement("button", { disabled: true }, "Restore"))
      }, React.createElement("td", null, id)))));
  }
  const root = createRoot(document.getElementById("root"));
  try {
    await act(async () => root.render(React.createElement(Harness)));
    assert.equal(document.querySelectorAll('[aria-expanded="false"]').length, 2);
    assert.equal(document.querySelectorAll('[role="group"]').length, 0);
    await act(async () => document.querySelector('[aria-label="Show actions for First"]').click());
    assert.equal(document.querySelectorAll('[role="group"]').length, 1);
    assert.equal(document.querySelector("td[colspan]").colSpan, 2);
    await act(async () => document.querySelector('[role="group"] button:disabled').click());
    assert.equal(document.querySelectorAll('[role="group"]').length, 1);
    await act(async () => document.querySelector('[aria-label="Show actions for Second"]').click());
    assert.equal(document.querySelectorAll('[role="group"]').length, 1);
    assert.equal(document.querySelector('[role="group"]').getAttribute("aria-label"), "Actions for Second");
    await act(async () => document.querySelector('[role="group"] button').click());
    assert.equal(selected, "Second"); assert.equal(document.querySelectorAll('[role="group"]').length, 0);
    await act(async () => document.querySelector('[aria-label="Show actions for First"]').click());
    await act(async () => document.querySelector('[role="group"]').dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    assert.equal(document.querySelectorAll('[role="group"]').length, 0);
    assert.equal(document.activeElement.getAttribute("aria-label"), "Show actions for First");
  } finally {
    await act(async () => root.unmount()); dom.window.close();
    delete globalThis.window; delete globalThis.document; delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});
test("register filter and permission checks remain wired to existing actions and source data", () => {
  assert.match(source, /filteredExitedEmployees\.map\(\(employee\)/);
  assert.match(source, /setExitRegisterQuery\(value\); closeExitAction\(\)/);
  assert.match(source, /canUpdate && canManagePayroll && employee\.exitProcess\?\.status==="COMPLETED" && employee\.canRehire/);
  assert.match(source, /disabled=\{!canUpdate \|\| !employee\.canRehire\}/);
  assert.match(source, /setExitRegister\(registerResult\?\.data \|\| \[\]\)/);
});
