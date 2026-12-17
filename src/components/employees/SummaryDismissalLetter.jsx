import { useEffect, useRef, useState } from "react";
import "./SummaryDismissalLetter.css";

const company = "Zermatt Liquor Limited";

function formatDate(value) {
  const day = String(value || "").slice(0, 10);
  const date = new Date(day + "T00:00:00Z");
  if (!day || Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  }).format(date);
}

const printStyles = `
  @page { size: A4 portrait; margin: 20mm; }
  body { color: #181818; margin: 0; font: 12pt/1.5 Arial, sans-serif; overflow-wrap: anywhere; }
  header { border-bottom: 2px solid #17583b; padding-bottom: 12px; margin-bottom: 18px; }
  header img { width: 115px; max-height: 65px; object-fit: contain; display: block; margin-bottom: 5px; }
  header strong { color: #17583b; }
  h2 { font-size: 16pt; margin-top: 20px; break-after: avoid; }
  p { margin: 12px 0; orphans: 3; widows: 3; }
  .summary-dismissal-findings { white-space: pre-wrap; }
  .summary-dismissal-signature { break-inside: avoid; margin-top: 24px; }
  .summary-dismissal-signature strong { display: block; margin-top: 20px; }
  footer { margin-top: 18px; border-top: 1px solid #ddd; padding-top: 6px; font-size: 9pt; }
`;

async function printLetter(source) {
  const frame = document.createElement("iframe");
  frame.title = "Summary Dismissal Letter print preview";
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0";
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win) throw new Error("Print preview could not be opened.");
    doc.title = "Summary Dismissal Letter";
    const style = doc.createElement("style");
    style.textContent = printStyles;
    doc.head.appendChild(style);
    doc.body.appendChild(doc.importNode(source, true));
    await Promise.all(Array.from(doc.images, image => image.decode().catch(() => {})));
    win.addEventListener("afterprint", () => frame.remove(), { once: true });
    win.focus();
    win.print();
  } catch (error) {
    frame.remove();
    throw error;
  }
}

export default function SummaryDismissalLetter({ employeeName, employeeNumber, effectiveDate, onClose }) {
  const formSection = useRef(null);
  const printSource = useRef(null);
  const [letter, setLetter] = useState(null);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState(false);
  const effective = formatDate(effectiveDate);

  useEffect(() => {
    formSection.current?.scrollIntoView({ block: "nearest" });
  }, []);

  function generate(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = Object.fromEntries(
      ["issueDate", "reference", "misconduct", "findings", "signatory", "title"].map(key => [key, String(form.get(key) || "").trim()])
    );
    const issueDate = formatDate(fields.issueDate);
    if (!effective || !issueDate || !fields.findings || !fields.signatory || !fields.title || !form.has("confirmed")) {
      setError("Complete the required fields and confirm the approved decision.");
      return;
    }
    setError("");
    setLetter({ ...fields, issueDate, effective });
  }

  async function print() {
    if (!printSource.current || printing) return;
    setError("");
    setPrinting(true);
    try {
      await printLetter(printSource.current);
    } catch {
      setError("Unable to open print preview. Try Print / Save PDF again.");
    } finally {
      setPrinting(false);
    }
  }

  return (
    <section className="summary-dismissal" ref={formSection} aria-label="Summary Dismissal Letter">
      <div className="summary-dismissal-toolbar">
        <h2>Summary Dismissal Letter</h2>
        <button type="button" onClick={onClose}>Close letter</button>
      </div>
      <p>{employeeName} ({employeeNumber}) · Effective {effective || "date unavailable"}</p>
      <form onSubmit={generate} onChange={() => { setLetter(null); setError(""); }}>
        <div className="summary-dismissal-fields">
          <label>Issue date<input name="issueDate" type="date" required /></label>
          <label>Letter or case reference<input name="reference" maxLength={100} /></label>
          <label>Nature of gross misconduct
            <select name="misconduct" required>
              <option value="">Select misconduct</option>
              <option value="Theft">Theft</option>
              <option value="Fraud">Fraud</option>
              <option value="Theft and fraud">Theft and fraud</option>
            </select>
          </label>
          <label className="summary-dismissal-wide">Findings supporting the decision
            <textarea name="findings" rows={5} maxLength={2500} required />
          </label>
          <label>Authorized signatory<input name="signatory" maxLength={100} required /></label>
          <label>Signatory title<input name="title" maxLength={100} required /></label>
        </div>
        <label className="summary-dismissal-confirmation">
          <input type="checkbox" name="confirmed" required />
          I confirm that management approved the dismissal and these are the final misconduct findings.
        </label>
        <button type="submit" disabled={!effective}>Generate letter</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {letter && (
        <>
          <div className="summary-dismissal-toolbar">
            <strong>Letter preview</strong>
            <button type="button" onClick={print} disabled={printing}>Print / Save PDF</button>
          </div>
          <article className="summary-dismissal-paper" ref={printSource}>
            <header>
              <img src="/zrt-logo-transparent.png" alt="" />
              <strong>{company}</strong>
            </header>
            <p>Private and confidential<br />{letter.issueDate}{letter.reference && <><br />Reference {letter.reference}</>}</p>
            <p><strong>{employeeName}</strong><br />Employee No. {employeeNumber}</p>
            <h2>Summary Dismissal for Gross Misconduct</h2>
            <p>Dear {employeeName},</p>
            <p>Following the disciplinary review, {company} has decided to summarily dismiss you from employment with effect from <strong>{letter.effective}</strong> for gross misconduct involving {letter.misconduct.toLowerCase()}.</p>
            <p className="summary-dismissal-findings">{letter.findings}</p>
            <p>Your employment ends without notice or pay in lieu of notice. Salary and benefits cease to accrue from the effective date. Company gratuity, exit benefits and annual leave allowance are payable only to the extent that an entitlement has accrued and remains due under the applicable employment terms and law. HR and Accounts will assess any earned wages and other accrued entitlements separately.</p>
            <p>Please return all company property in your possession to HR and complete the required handover and clearance.</p>
            <div className="summary-dismissal-signature">
              For {company}
              <strong>{letter.signatory}</strong>
              {letter.title}
            </div>
            <footer>Powered by CHRiS</footer>
          </article>
        </>
      )}
    </section>
  );
}
