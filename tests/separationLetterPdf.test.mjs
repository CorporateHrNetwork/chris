import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { buildSeparationLetterPdf, wrapLetterText } from "../src/utils/separationLetterPdf.js";

function text(value) {
  return { nodeType: 3, textContent: value };
}
function element(tagName, children = [], className = "") {
  const node = { nodeType: 1, tagName, nodeName: tagName, childNodes: children,
    classList: { contains: name => name === className } };
  children.forEach(child => { child.parentNode = node; });
  return node;
}

function fixture({ long = false, missingLogo = false, signed = false } = {}) {
  const logo = missingLogo ? null : { naturalWidth: 160, naturalHeight: 80, decode: async () => {} };
  const header = element("HEADER", [element("DIV", [text("TEST BRANCH")])]);
  const source = {
    children: [
      header,
      element("P", [text("Private and confidential"), element("BR"), text("18 December 2026")], "summary-dismissal-meta"),
      element("P", [element("STRONG", [text("Test Employee")]), element("BR"), text("Employee No. TEST001")]),
      element("H2", [text("Termination With Cause")]),
      element("P", [text("Approved decision text.")]),
      element("P", [text(long ? "test ".repeat(4200) : "Approved findings.")]),
      element("DIV", [text("For Test Company"), element("STRONG", [text("Authorized Signatory")]), text("Head HR")], "summary-dismissal-signature"),
      element("FOOTER", [text("Powered by CHRiS")]),
    ],
    querySelector: selector => selector === "header img" ? logo : header,
  };
  const drawn = [];
  const drawnImages = [];
  const signature = { naturalWidth: 300, naturalHeight: 100, decode: async () => {} };
  if (signed) source.children.find(node => node.classList.contains("summary-dismissal-signature")).querySelector = selector => selector === "img.separation-signature-image" ? signature : { textContent: "Authorized Signatory" };
  const context = {
    scale() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    drawImage: (...args) => drawnImages.push(args), measureText: value => ({ width: value.length * 8 }),
    fillText: (value, x, y) => drawn.push({ value, x, y }),
  };
  const documentRef = { createElement: () => ({ getContext: () => context, toDataURL: () => "data:image/png;base64,test" }) };
  let pages = 1, images = 0;
  const pdf = {
    setProperties() {},
    addPage: () => { pages++; },
    addImage: () => { images++; },
    output: () => new Blob(["%PDF-test"], { type: "application/pdf" }),
  };
  return { source, documentRef, createPdf: async () => pdf, drawn, drawnImages, signature, pages: () => pages, images: () => images };
}

test("letter wraps long references without losing characters or clipping", () => {
  const result = wrapLetterText("ABCD123456789\nSecond line", value => value.length, 6);
  assert.deepEqual(result, ["ABCD12", "345678", "9", "Second", "line"]);
});

test("the PDF renderer preserves approved letter contents and uses only the letter article", async () => {
  const f = fixture();
  const result = await buildSeparationLetterPdf(f.source, "Test letter", f);
  assert.equal(result.type, "application/pdf");
  const contents = f.drawn.map(item => item.value).join("\n");
  for (const value of ["TEST BRANCH", "Test Employee", "TEST001", "Termination With Cause", "Approved decision text.", "Approved findings.", "Authorized Signatory", "Head HR", "Powered by CHRiS"]) {
    assert.ok(contents.includes(value), value);
  }
  assert.equal(f.images(), 1);
});

test("long approved letters paginate instead of clipping or losing findings", async () => {
  const f = fixture({ long: true });
  await buildSeparationLetterPdf(f.source, "Long test letter", f);
  assert.ok(f.pages() > 1);
  assert.equal(f.images(), f.pages());
  assert.equal(f.drawn.map(item => item.value).join(" ").match(/\btest\b/g).length, 4200);
  assert.ok(f.drawn.every(item => item.y < 1123));
});

test("a missing letterhead fails safely rather than issuing an incomplete PDF", async () => {
  const f = fixture({ missingLogo: true });
  await assert.rejects(buildSeparationLetterPdf(f.source, "Test letter", f), /letterhead/i);
  assert.equal(f.images(), 0);
});

test("both output actions are approval-gated and do not rely on iframe printing", () => {
  const component = readFileSync(new URL("../src/components/employees/SummaryDismissalLetter.jsx", import.meta.url), "utf8");
  const handler = component.slice(component.indexOf("async function outputPdf(mode)"), component.indexOf("  return (", component.indexOf("async function outputPdf(mode)")));
  assert.ok(handler.includes('result.data?.status !== "APPROVED"'));
  assert.ok(handler.includes("result.data.revision !== workflow?.revision"));
  assert.ok(handler.indexOf("await apiRequest(endpoint)") < handler.indexOf("await buildSeparationLetterPdf"));
  assert.ok(component.includes('outputPdf("print")'));
  assert.ok(component.includes('outputPdf("download")'));
  assert.ok(!component.includes('createElement("iframe")'));
});


test("approved PDF draws the signature image before the signatory name", async () => {
  const f = fixture({ signed: true });
  await buildSeparationLetterPdf(f.source, "Signed test letter", f);
  const image = f.drawnImages.find(args => args[0] === f.signature);
  assert.ok(image, "signature is rendered");
  const name = f.drawn.find(item => item.value === "Authorized Signatory");
  assert.ok(name.y > image[2] + image[4]);
});

test("policy reference is optional and its entire heading is omitted when blank", () => {
  const source = readFileSync(new URL("../src/components/employees/SummaryDismissalLetter.jsx", import.meta.url), "utf8");
  assert.ok(source.includes("HR policy clause reference (optional)"));
  assert.ok(!source.includes("!fields.policyReference"));
  assert.ok(source.includes("letter.policyReference?.trim() &&"));
  assert.ok(source.includes("fields.cause = cleanDraftingInstruction(fields.cause)"));
  assert.ok(source.includes("const findings = cleanDraftingInstruction(reason)"));
});

test("job abandonment omits the Handbook appeal citation while summary dismissal retains its own wording", () => {
  const component = readFileSync(new URL("../src/components/employees/SummaryDismissalLetter.jsx", import.meta.url), "utf8");
  const job = component.slice(component.indexOf("  JOB_ABANDONMENT: {"), component.indexOf("  SUMMARY_DISMISSAL: {"));
  const summary = component.slice(component.indexOf("  SUMMARY_DISMISSAL: {"), component.indexOf("const separationCauses"));
  assert.ok(job.includes('closing: handover + "\\n\\n" + jobAbandonmentAppeal'));
  assert.ok(component.includes('const jobAbandonmentAppeal = "You may appeal this decision in writing to HR within five working days of the decision.";'));
  assert.ok(summary.includes('closing: handover + "\\n\\n" + appeal'));
  assert.ok(component.includes("under Section 10.5 of the Handbook."));
});

test("all six pension particulars render with the RSA PIN and approved signature", async () => {
  const f = fixture({signed:true});
  const table = element("TABLE");
  const particulars = [
    ["Employee Name", "Test Employee"],
    ["Employee Number", "TEST001"],
    ["Pension Fund Administrator", "Example PFA"],
    ["Retirement Savings Account PIN", "PEN000000001"],
    ["Employment Commencement Date", "11 August 2025"],
    ["Effective Exit Date", "15 December 2026"],
  ];
  table.querySelectorAll = () => particulars.map(([name,value]) => {
    const row = element("TR");
    row.children = [element("TH", [text(name)]), element("TD", [text(value)])];
    row.parentElement = {tagName:"TBODY"};
    return row;
  });
  f.source.children.splice(5,0,table);
  await buildSeparationLetterPdf(f.source,"Pension letter",f);
  const drawn = f.drawn.map(i => i.value).join("\n");
  for (const [name,value] of particulars) assert.ok(drawn.includes(name + " — " + value), name);
  assert.ok(f.drawnImages.some(args => args[0] === f.signature));
});

test("pension registration paper isolates table text from the dark dashboard theme", () => {
  const component = readFileSync(new URL("../src/components/employees/AdditionalExitLetter.jsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/components/employees/SummaryDismissalLetter.css", import.meta.url), "utf8");
  assert.ok(component.includes('<table className="pension-registration-details">'));
  assert.ok(component.includes('<th scope="row">{name}</th><td>{value || "Not recorded"}</td>'));
  const rule = css.match(/\.summary-dismissal \.summary-dismissal-paper \.pension-registration-details tbody :is\(th, td\)\s*\{([^}]+)\}/)?.[1];
  assert.ok(rule?.includes("background: #fffdf8 !important;"));
  assert.ok(rule?.includes("color: #181818 !important;"));
  assert.ok(rule?.includes("-webkit-text-fill-color: #181818 !important;"));
});

test("a complete pension letter fits one A4 page with its authorized signature", async () => {
  const f = fixture({signed:true});
  const header = f.source.children[0];
  const signature = f.source.children.find(node => node.classList.contains("summary-dismissal-signature"));
  signature.childNodes.unshift(text("Yours faithfully,"), element("BR"));
  const table = element("TABLE");
  const particulars = [
    ["Particulars","Details"],
    ["Employee Name","Example Employee With Four Names"],
    ["Employee Number","TEST001"],
    ["Pension Fund Administrator","Example Pension Fund Managers Limited"],
    ["Retirement Savings Account PIN","PEN000000001"],
    ["Employment Commencement Date","1 September 2023"],
    ["Effective Exit Date","24 December 2026"],
  ];
  table.querySelectorAll = () => particulars.map(([name,value], index) => {
    const row = element("TR");
    row.children = [element("TH", [text(name)]), element("TD", [text(value)])];
    row.parentElement = {tagName:index === 0 ? "THEAD" : "TBODY"};
    return row;
  });
  f.source.children = [
    header,
    element("P",[text("28 December 2026")],"summary-dismissal-meta"),
    element("P",[text("The Managing Director"),element("BR"),text("Example Pension Fund Managers Limited")]),
    element("P",[text("Dear Sir/Madam,")]),
    element("H2",[text("Subject: Letter of Non-Indebtedness in Respect of Pension Contributions – Example Employee With Four Names")]),
    element("P",[text("This is to formally confirm that Example Employee With Four Names, formerly employed by Zermatt Liquor Limited, was in the service of the Company from 1 September 2023 to 24 December 2026.")]),
    element("P",[text("The employee's pension registration details are as follows:")]),
    table,
    element("P",[text("We hereby confirm that all applicable employee and employer pension contributions due in respect of the above-named employee during his period of employment, up to the effective date of separation, have been fully remitted to his Retirement Savings Account (RSA) through the designated Pension Fund Administrator.")]),
    element("P",[text("Accordingly, Zermatt Liquor Limited has no outstanding pension contribution liability in respect of the above-named employee for the stated period of employment.")]),
    element("P",[text("This letter is issued at the request of the former employee to facilitate the processing of his pension claims.")]),
    element("P",[text("Kindly accord him the necessary assistance.")]),
    signature,
    element("FOOTER",[text("Powered by CHRiS")]),
  ];
  await buildSeparationLetterPdf(f.source,"Pension letter",{...f,layout:"pension"});
  assert.equal(f.pages(),1,"complete pension letter must fit one A4 page");
  assert.equal(f.images(),1);
  const rendered = f.drawn.map(i=>i.value).join(" ");
  assert.ok(rendered.includes("PEN000000001"));
  assert.ok(rendered.includes("Kindly accord him the necessary assistance."));
  assert.ok(rendered.includes("Authorized Signatory"));
  assert.ok(f.drawnImages.some(args=>args[0] === f.signature));
  assert.ok(f.drawn.filter(i=>i.value!=="Powered by CHRiS").every(i=>i.y < 1123-52-28));
  const component = readFileSync(new URL("../src/components/employees/AdditionalExitLetter.jsx", import.meta.url), "utf8");
  assert.ok(component.includes('layout: pension ? "pension" : "standard"'));
});
