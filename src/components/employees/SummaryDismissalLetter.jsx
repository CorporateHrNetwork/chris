import { useEffect, useRef, useState } from "react";
import "./SummaryDismissalLetter.css";
import SearchableRegistrySelect from "../common/SearchableRegistrySelect";
import { apiDownload, apiRequest, saveDownloadedBlob } from "../../services/api";

const company = "Zermatt Liquor Limited";
const handover = "Please return all Company property in your possession to the Branch HR & Admin Officer and complete the required handover.";
const appeal = "You may appeal this decision in writing to HR within five working days of the decision under Section 10.5 of the Handbook.";

const letterTemplates = {
  TERMINATION: {
    title: "Termination With Cause",
    policy: "Section 11.2 (Termination by Employer)",
    offer: "Clause 6 (Termination of Employment After Probation)",
    decision: "Following review, the Company has decided to terminate your employment for the cause stated below.",
    terms: "Any applicable notice, pay in lieu of notice and final entitlements will be handled under your employment terms and applicable law.",
  },
  JOB_ABANDONMENT: {
    title: "Termination of Employment for Job Abandonment",
    policy: "Section 11.5 of the HR Policy and Employee Handbook",
    offer: "Clause 7 (Absence from Duty)",
    decision: "Following a review of the circumstances set out below, Management has determined that your unauthorized absence constitutes job abandonment. Your employment with Zermatt Liquor Limited is terminated with effect from {{effectiveDate}}.",
    terms: "HR and Accounts will issue a final settlement statement showing any amounts payable and any lawful adjustments under the applicable employment terms and Company policy.",
    closing: handover + "\n\n" + appeal,
  },
  SUMMARY_DISMISSAL: {
    title: "Summary Dismissal for Gross Misconduct",
    policy: "Section 10.4 of the HR Policy and Employee Handbook",
    offer: "Clause 5 (Misconduct and Summary Dismissal)",
    decision: "Following a disciplinary review, Management determined that the conduct set out below constitutes gross misconduct. You are summarily dismissed with effect from {{effectiveDate}}, without notice or pay in lieu of notice.",
    terms: "By virtue of the evidence available and the resulting finding of gross misconduct, you forfeit the salary earned in the payroll period in which the dismissal takes effect, annual leave allowance, gratuity and all other employment or exit benefits.",
    closing: handover + "\n\n" + appeal,
  },
};

const separationCauses = {
  JOB_ABANDONMENT: { label: "Job abandonment" },
  THEFT: { label: "Theft", policy: "Section 10.2 (Gross Misconduct)", offer: "Clause 5 (Misconduct and Summary Dismissal)", summary: true, forfeiture: true },
  FRAUD: { label: "Fraud", policy: "Section 10.2 (Gross Misconduct)", offer: "Clause 5 (Misconduct and Summary Dismissal)", summary: true, forfeiture: true },
  DISHONESTY: { label: "Related dishonest conduct", policy: "Section 10.2 (Gross Misconduct)", offer: "Clause 5 (Misconduct and Summary Dismissal)", summary: true, forfeiture: true },
  MISCONDUCT: { label: "Other misconduct", policy: "Sections 10.2 and 10.3 (Misconduct and Disciplinary Workflow)", offer: "Clause 5 (Misconduct and Summary Dismissal)", summary: true },
  ABSENCE: { label: "Unauthorized absence", policy: "Section 7.3 (Attendance and Punctuality)", offer: "Clause 7 (Absence from Duty)" },
  PERFORMANCE: { label: "Performance", policy: "Section 6.1 (Performance Appraisal)", offer: "Clause 14 (Job Responsibilities)" },
  PROBATION: { label: "Termination during probation", policy: "Section 2.7 (Probationary Period)", offer: "Clause 3 (Probationary Period)" },
  OTHER: { label: "Other documented cause" },
};

function buildLetterDraft({ exitType, causeType, summaryDismissal, effectiveDate, findings }) {
  const cause = separationCauses[causeType];
  if (!cause) return null;
  const type = exitType === "JOB_ABANDONMENT" ? "JOB_ABANDONMENT"
    : summaryDismissal && cause.summary ? "SUMMARY_DISMISSAL" : "TERMINATION";
  const template = letterTemplates[type];
  const sentence = type === "TERMINATION"
    ? `Following review, the Company has decided to terminate your employment with effect from ${effectiveDate} on the ground of ${cause.label.toLowerCase()}.`
    : template.decision.replace("{{effectiveDate}}", effectiveDate);
  const decision = type === "SUMMARY_DISMISSAL"
    ? `Management determined that the conduct described below constitutes gross misconduct involving ${cause.label.toLowerCase()}. You are summarily dismissed with effect from ${effectiveDate}, without notice or pay in lieu of notice.`
    : sentence;
  return {
    ...template,
    type,
    decision,
    terms: type === "SUMMARY_DISMISSAL" && !cause.forfeiture
      ? "HR and Accounts will issue a final settlement statement showing any amounts payable and any lawful adjustments under the applicable employment terms and Company policy."
      : template.terms,
    policy: type === "TERMINATION" && cause.policy ? template.policy + "; " + cause.policy : template.policy,
    offer: type === "TERMINATION" && cause.offer
      ? [cause.offer, ...(causeType === "PROBATION" ? [] : [template.offer])].join("; ")
      : template.offer,
    cause: findings,
  };
}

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
  header div { color: #17583b; font-weight: 700; }
  .summary-dismissal-meta, footer { color: #4b5a50; }
  h2 { color: #17583b; font-size: 16pt; margin-top: 20px; break-after: avoid; }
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
  employeeName, employeeNumber, branchName, effectiveDate, onClose, exitId, exitType, recordedCause, terminationReasonClass,
}) {
  const [reason, setReason] = useState(recordedCause || "");
  const [causeType, setCauseType] = useState(exitType === "JOB_ABANDONMENT" ? "JOB_ABANDONMENT"
    : terminationReasonClass === "PERFORMANCE" ? "PERFORMANCE" : terminationReasonClass === "MISCONDUCT" ? "MISCONDUCT" : "");
  const [summaryDismissal, setSummaryDismissal] = useState(false);
  const misconductExit = terminationReasonClass === "MISCONDUCT";
  const causeOptions = exitType === "JOB_ABANDONMENT" ? ["JOB_ABANDONMENT"]
    : misconductExit ? ["THEFT", "FRAUD", "DISHONESTY", "MISCONDUCT", "ABSENCE", "OTHER"]
    : terminationReasonClass === "PERFORMANCE" ? ["PERFORMANCE", "PROBATION"]
    : ["PERFORMANCE", "PROBATION", "OTHER"];
  const canChooseSummary = misconductExit && Boolean(separationCauses[causeType]?.summary);
  const [draft, setDraft] = useState(null);
  const formSection = useRef(null);
  const printSource = useRef(null);
  const [reviewedLetter, setLetter] = useState(null);
  const [draftEvidence, setDraftEvidence] = useState(null);
  const [needsEvidence, setNeedsEvidence] = useState(false);
  const [workflow, setWorkflow] = useState(null);
  const [signatorySearch, setSignatorySearch] = useState("");
  const [signatoryName, setSignatoryName] = useState("");
  const [signatoryTitle, setSignatoryTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [printing, setPrinting] = useState(false);
  const effective = formatDate(effectiveDate);
  const endpoint = `/api/exits/${encodeURIComponent(exitId)}/separation-letter`;
  const letter = ["APPROVED", "PENDING"].includes(workflow?.status) ? workflow.letter : reviewedLetter;
  const editable = ["DRAFT", "OUTDATED"].includes(workflow?.status);
  const prefill = workflow?.prefill;
  const issueDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Lagos", dateStyle: "short" }).format(new Date());
  const signatoryOptions = (prefill?.signatories || []).map(person => ({
    value: person.id, label: [person.name, person.title].filter(Boolean).join(" · "), person,
  }));

  useEffect(() => {
    let active = true;
    apiRequest(endpoint).then(result => {
      if (!active) return;
      setWorkflow(result.data);
      const defaults = result.data?.prefill;
      if (defaults?.approvedFindings) setReason(defaults.approvedFindings);
      if (defaults?.defaultSignatory) {
        setSignatoryName(defaults.defaultSignatory.name);
        setSignatoryTitle(defaults.defaultSignatory.title);
      }
    }).catch(requestError => {
      if (active) setError(requestError.message || "Unable to load the separation letter.");
    });
    return () => { active = false; };
  }, [endpoint]);

  useEffect(() => {
    formSection.current?.scrollIntoView({ block: "nearest" });
  }, []);

  function draftFromReason(event) {
    event.preventDefault();
    const findings = reason.trim();
    if (!effective || !findings || !causeOptions.includes(causeType)) {
      setError("Select the separation cause, enter the established findings, and verify the effective date.");
      return;
    }
    const generated = buildLetterDraft({ exitType, causeType, summaryDismissal: canChooseSummary && summaryDismissal, effectiveDate: effective, findings });
    setError("");
    setDraft(generated);
    setNeedsEvidence(generated.type === "SUMMARY_DISMISSAL");
    setDraftEvidence(null);
    setLetter(null);
  }

  function generate(event) {
    event.preventDefault();
    if (!draft) return;
    const form = new FormData(event.currentTarget);
    const fields = Object.fromEntries(
      ["issueDate", "reference", "cause", "policyReference", "offerReference", "relatedOfferReference", "decision", "terms", "closing", "signatory", "title", "heading"]
        .map(key => [key, String(form.get(key) || "").trim()])
    );
    const summary = draft.type === "SUMMARY_DISMISSAL" || /\b(summary dismissal|summarily dismiss(?:ed)?)\b/i.test(fields.heading + " " + fields.decision);
    const evidenceNote = String(form.get("evidenceNote") || "").trim();
    const file = form.get("evidenceFile");
    const evidenceFile = file?.size ? file : null;
    if (summary && !evidenceNote && !evidenceFile) {
      setError("Enter a description of the evidence or upload an evidence file before proceeding.");
      return;
    }
    if (evidenceFile?.size > 5 * 1024 * 1024) {
      setError("The evidence file must be 5 MB or smaller.");
      return;
    }
    const issueDate = formatDate(fields.issueDate);
    if (!effective || !issueDate || !fields.heading || !fields.cause || !fields.policyReference || !fields.offerReference ||
        !fields.decision || !fields.signatory || !fields.title || !form.has("confirmed")) {
      setError("Complete the required fields and confirm the approved decision.");
      return;
    }
    setError("");
    setDraftEvidence(summary ? { note: evidenceNote, file: evidenceFile } : null);
    setLetter({ ...fields, type: summary ? "SUMMARY_DISMISSAL" : draft.type });
  }

  async function submit(action) {
    if (saving) return;
    setError("");
    setSaving(true);
    try {
      let body = action === "approve"
        ? { revision: workflow.revision, confirmed: true }
        : { letter: reviewedLetter, evidenceNote: draftEvidence?.note, confirmed: true };
      if (action === "submit" && draftEvidence?.file) {
        const multipart = new FormData();
        multipart.set("letterData", JSON.stringify(body));
        multipart.set("evidenceFile", draftEvidence.file);
        body = multipart;
      }
      const result = await apiRequest(endpoint + "/" + action, { method: "POST", body });
      setWorkflow(result.data);
      setDraft(null);
      setDraftEvidence(null);
      setLetter(null);
    } catch (requestError) {
      setError(requestError.message || "Unable to update the separation letter.");
    } finally {
      setSaving(false);
    }
  }

  async function downloadEvidence() {
    setError("");
    try {
      const document = await apiDownload(endpoint + "/evidence?revision=" + encodeURIComponent(workflow.revision));
      saveDownloadedBlob(document);
    } catch (requestError) {
      setError(requestError.message || "Unable to download the evidence attachment.");
    }
  }

  async function print() {
    if (!printSource.current || printing) return;
    setError("");
    setPrinting(true);
    try {
      const result = await apiRequest(endpoint);
      if (result.data?.status !== "APPROVED" || result.data.revision !== workflow?.revision) {
        setWorkflow(result.data);
        setLetter(null);
        setError("Only the current approved letter can be printed for issuance.");
        return;
      }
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
      {editable && <form onSubmit={draftFromReason}>
        <div className="summary-dismissal-fields">
          <label>Cause for the recorded exit
            <select value={causeType} onChange={event => {
              setCauseType(event.target.value);
              setSummaryDismissal(false);
              setDraft(null);
              setLetter(null);
              setError("");
            }} required>
              <option value="">Select the cause</option>
              {causeOptions.map(value => <option key={value} value={value}>{separationCauses[value].label}</option>)}
            </select>
          </label>
          {canChooseSummary && (
            <label className="summary-dismissal-confirmation">
              <input type="checkbox" checked={summaryDismissal} onChange={event => {
                setSummaryDismissal(event.target.checked);
                setDraft(null);
                setLetter(null);
                setError("");
              }} />
              Management decision is Summary Dismissal
            </label>
          )}
          <label className="summary-dismissal-wide">Reason for separation and established findings
            <textarea rows={5} maxLength={2500} value={reason} onChange={event => {
              setReason(event.target.value);
              setDraft(null);
              setLetter(null);
              setError("");
            }} required />
          </label>
        </div>
        <button type="submit" disabled={!effective || !reason.trim() || !causeType || Boolean(draft)}>Generate draft from reason</button>
      </form>}
      {editable && draft && <>
        <h3>Review generated letter</h3>
        {prefill?.caseStatus && !prefill.approvedFindings && <p>CHRiS has no approved findings text to copy from the linked case. Use the confirmed findings before approval.</p>}
        <p>CHRiS selected <strong>{draft.title}</strong>. Confirm the prefilled references against the employee’s signed offer and applicable handbook before approval.</p>
        <form onSubmit={generate} onChange={event => {
          const fields = event.currentTarget.elements;
          setNeedsEvidence(draft.type === "SUMMARY_DISMISSAL" ||
            /\b(summary dismissal|summarily dismiss(?:ed)?)\b/i.test(fields.heading.value + " " + fields.decision.value));
          setLetter(null);
          setError("");
        }}>
          <div className="summary-dismissal-fields">
            <label>Issue date<input name="issueDate" type="date" defaultValue={issueDay} required /></label>
            <label>Letter or case reference<input name="reference" defaultValue={prefill?.caseReference || ""} maxLength={100} /></label>
            <label>Letter heading
              <input name="heading" defaultValue={draft.title} maxLength={200} required />
            </label>
            <label>HR policy clause reference
              <input name="policyReference" defaultValue={prefill?.policyReference ? [...new Set([draft.policy, prefill.policyReference])].join("; ").slice(0, 200) : draft.policy} maxLength={200} required />
            </label>
            <label>Signed offer letter clause reference
              <input name="offerReference" defaultValue={draft.offer || ""} maxLength={200} required />
            </label>
            {prefill?.offerReference && <label>CHRiS offer reference
              <input name="relatedOfferReference" defaultValue={prefill.offerReference} maxLength={100} />
            </label>}
            <label className="summary-dismissal-wide">Cause and established findings
              <textarea name="cause" defaultValue={draft.cause} rows={5} maxLength={2500} required />
            </label>
            <label className="summary-dismissal-wide">Decision wording
              <textarea name="decision" defaultValue={draft.decision} rows={3} maxLength={2500} required />
            </label>
            <label className="summary-dismissal-wide">Notice and final settlement wording
              <textarea name="terms" defaultValue={draft.terms} rows={4} maxLength={2500} />
            </label>
            {needsEvidence && (
              <fieldset className="summary-dismissal-wide">
                <legend>Supporting evidence for Head HR review</legend>
                <p>Provide a description, an attachment, or both. Supporting evidence stays with the approval record.</p>
                <label>Evidence description
                  <textarea name="evidenceNote" rows={4} maxLength={8000} />
                </label>
                <label>Evidence file (PDF, PNG or JPEG, up to 5 MB)
                  <input name="evidenceFile" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" />
                </label>
              </fieldset>
            )}
            <label className="summary-dismissal-wide">Handover and appeal wording
              <textarea name="closing" defaultValue={draft.closing || handover} rows={4} maxLength={2500} />
            </label>
            <label className="summary-dismissal-wide">Find an authorized signatory
              <SearchableRegistrySelect
                value={signatorySearch}
                options={signatoryOptions}
                ariaLabel="Search authorized signatory by name or title"
                placeholder="Search by name or title"
                onChange={(query, option) => {
                  setSignatorySearch(query);
                  if (option) {
                    setSignatoryName(option.person.name);
                    setSignatoryTitle(option.person.title);
                    setLetter(null);
                  }
                }}
              />
            </label>
            <label>Authorized signatory
              <input name="signatory" value={signatoryName} onChange={event => setSignatoryName(event.target.value)} maxLength={100} required />
            </label>
            <label>Signatory title
              <input name="title" value={signatoryTitle} onChange={event => setSignatoryTitle(event.target.value)} maxLength={100} required />
            </label>
          </div>
          <label className="summary-dismissal-confirmation">
            <input type="checkbox" name="confirmed" required />
            I confirm that management approved the selected decision and that the grounds and clause references are correct.
          </label>
          <button type="submit" disabled={!effective}>Preview reviewed letter</button>
        </form>
      </>}
      {workflow?.status === "PENDING" && <p role="status">Pending Head HR approval for issuance.</p>}
      {workflow?.status === "APPROVED" && <p role="status">Approved by Head HR for issuance.</p>}
      {(workflow?.evidence || (editable && reviewedLetter && draftEvidence)) && (
        <section aria-label="Supporting evidence">
          <h3>Supporting evidence</h3>
          {(workflow?.evidence?.note || draftEvidence?.note) && (
            <p className="summary-dismissal-findings">{workflow?.evidence?.note || draftEvidence?.note}</p>
          )}
          {workflow?.evidence?.fileName && (
            <button type="button" onClick={downloadEvidence}>Download {workflow.evidence.fileName}</button>
          )}
          {editable && draftEvidence?.file && <p>Attachment {draftEvidence.file.name}</p>}
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {letter && (
        <>
          <div className="summary-dismissal-toolbar">
            <strong>Letter preview</strong>
            {editable && reviewedLetter && (
              <button type="button" disabled={saving} onClick={() => submit("submit")}>
                {workflow.canApprove ? "Approve for issuance" : "Submit to Head HR"}
              </button>
            )}
            {workflow?.status === "PENDING" && workflow.canApprove && (
              <button type="button" disabled={saving} onClick={() => submit("approve")}>Approve submitted letter for issuance</button>
            )}
            {workflow?.status === "APPROVED" && (
              <button type="button" onClick={print} disabled={printing}>Print / Save PDF</button>
            )}
          </div>
          <article className="summary-dismissal-paper" ref={printSource}>
            <header>
              <img src="/zrt-logo-transparent.png" alt={company} />
              {branchName && <div>{branchName}</div>}
            </header>
            <p className="summary-dismissal-meta">Private and confidential<br />{formatDate(letter.issueDate)}{letter.reference && <><br />Reference {letter.reference}</>}</p>
            <p><strong>{employeeName}</strong><br />Employee No. {employeeNumber}</p>
            <h2>{letter.heading}</h2>
            <p>Dear {employeeName},</p>
            <p className="summary-dismissal-findings">{letter.decision}</p>
            <p><strong>Effective date</strong> {effective}</p>
            <p className="summary-dismissal-findings">{letter.cause}</p>
            <p><strong>HR policy</strong> {letter.policyReference}<br /><strong>Offer letter</strong> {letter.offerReference}
              {letter.relatedOfferReference && <><br /><strong>CHRiS offer reference</strong> {letter.relatedOfferReference}</>}
            </p>
            {letter.terms && <p className="summary-dismissal-findings">{letter.terms}</p>}
            <p className="summary-dismissal-findings">{letter.closing ?? handover}</p>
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
