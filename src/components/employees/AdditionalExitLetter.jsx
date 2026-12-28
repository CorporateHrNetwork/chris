import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../services/api";
import "./SummaryDismissalLetter.css";

const titles = { "resignation-acceptance": "Resignation Acceptance Letter", "pension-non-indebtedness": "Letter of Non-Indebtedness (Pension)" };
const formatDate = value => value ? new Date(value + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "";
const money = value => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(value || 0);
export default function AdditionalExitLetter({ exitId, kind, onClose }) {
  const pension = kind === "pension-non-indebtedness";
  const endpoint = `/api/exits/${encodeURIComponent(exitId)}/additional-letter/${encodeURIComponent(kind)}`;
  const [workflow, setWorkflow] = useState(null), [draft, setDraft] = useState(null);
  const [confirmed, setConfirmed] = useState(false), [remittanceConfirmed, setRemittanceConfirmed] = useState(false);
  const [remittanceReference, setRemittanceReference] = useState("");
  const [signatureFile, setSignatureFile] = useState(null), [useDefaultSignature, setUseDefaultSignature] = useState(true);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const paper = useRef(null);
  useEffect(() => {
    let active = true;
    setWorkflow(null); setError(""); setConfirmed(false); setRemittanceConfirmed(false); setRemittanceReference(""); setSignatureFile(null); setUseDefaultSignature(true);
    apiRequest(endpoint).then(response => {
      if (active) { setWorkflow(response.data); setDraft(response.data.draft); }
    }).catch(err => { if (active) setError(err.message || "Unable to prepare the letter."); });
    return () => { active = false; };
  }, [endpoint]);
  const record = workflow?.record, payroll = workflow?.payroll;
  const approved = workflow?.status === "APPROVED", pending = workflow?.status === "PENDING";
  const editable = workflow && !approved && (!pending || workflow.canApprove);
  const missingPension = pension && (!record?.pfa || !record?.rsaPin || !record?.startDate || !payroll?.periods?.length || payroll?.duplicatePeriods || payroll?.employeeTotal <= 0 || payroll?.employerTotal <= 0);
  const update = (key, value) => { setDraft(current => ({ ...current, [key]: value })); setConfirmed(false); };
  async function save() {
    if (busy || !confirmed || !editable) return;
    setBusy(true); setError("");
    try {
      const input = { draft, revision: workflow.revision, confirmed, remittanceConfirmed, remittanceReference, useDefaultSignature };
      let body = input;
      if (signatureFile) {
        const form = new FormData(); form.set("letterData", JSON.stringify(input)); form.set("signatureFile", signatureFile); body = form;
      }
      const result = await apiRequest(endpoint + (pending ? "/approve" : "/submit"), { method: "POST", body });
      setWorkflow(result.data); setDraft(result.data.draft); setSignatureFile(null); setConfirmed(false);
    } catch (err) { setError(err.message || "Unable to save the letter."); }
    finally { setBusy(false); }
  }
  async function outputPdf(print) {
    if (busy || !approved || !workflow.signatureImage) return;
    const popup = print ? window.open("", "_blank") : null;
    setBusy(true); setError("");
    try {
      const result = await apiRequest(endpoint);
      if (result.data.status !== "APPROVED" || result.data.revision !== workflow.revision || !result.data.signatureImage) throw new Error("The approved letter has changed. Reopen it before printing.");
      const { buildSeparationLetterPdf } = await import("../../utils/separationLetterPdf.js");
      const blob = await buildSeparationLetterPdf(paper.current, workflow.letter.heading);
      const url = URL.createObjectURL(blob);
      if (popup) popup.location.href = url;
      else {
        const anchor = document.createElement("a"); anchor.href = url;
        anchor.download = `${kind}-${record.employeeNumber}.pdf`; document.body.appendChild(anchor); anchor.click(); anchor.remove();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) { popup?.close(); setError(err.message || "Unable to prepare the approved PDF."); }
    finally { setBusy(false); }
  }
  const letter = workflow?.letter;
  function preview() {
    if (!record || !draft) return null;
    const p = record.gender === "MALE" ? "his" : record.gender === "FEMALE" ? "her" : "their";
    if (!pension) return { heading: "Acceptance of Resignation", recipient: [record.employeeName, "Employee No.: " + record.employeeNumber, "Designation: " + record.designation],
      greeting: "Dear " + record.firstName + ",", details: [], paragraphs: [
        "We acknowledge receipt of your letter of resignation dated " + (formatDate(draft.resignationDate) || "[Resignation Date]") + " and hereby formally accept your resignation from the employment of Zermatt Liquor Limited, effective " + formatDate(record.exitDate) + ".",
        draft.terms, draft.handover, draft.appreciation], closing: "", salutation: "" };
    return { heading: "Letter of Non-Indebtedness in Respect of Pension Contributions – " + record.employeeName, recipient: ["The Managing Director", record.pfa || "[PFA Name]"], greeting: "Dear Sir/Madam,",
      details: [["Employee Name",record.employeeName],["Employee Number",record.employeeNumber],["Pension Fund Administrator",record.pfa],["Retirement Savings Account PIN",record.rsaPin],["Employment Commencement Date",formatDate(record.startDate)],["Effective Exit Date",formatDate(record.exitDate)]],
      paragraphs: [
        "This is to formally confirm that " + record.employeeName + ", formerly employed by Zermatt Liquor Limited, was in the service of the Company from " + (formatDate(record.startDate) || "[Employment Date]") + " to " + formatDate(record.exitDate) + ".",
        "We hereby confirm that all applicable employee and employer pension contributions due in respect of the above-named employee during " + p + " period of employment, up to the effective date of separation, have been fully remitted to " + p + " Retirement Savings Account (RSA) through the designated Pension Fund Administrator.",
        "Accordingly, Zermatt Liquor Limited has no outstanding pension contribution liability in respect of the above-named employee for the stated period of employment.",
        "This letter is issued at the request of the former employee to facilitate the processing of " + p + " pension claims."], closing: draft.closing, salutation: "Yours faithfully," };
  }
  const displayed = approved ? letter : preview();
  return (
    <section className="summary-dismissal">
      <div className="summary-dismissal-toolbar"><h2>{titles[kind]}</h2><button type="button" onClick={onClose}>Close</button></div>
      {error && <p role="alert">{error}</p>}
      {!workflow && !error && <p role="status">Loading letter...</p>}
      {workflow && draft && <>
        <p role="status">{approved ? "Approved and signed for issuance" : pending ? "Pending Head HR approval" : workflow.status === "OUTDATED" ? "Source records changed — prepare a new revision." : "Draft — not for issuance"}</p>
        {pension && <fieldset><legend>Approved payroll contribution evidence</legend>
          <p>Approved payroll deductions and employer contributions form the authoritative record of amounts. Head HR must confirm actual remittance separately before signing.</p>
          <p>Recorded months: {payroll?.periods?.join(", ") || "None"}<br />Employee contributions: {money(payroll?.employeeTotal)}<br />Employer contributions: {money(payroll?.employerTotal)}</p>
          {missingPension && <p role="alert">Complete the statutory PFA/RSA PIN, employment episode and applicable approved pension payroll records before submitting. Duplicate approved periods require review.</p>}
        </fieldset>}
        {editable && <div className="summary-dismissal-fields">
          <label>Letter date<input type="date" value={draft.issueDate} onChange={e => update("issueDate", e.target.value)} disabled={busy} /></label>
          {!pension && <>
            <label>Resignation letter date<input type="date" value={draft.resignationDate} onChange={e => update("resignationDate", e.target.value)} disabled={busy} /></label>
            {[["terms","Final entitlements"],["handover","Handover and clearance"],["appreciation","Appreciation"]].map(([key,label]) => <label key={key} className="summary-dismissal-wide">{label}<textarea rows={3} value={draft[key]} onChange={e => update(key,e.target.value)} disabled={busy} /></label>)}
          </>}
          {pension && <label className="summary-dismissal-wide">Closing wording<textarea value={draft.closing} onChange={e => update("closing",e.target.value)} rows={2} disabled={busy} /></label>}
          {workflow.canApprove && pension && <fieldset className="summary-dismissal-wide">
            <legend>Remittance confirmation</legend>
            <label className="summary-dismissal-confirmation" style={{display:"flex",alignItems:"flex-start"}}><input style={{width:"auto"}} type="checkbox" checked={remittanceConfirmed} onChange={e => setRemittanceConfirmed(e.target.checked)} disabled={busy} /> I have confirmed that all applicable contributions, including periods outside the displayed payroll records, were fully remitted through the employee's exit date.</label>
            <label>Accounts/PFA confirmation reference<textarea rows={2} value={remittanceReference} onChange={e => setRemittanceReference(e.target.value)} disabled={busy} /></label>
          </fieldset>}
          {workflow.canApprove && <fieldset className="summary-dismissal-wide summary-dismissal-signature-upload">
            <legend>Authorized Head HR signature</legend>
            {workflow.hasDefaultSignature && <label className="summary-dismissal-confirmation" style={{display:"flex",alignItems:"flex-start"}}><input style={{width:"auto"}} type="checkbox" checked={useDefaultSignature} onChange={e => setUseDefaultSignature(e.target.checked)} disabled={busy} /> Use saved Head HR signature (default)</label>}
            <label>Upload PNG/JPEG signature (optional if saved signature is available)<input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (file && (file.size > 512*1024 || !["image/png","image/jpeg"].includes(file.type))) { setError("Upload a PNG or JPEG signature up to 512 KB."); setSignatureFile(null); e.target.value=""; } else {setSignatureFile(file || null); setError("");} }} /></label>
          </fieldset>}
          <label className="summary-dismissal-wide summary-dismissal-confirmation" style={{display:"flex",alignItems:"flex-start"}}><input style={{width:"auto"}} type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} /> I confirm the reviewed letter and employee details are correct.</label>
          <button type="button" disabled={busy || !confirmed || missingPension || (workflow.canApprove && pension && (!remittanceConfirmed || !remittanceReference.trim())) || (workflow.canApprove && !signatureFile && !(workflow.hasDefaultSignature && useDefaultSignature))} onClick={save}>
            {busy ? "Saving..." : workflow.canApprove ? "Approve and sign for issuance" : "Submit to Head HR"}
          </button>
        </div>}
        {approved && <div className="summary-dismissal-toolbar"><button type="button" disabled={busy || !workflow.signatureImage} onClick={() => outputPdf(false)}>Download PDF</button><button type="button" disabled={busy || !workflow.signatureImage} onClick={() => outputPdf(true)}>Open printable PDF</button></div>}
        {displayed && <article className="summary-dismissal-paper" ref={paper}>
          <header><img src="/zrt-logo-transparent.png" alt="Zermatt Liquor Limited" /><div>{record.branch}</div></header>
          {!approved && <p><strong>DRAFT — NOT FOR ISSUANCE</strong></p>}
          <p className="summary-dismissal-meta">{!pension && <>Private and confidential<br /></>}{formatDate(draft.issueDate)}</p>
          <p>{displayed.recipient.map((line,i) => <span key={i}>{line}{i < displayed.recipient.length-1 && <br />}</span>)}</p>
          {pension && <p>{displayed.greeting}</p>}
          <h2 className="separation-subject">Subject: {displayed.heading}</h2>
          {!pension && <p>{displayed.greeting}</p>}
          <p>{displayed.paragraphs[0]}</p>
          {displayed.details.length > 0 && <><p>The employee's pension registration details are as follows:</p><table style={{width:"100%",borderCollapse:"collapse",fontSize:"11pt"}}><thead><tr><th style={{textAlign:"left",padding:"5px",border:"1px solid #b7c6bd",color:"#181818"}}>Particulars</th><th style={{textAlign:"left",padding:"5px",border:"1px solid #b7c6bd",color:"#181818"}}>Details</th></tr></thead><tbody>{displayed.details.map(([name,value]) => <tr key={name}><td style={{padding:"5px",border:"1px solid #b7c6bd",color:"#181818"}}>{name}</td><td style={{padding:"5px",border:"1px solid #b7c6bd",color:"#181818"}}>{value || "Not recorded"}</td></tr>)}</tbody></table></>}
          {displayed.paragraphs.slice(1).map((paragraph,index) => <p key={index}>{paragraph}</p>)}
          {displayed.closing && <p>{displayed.closing}</p>}
          <div className="summary-dismissal-signature">{displayed.salutation && <>{displayed.salutation}<br /></>}For: Zermatt Liquor Limited
            {approved && workflow.signatureImage && <img className="separation-signature-image" src={workflow.signatureImage} alt="Authorized Head HR signature" />}
            <strong>{draft.signatory}</strong>{draft.title}
          </div>
          <footer>Powered by CHRiS</footer>
        </article>}
      </>}
    </section>
  );
}
