import { useEffect, useRef, useState } from "react";
import "./SummaryDismissalLetter.css";
import SearchableRegistrySelect from "../common/SearchableRegistrySelect";
import { apiDownload, apiRequest, saveDownloadedBlob } from "../../services/api";

const company = "Zermatt Liquor Limited";
const handover = "Please return all Company property in your possession to the Branch HR & Admin Officer and complete the required handover.";
const terminationHandover = "You are required to return all Company property in your possession to the Branch HR & Admin Officer and complete all outstanding handover and exit clearance requirements.";
const jobAbandonmentAppeal = "You may appeal this decision in writing to HR within five working days of the decision.";
const appeal = "You may appeal this decision in writing to HR within five working days of the decision under Section 10.5 of the Handbook.";

const letterTemplates = {
  TERMINATION: {
    title: "Termination With Cause",
    policy: "Section 11.2 (Termination by Employer)",
    offer: "Clause 6 (Termination of Employment After Probation)",
    decision: "Following a review of your case, Management has decided to terminate your employment with Zermatt Liquor Limited, with effect from {{effectiveDate}}, on the grounds set out below.",
    terms: "Any applicable notice entitlement, payment in lieu of notice and outstanding employment benefits shall be determined and administered in accordance with your contractual terms of employment.",
    closing: terminationHandover,
  },
  JOB_ABANDONMENT: {
    title: "Termination of Employment for Job Abandonment",
    policy: "Section 11.5 of the HR Policy and Employee Handbook",
    offer: "Clause 7 (Absence from Duty)",
    decision: "Following a review of the circumstances set out below, Management has determined that your unauthorized absence constitutes job abandonment. Your employment with Zermatt Liquor Limited is terminated with effect from {{effectiveDate}}.",
    terms: "HR and Accounts will issue a final settlement statement showing any amounts payable and any lawful adjustments under the applicable employment terms and Company policy.",
    closing: handover + "\n\n" + jobAbandonmentAppeal,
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
  THEFT: { label: "Theft", policy: "Section 10.2 (Levels of Misconduct)", offer: "Clause 5 (Misconduct and Summary Dismissal)", summary: true, forfeiture: true },
  FRAUD: { label: "Fraud", policy: "Section 10.2 (Levels of Misconduct)", offer: "Clause 5 (Misconduct and Summary Dismissal)", summary: true, forfeiture: true },
  DISHONESTY: { label: "Related dishonest conduct", policy: "Section 10.2 (Levels of Misconduct)", offer: "Clause 5 (Misconduct and Summary Dismissal)", summary: true, forfeiture: true },
  MISCONDUCT: { label: "Other misconduct", policy: "Sections 10.2 and 10.3 (Misconduct and Disciplinary Workflow)", offer: "Clause 5 (Misconduct and Summary Dismissal)", summary: true },
  ABSENCE: { label: "Unauthorized absence", policy: "Section 7.3 (Attendance and Punctuality)", offer: "Clause 7 (Absence from Duty)" },
  PERFORMANCE: { label: "Performance", policy: "Section 6.1 (Performance Appraisal)", offer: "Clause 14 (Job Responsibilities)" },
  PROBATION: { label: "Termination during probation", policy: "Section 2.7 (Probationary Period)", offer: "Clause 3 (Probationary Period)" },
  OTHER: { label: "Other documented cause" },
};

function suggestedProvisions(text) {
  const value = String(text || "").toLowerCase();
  const customerImage = /\b(customers?|guests?|clients?|patrons?)\b/.test(value) &&
    /\b(photos?|photograph\w*|pictures?|images?|videos?|film(?:ing|ed)?|snapp(?:ing|ed)|recordings?)\b/.test(value);
  const privacy = customerImage || /\b(confidential\w*|privacy|data (?:protection|leak\w*|breach\w*)|(?:personal|customer|employee|guest) (?:information|data|details|records))\b/.test(value);
  const matches = [];
  if (privacy) matches.push(["Section 7.5 (Confidentiality and Data Protection)", "Clause 10 (Confidentiality and Conduct)"]);
  if (/\b(posted|posting|published|publishing|uploaded|shared)\b/.test(value) &&
      /\b(social media|online|instagram|facebook|tiktok)\b/.test(value)) {
    matches.push(["Section 7.9 (Social Media and Media Publication Guidelines)", "Clause 10 (Confidentiality and Conduct)"]);
  }
  if (/\b(absenteeism|lateness|late arrival|unauthori[sz]ed absence|absent without|absence without)\b/.test(value)) {
    matches.push(["Section 7.3 (Attendance and Punctuality)", "Clause 7 (Absence from Duty)"]);
  }
  if (/\b(theft|fraud|stealing|misappropriation|bribery|fighting|gross insubordination)\b/.test(value)) {
    matches.push(["Section 10.2 (Levels of Misconduct)", "Clause 5 (Misconduct and Summary Dismissal)"]);
  }
  if (/\b(underperformance|poor performance|unsatisfactory performance|failure to meet targets)\b/.test(value)) {
    matches.push(["Section 6.1 (Performance Appraisal Policy)", "Clause 14 (Job Responsibilities)"]);
  }
  return matches;
}

function addReferences(existing, suggestions) {
  let result = existing || "";
  for (const item of suggestions) {
    const number = item.split(" (")[0];
    if (result.split(/;\s*/).some(ref => ref === number || ref.startsWith(number + " "))) continue;
    const next = [result, item].filter(Boolean).join("; ");
    if (next.length <= 200) result = next;
  }
  return result;
}

function subjectFor(letter) {
  const heading = letter.heading?.trim().replace(/^subject\s*:\s*/i, "");
  return "Subject: " + (heading || letterTemplates[letter.type]?.title || "Separation from Employment");
}

function buildLetterDraft({ exitType, causeType, summaryDismissal, effectiveDate, findings }) {
  const cause = separationCauses[causeType];
  if (!cause) return null;
  const type = exitType === "JOB_ABANDONMENT" ? "JOB_ABANDONMENT"
    : summaryDismissal && cause.summary ? "SUMMARY_DISMISSAL" : "TERMINATION";
  const template = letterTemplates[type];
  const sentence = type === "TERMINATION"
    ? ["THEFT", "FRAUD", "DISHONESTY", "MISCONDUCT", "ABSENCE"].includes(causeType)
      ? `Following a review of your disciplinary case, Management has decided to terminate your employment with Zermatt Liquor Limited, with effect from ${effectiveDate}, on the grounds of established misconduct.`
      : template.decision.replace("{{effectiveDate}}", effectiveDate)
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

function cleanDraftingInstruction(value) {
  return String(value || "").replace(/(?:^|[ \t]+|\r?\n)redraft[ \t]+professionally[.!?]*(?=\s*(?:$|\r?\n))/gi, "").trim();
}

function formatDate(value) {
  const day = String(value || "").slice(0, 10);
  const date = new Date(day + "T00:00:00Z");
  if (!day || Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  }).format(date);
}

export default function SummaryDismissalLetter({
  useZermattProvisions, employeeName, employeeNumber, branchName, effectiveDate, onClose, exitId, exitType, recordedCause, terminationReasonClass,
}) {
  const [reviewCause, setReviewCause] = useState("");
  const suggestions = useZermattProvisions ? suggestedProvisions(reviewCause) : [];
  const [reason, setReason] = useState(cleanDraftingInstruction(recordedCause));
  const [causeType, setCauseType] = useState(exitType === "JOB_ABANDONMENT" ? "JOB_ABANDONMENT"
    : terminationReasonClass === "PERFORMANCE" ? "PERFORMANCE" : terminationReasonClass === "MISCONDUCT" ? "MISCONDUCT" : "");
  const [summaryDismissal, setSummaryDismissal] = useState(false);
  const misconductExit = terminationReasonClass === "MISCONDUCT";
  const causeOptions = exitType === "JOB_ABANDONMENT" ? ["JOB_ABANDONMENT"]
    : misconductExit ? ["THEFT", "FRAUD", "DISHONESTY", "MISCONDUCT", "ABSENCE", "OTHER"]
    : terminationReasonClass === "PERFORMANCE" ? ["PERFORMANCE", "PROBATION"]
    : ["PERFORMANCE", "PROBATION", "OTHER"];
  const canChooseSummary = misconductExit && Boolean(separationCauses[causeType]?.summary);
  const [editingSubmitted, setEditingSubmitted] = useState(false);
  const [draft, setDraft] = useState(null);
  const formSection = useRef(null);
  const printSource = useRef(null);
  const [reviewedLetter, setLetter] = useState(null);
  const [draftEvidence, setDraftEvidence] = useState(null);
  const [signatureFile, setSignatureFile] = useState(null);
  const [useDefaultSignature, setUseDefaultSignature] = useState(true);
  const [signaturePreview, setSignaturePreview] = useState("");
  const [checkingSignature, setCheckingSignature] = useState(false);
  const signatureRequest = useRef(0);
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
  const submittedLetter = editingSubmitted ? workflow?.letter : null;
  const letter = editingSubmitted ? reviewedLetter
    : ["APPROVED", "PENDING"].includes(workflow?.status) ? workflow.letter : reviewedLetter;
  const editable = ["DRAFT", "OUTDATED"].includes(workflow?.status);
  const hasDefaultSignature = Boolean(workflow?.canApprove && workflow?.defaultSignatureSignatory && letter?.signatory === workflow.defaultSignatureSignatory && ["TERMINATION", "JOB_ABANDONMENT"].includes(letter?.type));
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
      if (defaults?.approvedFindings) setReason(cleanDraftingInstruction(defaults.approvedFindings));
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
    const findings = cleanDraftingInstruction(reason);
    if (!effective || !findings || !causeOptions.includes(causeType)) {
      setError("Select the separation cause, enter the established findings, and verify the effective date.");
      return;
    }
    const generated = buildLetterDraft({ exitType, causeType, summaryDismissal: canChooseSummary && summaryDismissal, effectiveDate: effective, findings });
    setError("");
    setReviewCause(findings);
    setReason(findings);
    if (useZermattProvisions) {
      const matches = suggestedProvisions(findings);
      generated.policy = addReferences(prefill?.policyReference, [...matches.map(pair => pair[0]), ...generated.policy.split("; ")]);
      generated.offer = addReferences(generated.offer, matches.map(pair => pair[1]));
      if (generated.type === "TERMINATION" && causeType === "MISCONDUCT" && matches.some(([policy]) => policy.startsWith("Section 7.5"))) {
        generated.cause = findings + "\n\nYour conduct constitutes a breach of the standards of professional conduct, confidentiality and data protection expected of employees of the Company.";
      }
    }
    setDraft(generated);
    clearSignature();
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
    fields.cause = cleanDraftingInstruction(fields.cause);
    const summary = draft.type === "SUMMARY_DISMISSAL" || /\b(summary dismissal|summarily dismiss(?:ed)?)\b/i.test(fields.heading + " " + fields.decision);
    const evidenceNote = String(form.get("evidenceNote") || "").trim();
    const file = form.get("evidenceFile");
    const evidenceFile = file?.size ? file : null;
    if (summary && !evidenceNote && !evidenceFile && !(editingSubmitted && workflow.evidence)) {
      setError("Enter a description of the evidence or upload an evidence file before proceeding.");
      return;
    }
    if (evidenceFile?.size > 5 * 1024 * 1024) {
      setError("The evidence file must be 5 MB or smaller.");
      return;
    }
    const issueDate = formatDate(fields.issueDate);
    if (!effective || !issueDate || !fields.heading || !fields.cause || !fields.offerReference ||
        !fields.decision || !fields.signatory || !fields.title || !form.has("confirmed")) {
      setError("Complete the required fields and confirm the approved decision.");
      return;
    }
    setError("");
    setDraftEvidence(summary ? { note: evidenceNote, file: evidenceFile } : null);
    setLetter({ ...fields, type: summary ? "SUMMARY_DISMISSAL" : draft.type });
  }

  function clearSignature() {
    signatureRequest.current++;
    setSignatureFile(null);
    setSignaturePreview("");
    setCheckingSignature(false);
  }

  async function selectSignature(event) {
    clearSignature();
    setError("");
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 512 * 1024) {
      event.target.value = "";
      setError("Upload a PNG or JPEG signature image no larger than 512 KB.");
      return;
    }
    const request = signatureRequest.current;
    setCheckingSignature(true);
    try {
      const url = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const img = new Image();
      img.src = url;
      await img.decode();
      if (request !== signatureRequest.current) return;
      setSignatureFile(file);
      setSignaturePreview(url);
    } catch {
      if (request === signatureRequest.current) setError("The selected signature could not be read as an image.");
    } finally {
      if (request === signatureRequest.current) setCheckingSignature(false);
    }
  }

  async function submit(action) {
    if (saving || checkingSignature) return;
    setError("");
    setSaving(true);
    try {
      let body = action === "approve"
        ? { revision: workflow.revision, confirmed: true, ...(editingSubmitted ? { letter: reviewedLetter } : {}) }
        : { letter: reviewedLetter, evidenceNote: draftEvidence?.note, confirmed: true };
      body.useDefaultSignature = useDefaultSignature;
      if ((action === "submit" && draftEvidence?.file) || signatureFile) {
        const multipart = new FormData();
        multipart.set("letterData", JSON.stringify(body));
        if (action === "submit" && draftEvidence?.file) multipart.set("evidenceFile", draftEvidence.file);
        if (signatureFile) multipart.set("signatureFile", signatureFile);
        body = multipart;
      }
      const result = await apiRequest(endpoint + "/" + action, { method: "POST", body });
      setWorkflow(result.data);
      clearSignature();
      setEditingSubmitted(false);
      setDraft(null);
      setDraftEvidence(null);
      setLetter(null);
    } catch (requestError) {
      setError(requestError.message || "Unable to update the separation letter.");
    } finally {
      setSaving(false);
    }
  }

  async function attachApprovedDefaultSignature() {
    if (saving || printing || !workflow?.canAttachDefaultSignature) return;
    if (!window.confirm("Attach your saved signature to this approved letter? The letter wording will remain unchanged and a new signed revision will be recorded.")) return;
    setSaving(true);
    setError("");
    try {
      const result = await apiRequest(endpoint + "/approve", { method: "POST", body: {
        revision: workflow.revision, confirmed: true, attachDefaultSignature: true,
      } });
      if (!result.data?.signatureImage) throw new Error("The signature was not returned. Refresh the letter before downloading.");
      setWorkflow(result.data);
    } catch (requestError) {
      setError(requestError.message || "Unable to attach the saved signature.");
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

  async function outputPdf(mode) {
    if (!printSource.current || printing) return;
    setError("");
    setPrinting(true);
    const source = printSource.current;
    let preview = null;
    // Open synchronously from the click so browsers do not block the PDF viewer
    // after the approval recheck and PDF generation. No confidential data is sent
    // to the new tab unless the existing approval is confirmed.
    if (mode === "print") {
      try {
        preview = window.open("about:blank", "_blank");
        if (preview) preview.opener = null;
      } catch {
        preview = null;
      }
    }
    try {
      const result = await apiRequest(endpoint);
      if (result.data?.status !== "APPROVED" || result.data.revision !== workflow?.revision) {
        preview?.close();
        setWorkflow(result.data);
        setLetter(null);
        setError("Only the current approved letter can be printed or downloaded for issuance.");
        return;
      }
      const { buildSeparationLetterPdf, downloadSeparationLetterPdf } = await import("../../utils/separationLetterPdf.js");
      const blob = await buildSeparationLetterPdf(source, letter.heading);
      if (preview && !preview.closed) {
        const url = URL.createObjectURL(blob);
        try {
          preview.location.replace(url);
          // Keep the PDF available until the browser viewer has loaded it.
          window.setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
        } catch {
          URL.revokeObjectURL(url);
          preview.close();
          downloadSeparationLetterPdf(blob, employeeNumber);
          setError("The PDF viewer could not be opened. The letter was downloaded instead; open the PDF and print it.");
        }
      } else {
        downloadSeparationLetterPdf(blob, employeeNumber);
        if (mode === "print") setError("The PDF viewer was blocked. The letter was downloaded instead; open the PDF and print it.");
      }
    } catch (requestError) {
      preview?.close();
      setError(requestError?.message || "Unable to prepare the approved letter PDF. Refresh and try again.");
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
      {(editable || editingSubmitted) && draft && <>
        <h3>{editingSubmitted ? "Edit submitted separation letter" : "Review generated letter"}</h3>
        {prefill?.caseStatus && !prefill.approvedFindings && <p>CHRiS has no approved findings text to copy from the linked case. Use the confirmed findings before approval.</p>}
        <p>CHRiS selected <strong>{draft.title}</strong>. Confirm the prefilled references against the employee’s signed offer and applicable handbook before approval.</p>
        <form onSubmit={generate} onChange={event => {
          const fields = event.currentTarget.elements;
          if (event.target.name !== "confirmed") fields.namedItem("confirmed").checked = false;
          setNeedsEvidence(draft.type === "SUMMARY_DISMISSAL" ||
            /\b(summary dismissal|summarily dismiss(?:ed)?)\b/i.test(fields.heading.value + " " + fields.decision.value));
          setLetter(null);
          setError("");
        }}>
          <div className="summary-dismissal-fields">
            <label>Issue date<input name="issueDate" type="date" defaultValue={submittedLetter?.issueDate ?? issueDay} required /></label>
            <label>Letter or case reference<input name="reference" defaultValue={submittedLetter?.reference ?? prefill?.caseReference ?? ""} maxLength={100} /></label>
            <label>Subject
              <input name="heading" defaultValue={submittedLetter?.heading ?? draft.title} maxLength={200} required />
            </label>
            {suggestions.length > 0 && <div className="summary-dismissal-wide" aria-live="polite">
              <strong>Suggested references from the findings</strong>
              {suggestions.map(([policy, offer]) => <p key={policy}>{policy} · {offer}</p>)}
              <p>Verify applicability against the signed offer and handbook. A match does not establish misconduct or determine the sanction. Review both fields after any edits. Each fits 200 characters.</p>
              <button type="button" onClick={event => {
                const form = event.currentTarget.form;
                for (const [index, name] of ["policyReference", "offerReference"].entries()) {
                  const field = form.elements.namedItem(name);
                  field.value = addReferences(field.value, suggestions.map(pair => pair[index]));
                }
                form.elements.namedItem("confirmed").checked = false;
                setLetter(null);
                setError("");
              }}>Add suggested references</button>
            </div>}
            <label>HR policy clause reference (optional)
              <input name="policyReference" defaultValue={submittedLetter?.policyReference ?? (useZermattProvisions ? draft.policy : prefill?.policyReference ? [...new Set([draft.policy, prefill.policyReference])].join("; ").slice(0, 200) : draft.policy)} maxLength={200} />
              <small>Leave blank to omit the HR policy section from the letter.</small>
            </label>
            <label>Signed offer letter clause reference
              <input name="offerReference" defaultValue={submittedLetter?.offerReference ?? draft.offer ?? ""} maxLength={200} required />
            </label>
            {(prefill?.offerReference || submittedLetter?.relatedOfferReference) && <label>CHRiS offer reference
              <input name="relatedOfferReference" defaultValue={submittedLetter?.relatedOfferReference ?? prefill?.offerReference} maxLength={100} />
            </label>}
            <label className="summary-dismissal-wide">Cause and established findings
              <textarea name="cause" defaultValue={draft.cause} onChange={event => setReviewCause(event.target.value)} rows={5} maxLength={2500} required />
            </label>
            <label className="summary-dismissal-wide">Decision wording
              <textarea name="decision" defaultValue={draft.decision} rows={3} maxLength={2500} required />
            </label>
            <label className="summary-dismissal-wide">Notice and final settlement wording
              <textarea name="terms" defaultValue={draft.terms} rows={4} maxLength={2500} />
            </label>
            {needsEvidence && !editingSubmitted && (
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
              <textarea name="closing" defaultValue={submittedLetter ? draft.closing : draft.closing || handover} rows={4} maxLength={2500} />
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
            I confirm that management approved the selected decision and that the grounds and any included clause references are correct.
          </label>
          <button type="submit" disabled={!effective}>Preview reviewed letter</button>
        </form>
      </>}
      {workflow?.status === "PENDING" && <p role="status">Pending Head HR approval for issuance.</p>}
      {workflow?.status === "PENDING" && workflow.canApprove && (
        <button type="button" disabled={saving} onClick={() => {
          setEditingSubmitted(!editingSubmitted);
          clearSignature();
          setLetter(null);
          setError("");
          if (editingSubmitted) {
            setDraft(null);
            return;
          }
          const submitted = workflow.letter;
          setReviewCause(submitted.cause);
          setDraft({ ...submitted, title: submitted.heading });
          setSignatoryName(submitted.signatory);
          setSignatoryTitle(submitted.title);
          setSignatorySearch("");
        }}>{editingSubmitted ? "Cancel edits" : "Edit submitted letter"}</button>
      )}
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
          {workflow?.canApprove && workflow.status !== "APPROVED" && (
            <fieldset className="summary-dismissal-signature-upload">
              <legend>Head of HR signature</legend>
              {hasDefaultSignature && !signatureFile && <label><input type="checkbox" checked={useDefaultSignature} onChange={event => setUseDefaultSignature(event.target.checked)} disabled={saving} /> Use saved Head of HR signature on approval (default)</label>}
              {hasDefaultSignature && !signatureFile && useDefaultSignature && <p>The saved signature will be attached to the approved letter and its PDF. Upload another signature below to replace it for this letter.</p>}
              <label>Signature image (PNG or JPEG, up to 512 KB)
                <input type="file" accept="image/png,image/jpeg" onChange={selectSignature} disabled={saving} />
              </label>
              {checkingSignature && <p role="status">Checking signature image…</p>}
              {signatureFile && <><p>{signatureFile.name}</p><button type="button" onClick={clearSignature} disabled={saving}>Remove signature</button></>}
              <p>Only Head HR can attach a signature to this letter. It is saved with the approved revision and included in its PDF. Upload only your own signature and verify the signatory name.</p>
            </fieldset>
          )}
          <div className="summary-dismissal-toolbar">
            <strong>Letter preview</strong>
            {editable && reviewedLetter && (
              <button type="button" disabled={saving || checkingSignature} onClick={() => submit("submit")}>
                {workflow.canApprove ? "Approve for issuance" : "Submit to Head HR"}
              </button>
            )}
            {workflow?.status === "PENDING" && workflow.canApprove && (
              <button type="button" disabled={saving || checkingSignature} onClick={() => submit("approve")}>{editingSubmitted ? "Approve edited letter for issuance" : "Approve submitted letter for issuance"}</button>
            )}
            {workflow?.status === "APPROVED" && (
              <div className="summary-dismissal-output-actions">
                {workflow.canAttachDefaultSignature && <button type="button" onClick={attachApprovedDefaultSignature} disabled={saving || printing}>{saving ? "Attaching signature…" : "Attach saved Head HR signature"}</button>}
                <button type="button" onClick={() => outputPdf("print")} disabled={printing || saving}>Open printable PDF</button>
                <button type="button" onClick={() => outputPdf("download")} disabled={printing || saving}>Download PDF</button>
              </div>
            )}
          </div>
          {workflow?.canAttachDefaultSignature && <p role="status">This letter was approved without a signature. Attach your saved signature before downloading the corrected PDF.</p>}
          <article className="summary-dismissal-paper" ref={printSource}>
            <header>
              <img src="/zrt-logo-transparent.png" alt={company} />
              {branchName && <div>{branchName}</div>}
            </header>
            <p className="summary-dismissal-meta">Private and confidential<br />{formatDate(letter.issueDate)}{letter.reference && <><br />Reference {letter.reference}</>}</p>
            <p><strong>{employeeName}</strong><br />Employee No. {employeeNumber}</p>
            <h2 className="separation-subject">{subjectFor(letter)}</h2>
            <p>Dear {employeeName},</p>
            <p className="summary-dismissal-findings">{letter.decision}</p>
            {!letter.decision.includes(effective) && <p><strong>Effective date</strong> {effective}</p>}
            <p className="summary-dismissal-findings">{letter.cause}</p>
            <p>{letter.policyReference?.trim() && <><strong>HR Policy and Employee Handbook</strong><br />{letter.policyReference}<br /><br /></>}<strong>Offer Letter</strong><br />{letter.offerReference}
              {letter.relatedOfferReference && <><br /><strong>CHRiS offer reference</strong> {letter.relatedOfferReference}</>}
            </p>
            {letter.terms && <p className="summary-dismissal-findings">{letter.terms}</p>}
            <p className="summary-dismissal-findings">{letter.closing ?? handover}</p>
            <div className="summary-dismissal-signature">
              Yours faithfully,<br />For: {company}
              {(workflow?.status === "APPROVED" ? workflow.signatureImage : signaturePreview) && <img
                className="separation-signature-image" src={workflow?.status === "APPROVED" ? workflow.signatureImage : signaturePreview} alt="Head of HR signature" />}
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

