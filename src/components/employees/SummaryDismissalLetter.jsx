import { useEffect, useRef, useState } from "react";
import "./SummaryDismissalLetter.css";

const company = "Zermatt Liquor Limited";

const letterTemplates = {
  TERMINATION: {
    title: "Termination With Cause",
    policy: "Section 11.2",
    decision: "Following review, the Company has decided to terminate your employment for the cause stated below.",
    terms: "Any applicable notice, pay in lieu of notice and final entitlements will be handled under your employment terms and applicable law.",
  },
  JOB_ABANDONMENT: {
    title: "Termination for Job Abandonment",
    policy: "Section 11.5",
    decision: "Following review of your absence and the opportunity provided to respond, the Company has determined that your employment has ended on the grounds of job abandonment.",
    terms: "Any notice, final entitlements and lawful adjustments will be determined under your employment terms and applicable law.",
  },
  SUMMARY_DISMISSAL: {
    title: "Summary Dismissal for Gross Misconduct",
    policy: "Section 10.4",
    decision: "Following the disciplinary review, the Company has decided to summarily dismiss you for the gross misconduct stated below.",
    terms: "Your employment ends without notice or pay in lieu of notice. HR and Accounts will determine final entitlements under your employment terms and applicable law. You may appeal the decision in writing to HR within five working days under Section 10.5 of the Company handbook.",
  },
};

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

async function printLetter(source, title) {
  const frame = document.createElement("iframe");
  frame.title = title + " print preview";
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0";
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win) throw new Error("Print preview could not be opened.");
    doc.title = title;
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

export default function SummaryDismissalLetter({
  employeeName, employeeNumber, effectiveDate, onClose, exitType, recordedCause, allowsSummaryDismissal,
}) {
  const availableTypes = !exitType ? ["SUMMARY_DISMISSAL"] : exitType === "JOB_ABANDONMENT" ? ["JOB_ABANDONMENT"]
    : allowsSummaryDismissal ? ["TERMINATION", "SUMMARY_DISMISSAL"] : ["TERMINATION"];
  const [type, setType] = useState(availableTypes[0]);
  const template = letterTemplates[type];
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
      ["issueDate", "reference", "cause", "policyReference", "offerReference", "decision", "terms", "signatory", "title"].map(key => [key, String(form.get(key) || "").trim()])
    );
    const issueDate = formatDate(fields.issueDate);
    if (!effective || !issueDate || !fields.cause || !fields.policyReference || !fields.offerReference || !fields.decision || !fields.signatory || !fields.title || !form.has("confirmed")) {
      setError("Complete the required fields and confirm the approved decision.");
      return;
    }
    setError("");
    setLetter({ ...fields, issueDate, effective, heading: template.title });
  }

  async function print() {
    if (!printSource.current || printing) return;
    setError("");
    setPrinting(true);
    try {
      await printLetter(printSource.current, letter.heading);
    } catch {
      setError("Unable to open print preview. Try Print / Save PDF again.");
    } finally {
      setPrinting(false);
    }
  }

  return (
    <section className="summary-dismissal" ref={formSection} aria-label="Separation Letter">
      <div className="summary-dismissal-toolbar">
        <h2>{exitType ? "Separation Letter" : "Summary Dismissal Letter"}</h2>
        <button type="button" onClick={onClose}>Close letter</button>
      </div>
      <p>{employeeName} ({employeeNumber}) · Effective {effective || "date unavailable"}</p>
      <form onSubmit={generate} onChange={() => { setLetter(null); setError(""); }}>
        <div className="summary-dismissal-fields">
          <label>Issue date<input name="issueDate" type="date" required /></label>
          <label>Letter or case reference<input name="reference" maxLength={100} /></label>
          {exitType && <label>Separation letter type
            <select value={type} onChange={event => setType(event.target.value)}>
              {availableTypes.map(value => <option key={value} value={value}>{letterTemplates[value].title}</option>)}
            </select>
          </label>}
          <label>HR policy clause reference
            <input key={type + "-policy"} name="policyReference" defaultValue={template.policy} maxLength={200} required />
          </label>
          <label>Signed offer letter clause reference
            <input key={type + "-offer"} name="offerReference" maxLength={200} required />
          </label>
          <label className="summary-dismissal-wide">Cause and established findings
            <textarea name="cause" defaultValue={recordedCause || ""} rows={5} maxLength={2500} required />
          </label>
          <label className="summary-dismissal-wide">Decision wording
            <textarea key={type + "-decision"} name="decision" defaultValue={template.decision} rows={3} maxLength={2500} required />
          </label>
          <label className="summary-dismissal-wide">Notice and final settlement wording
            <textarea key={type + "-terms"} name="terms" defaultValue={template.terms} rows={4} maxLength={2500} />
          </label>
          <label>Authorized signatory<input name="signatory" maxLength={100} required /></label>
          <label>Signatory title<input name="title" maxLength={100} required /></label>
        </div>
        <label className="summary-dismissal-confirmation">
          <input key={type + "-confirmed"} type="checkbox" name="confirmed" required />
          I confirm that management approved the selected decision and that the grounds and clause references are correct.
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
            <h2>{letter.heading}</h2>
            <p>Dear {employeeName},</p>
            <p className="summary-dismissal-findings">{letter.decision}</p>
            <p><strong>Effective date</strong> {letter.effective}</p>
            <p className="summary-dismissal-findings">{letter.cause}</p>
            <p><strong>HR policy</strong> {letter.policyReference}<br /><strong>Offer letter</strong> {letter.offerReference}</p>
            {letter.terms && <p className="summary-dismissal-findings">{letter.terms}</p>}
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
