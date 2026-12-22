import { useEffect, useMemo, useState } from "react";
import { apiRequest } from "../../services/api";
import { nairaToWords } from "../../utils/nairaToWords";

const clauses = [
  ["1. Remuneration", "Your month-end gross salary shall be {{gross_monthly_salary}} ({{salary_amount_in_words}}), payable in accordance with the Company's established payroll schedule. Applicable statutory deductions, including Pay-As-You-Earn (PAYE) tax, employee pension contributions and other lawful deductions, shall be made in accordance with prevailing legislation and Company policy."],
  ["2. Hours of Work", "Your normal working hours shall commence at {{work_start_time}}, in accordance with the duty roster applicable to your position and department. You shall be entitled to at least one (1) rest day in every seven (7) consecutive days, subject to applicable labour regulations. The Company may reasonably adjust working hours, shifts and duty schedules to meet operational requirements, subject to applicable law and reasonable notice."],
  ["3. Probationary Period", "Your employment shall be subject to a probationary period of {{probation_duration}}, commencing on your official resumption date. During probation, either party may terminate employment by giving one (1) day's written notice or payment of one (1) day's gross salary in lieu of notice, subject to applicable law. Upon satisfactory completion of probation and the relevant performance evaluation, your appointment may be confirmed in writing."],
  ["4. Payment of Salary", "The Company's payroll period runs from the first to the last day of each calendar month. Your salary shall be processed and paid according to the Company's approved salary payment schedule and applicable statutory requirements. Where employment commences or terminates during a payroll period, salary shall be calculated proportionately in accordance with the applicable payroll rules."],
  ["5. Misconduct and Summary Dismissal","The Company maintains standards of integrity, discipline and professional conduct. Acts of gross misconduct may warrant summary dismissal, subject to appropriate investigation, due process and applicable law. Examples include theft, fraud, falsification of records, gross insubordination, fighting or violence on duty, corruption or bribery, intoxication or unauthorized use of prohibited substances on duty, and serious negligence or deliberate misconduct causing material loss, danger or damage. Disciplinary action shall be determined under the Company's procedures and applicable law. Where evidence establishes theft, fraud, attempted theft or fraud, misappropriation, falsification of records to conceal wrongdoing, or comparable dishonest conduct that materially harms or endangers the Company's assets, finances, operations or trust, the Company may impose summary dismissal with immediate effect, without notice or pay in lieu of notice, following investigation and an opportunity for you to respond. As a disciplinary sanction, an employee summarily dismissed for established fraud, theft or related gross misconduct that materially harms or endangers the Company’s interests is dismissed with immediate effect and without notice or pay in lieu of notice. The employee forfeits salary earned in the payroll period in which the dismissal takes effect, annual leave allowance, gratuity and all other employment or exit benefits. You may appeal the decision in writing to HR within five working days under the Company's disciplinary procedure."],
  ["6. Termination of Employment After Probation", "Following confirmation of appointment, either party may terminate employment by giving written notice or payment in lieu as follows: one (1) week for continuous service over three months but less than two years; two (2) weeks for two to less than five years; one (1) month for five years and above. The applicable notice shall not be less than the statutory minimum. Termination for other lawful reasons remains subject to applicable procedures and contractual obligations."],
  ["7. Absence from Duty","You must report for duty according to your schedule and promptly inform your Supervisor or Line Manager if unable to attend work. Unauthorized absence without lawful justification may constitute misconduct. After three (3) consecutive working days without notice or satisfactory explanation, the Company will make reasonable efforts to contact you and request an explanation. Unsatisfactory or absent explanations may lead to disciplinary proceedings, including possible termination after due process. Approved leave, certified sickness, public holidays, lawful suspension and other valid excuses are excluded."],
  ["8. Bank Details", "You must provide accurate personal bank account information within two (2) weeks of resumption to facilitate salary payment, and promptly notify HR of subsequent changes."],
  ["9. Statutory and Employment Benefits", "Subject to eligibility requirements, applicable legislation and approved Company policies, you shall receive: pension contributions in accordance with the Pension Reform Act; {{annual_leave_days}} {{annual_leave_day_unit}} of annual leave as determined by your effective CHRiS employment level, applicable leave policy and approved individual exceptions; recognized Nigerian public holidays; individual HMO coverage after satisfactory completion of probation, subject to scheme rules; and other eligible employment benefits. Year-End Bonus (if approved by management): {{year_end_bonus_clause}} Benefits shall be administered through CHRiS where applicable and remain subject to approved eligibility conditions."],
  ["10. Confidentiality and Conduct", "You shall comply with lawful Company rules, policies, procedures and professional standards. You must protect confidential information about the Company, its employees, customers, suppliers, operations and business affairs during and after employment, except where disclosure is authorized or required by law."],
  ["11. Guarantors", "You must submit two (2) duly completed and signed guarantor forms from reputable persons who can attest to your character and integrity, in accordance with the Company's onboarding requirements."],
  ["12. Entire Agreement", "This letter, together with expressly incorporated employment documents and applicable Company policies, sets out the principal employment terms. Amendments to contractual terms shall be handled through an authorized documented process. Indicate your acceptance by signing and returning a copy of this letter."],
  ["13. Place of Work", "Your initial duty station is {{work_location_address}}. You are expected to resume on {{commencement_date}} and report to {{reporting_manager_or_department}}. The Company may make reasonable assignments or transfers for operational requirements, subject to notice and applicable employment terms."],
  ["14. Job Responsibilities", "Your duties are outlined in the Job Description attached to this offer as part of your onboarding documentation. You must perform them diligently and professionally. Duties may be reasonably reviewed or amended in accordance with operational requirements and employment terms."],
];

const initial = {
  employee_title: "Mr./Ms.", employee_full_name: "", employee_salutation_name: "",
  letter_date: new Date().toISOString().slice(0, 10), offer_reference_number: "",
  job_title: "", commencement_date: "", branch_name: "", gross_monthly_salary: "",
  salary_amount_in_words: "", work_start_time: "9:00 a.m.", probation_duration: "three (3) months",
  work_location_address: "", reporting_manager_or_department: "",
  authorized_signatory_name: "ODIAMEHI, ZS.",
  authorized_signatory_position: "Head, Human Resource & Administration",
};
const fields = [
  ["employee_title", "Title"], ["employee_salutation_name", "Salutation name"],
  ["letter_date", "Letter date"], ["offer_reference_number", "Offer reference (system-generated)"],
  ["commencement_date", "Commencement date"], ["gross_monthly_salary", "Month-end gross salary"],
  ["salary_amount_in_words", "Salary in words (automatic)"], ["work_start_time", "Work start time"],
  ["probation_duration", "Probation period"], ["work_location_address", "Duty station address"],
  ["authorized_signatory_name", "Company signatory"],
  ["authorized_signatory_position", "Signatory designation"],
];
const required = ["offer_reference_number", "commencement_date", "gross_monthly_salary", "salary_amount_in_words", "work_location_address", "reporting_manager_or_department", "authorized_signatory_name"];
function fill(source, values) {
  return String(source).replace(/{{([a-z_]+)}}/g, (match, key) => String(values[key] ?? match));
}
function formatDate(value) {
  if (!value) return "";
  const d = new Date(value + "T00:00:00");
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" });
}
const emptyJobDescription = { purpose: "", responsibilities: "", requirements: "" };

function createPrintDocument({ values, sections, brandingLogo, signatureDataUrl, jobDescription, mode }) {
  const frame = document.createElement("iframe");
  frame.title = "Zermatt offer letter print";
  frame.style.cssText = "position:fixed;left:-12000px;top:0;width:794px;height:1123px;border:0;";
  document.body.append(frame);
  const doc = frame.contentDocument;
  doc.title = mode === "jd" ? "Job Description" : mode === "pack" ? "Offer of Employment and Job Description" : "Offer of Employment";
  const css = doc.createElement("style");
  css.textContent = `@page{size:A4;margin:0} html{margin:0;padding:0} body{box-sizing:border-box;width:210mm;min-height:297mm;margin:0;padding:16mm 17mm;font:11pt/1.48 Arial,sans-serif;color:#17271e;background:white} h1{text-align:center;font-size:16pt;letter-spacing:.04em;margin:8px 0 15px} h2{font-size:11pt;margin:14px 0 4px;break-after:avoid} p{margin:5px 0 9px;white-space:pre-wrap} .meta{border-top:1px solid #c3d0c7;border-bottom:1px solid #c3d0c7;padding:8px 0;margin:12px 0} .meta p{margin:2px 0} .logo{width:72px;height:55px;object-fit:contain;display:block;margin:0 auto} .section{break-inside:avoid-page}.offer-job-description-attachment{break-before:page;padding-top:16mm}.sign{margin-top:22px;white-space:pre-wrap} footer{font-size:9pt;text-align:center;border-top:1px solid #b7c3ba;margin-top:26px;padding-top:7px} `;
  doc.head.append(css);
  function el(tag, text, parent = doc.body, className = "") {
    const e = doc.createElement(tag); if (className) e.className = className; e.textContent = text; parent.append(e); return e;
  }
  const img = doc.createElement("img"); img.className = "logo"; img.src = brandingLogo; img.alt = "Zermatt Liquor Limited logo"; doc.body.append(img);
  if (mode !== "jd") {
    el("h1", "OFFER OF EMPLOYMENT");
    const meta = el("div", "", doc.body, "meta");
    el("p", `TO: ${values.employee_title} ${values.employee_full_name}`, meta);
    el("p", "FROM: Administration & Human Resources Department", meta);
    el("p", `DATE: ${formatDate(values.letter_date)}     REFERENCE: ${values.offer_reference_number}`, meta);
    el("p", `Dear ${values.employee_salutation_name},`);
    el("p", `SUBJECT: OFFER OF EMPLOYMENT\nWe are pleased to offer you employment with Zermatt Liquor Limited as ${values.job_title}, effective ${formatDate(values.commencement_date)}, at ${values.branch_name}, subject to the following terms and conditions.`);
    sections.forEach(([heading, text]) => { const div = el("section", "", doc.body, "section"); el("h2", heading, div); el("p", text, div); });
    el("p", "Congratulations on your appointment. We look forward to your contribution to the continued success of Zermatt Liquor Limited.");
    el("div", `Yours faithfully,\nFor: ZERMATT LIQUOR LIMITED\n\nAuthorized Company Representative`, doc.body, "sign");
    if (signatureDataUrl) {
      const signature = doc.createElement("img");
      signature.src = signatureDataUrl;
      signature.alt = "Authorized signatory signature";
      signature.style.cssText = "display:block;width:190px;max-height:70px;object-fit:contain;object-position:left center;margin:5px 0";
      doc.body.append(signature);
    }
    el("div", `Signature: __________________________\nName: ${values.authorized_signatory_name}\nDesignation: ${values.authorized_signatory_position}\nDate: __________________________\n\nACCEPTANCE OF EMPLOYMENT\nI, ${values.employee_full_name}, acknowledge receipt and accept the terms above.\nEmployee Signature: __________________________\nEmployee Name: ${values.employee_full_name}\nDate: __________________________`, doc.body, "sign");
    el("footer", `ZERMATT LIQUOR LIMITED · ${values.branch_name}\nConfidential Employment Document | Powered and generated by CHRiS`);
  }
  if (mode !== "offer") {
    const attachment = el("article", "", doc.body, mode === "pack" ? "offer-job-description-attachment" : "");
    if (mode === "pack") attachment.append(img.cloneNode());
    el("h1", "JOB DESCRIPTION", attachment);
    if (jobDescription.status?.startsWith("Working draft")) el("p",jobDescription.status,attachment);
    const meta = el("div", "", attachment, "meta");
    el("p", `Position: ${values.job_title}`, meta);
    el("p", `Employee: ${values.employee_full_name}`, meta);
    el("p", `Branch: ${values.branch_name}`, meta);
    el("p", `Reports to: ${values.reporting_manager_or_department}`, meta);
    el("p", `Effective date: ${formatDate(values.commencement_date)}     Offer reference: ${values.offer_reference_number}`, meta);
    for (const [label, value] of [
      ["Role purpose", jobDescription.purpose],
      ["Key responsibilities", jobDescription.responsibilities],
      ["Qualifications and requirements", jobDescription.requirements],
    ]) {
      if (!value.trim()) continue;
      el("h2", label, attachment);
      el("p", value.trim(), attachment);
    }
    el("footer", "ZERMATT LIQUOR LIMITED · Job Description | Powered by CHRiS", attachment);
  }
  return { frame, img };
}
export default function ZermattOfferLetterComposer() {
  const [employeeNameSearch, setEmployeeNameSearch] = useState("");
  const [matches, setMatches] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [selectedEmployeeNumber, setSelectedEmployeeNumber] = useState("");
  const [terms, setTerms] = useState(null);
  const [jobDescription, setJobDescription] = useState(emptyJobDescription);
  const [values, setValues] = useState(initial);
  const [overrides, setOverrides] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [editClauses, setEditClauses] = useState(false);
  const [managerSearch, setManagerSearch] = useState("");
  const [managerMatches, setManagerMatches] = useState([]);
  const [selectedManagerId, setSelectedManagerId] = useState("");
  const [managerSearching, setManagerSearching] = useState(false);
  const [referenceLoading, setReferenceLoading] = useState(false);
  const [signatureDataUrl, setSignatureDataUrl] = useState("");
  const [signatureAuthorized, setSignatureAuthorized] = useState(false);
  const resolved = useMemo(() => ({
    ...values,
    annual_leave_days: terms?.annualLeaveDays ?? "[authoritative entitlement required]",
    annual_leave_day_unit: String(terms?.annualLeaveUnit || "").replaceAll("_", " ").toLowerCase(),
    year_end_bonus_clause: terms?.yearEndBonusClause || "[CHRiS bonus eligibility required]",
  }), [values, terms]);
  const sections = useMemo(() => clauses.map(([heading, text], i) => [heading, overrides[i] ?? fill(terms?.annualLeaveSource === "OUTSIDE_POLICY" ? text.replace(/\{\{annual_leave_days\}\}[^;]+;/, "annual leave in accordance with applicable law and individual employment terms;") : text, resolved)]), [overrides, resolved, terms]);
  const missing = required.filter(key => !String(values[key] || "").trim());
  useEffect(() => {
    const name = employeeNameSearch.trim();
    if (selectedEmployeeNumber || name.length < 2) { setMatches([]); setSearchLoading(false); return; }
    let active = true;
    setSearchLoading(true);
    const timer = window.setTimeout(() => {
      apiRequest(`/api/zermatt/offer-terms/search?name=${encodeURIComponent(name)}`)
        .then(result => { if (active) setMatches(result.data || []); })
        .catch(err => { if (active) { setMatches([]); setError(err.message || "Employee name search failed."); } })
        .finally(() => { if (active) setSearchLoading(false); });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [employeeNameSearch, selectedEmployeeNumber]);
  useEffect(() => {
    const query = managerSearch.trim();
    if (selectedManagerId || !terms || !selectedEmployeeNumber) { setManagerMatches([]); setManagerSearching(false); return; }
    setManagerSearching(true);
    let active = true;
    const timer = window.setTimeout(() => {

      apiRequest(`/api/zermatt/offer-terms/managers/search?name=${encodeURIComponent(query)}&employeeNumber=${encodeURIComponent(selectedEmployeeNumber)}`)
        .then(result => { if (active) setManagerMatches((result.data || []).filter(row => row.employeeNumber !== selectedEmployeeNumber)); })
        .catch(err => { if (active) { setManagerMatches([]); setError(err.message || "Unable to search reporting managers."); } })
        .finally(() => { if (active) setManagerSearching(false); });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [managerSearch, selectedManagerId, terms, selectedEmployeeNumber]);
  useEffect(() => {
    if (!selectedEmployeeNumber || !values.letter_date) return;
    let active = true;
    setReferenceLoading(true);
    setValues(v => ({ ...v, offer_reference_number: "" }));
    apiRequest("/api/zermatt/offer-terms/reference", {
      method: "POST", body: { employeeNumber: selectedEmployeeNumber, letterDate: values.letter_date },
    }).then(result => { if (active) setValues(v => ({ ...v, offer_reference_number: result.data.reference })); })
      .catch(err => { if (active) setError(err.message || "Unable to create an offer reference."); })
      .finally(() => { if (active) setReferenceLoading(false); });
    return () => { active = false; };
  }, [selectedEmployeeNumber, values.letter_date]);

  async function load(employeeNumber) {
    try {
      setLoading(true); setError(""); setTerms(null); setOverrides({}); setJobDescription(emptyJobDescription);
      if (!employeeNumber) throw new Error("Select an employee from the matching names.");
      const result = await apiRequest(`/api/zermatt/offer-terms/${encodeURIComponent(employeeNumber)}`);
      const detail = result.data;
      setManagerSearch(""); setSelectedManagerId(""); setManagerMatches([]);
      setSignatureDataUrl(""); setSignatureAuthorized(false);
      const jd = detail.jobDescription;
      if (jd && jd.jobTitle === detail.designation) {
        const format = items => (items || []).map(item => "• " + item).join("\n");
        setJobDescription({
          purpose: jd.rolePurpose || "",
          responsibilities: format(jd.responsibilities),
          requirements: [jd.qualifications,format(jd.competencies),...(jd.compliance || [])].filter(Boolean).join("\n"),
          status: jd.documentStatus
        });
      }
      setTerms(detail);
      setSelectedEmployeeNumber(employeeNumber);
      setEmployeeNameSearch(detail.employeeName || "");
      setMatches([]);
      const firstName = String(detail.employeeName || "").split(" ")[0];
      const salary = detail.endMonthGross > 0
        ? "₦" + Number(detail.endMonthGross).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : "";
      setValues({ ...initial, gross_monthly_salary: salary, salary_amount_in_words: nairaToWords(salary),
        employee_full_name: detail.employeeName || "", employee_salutation_name: firstName,
        job_title: detail.designation || "", branch_name: detail.branch || "",
        commencement_date: detail.hireDate || "", work_location_address: detail.branch || "" });
    } catch (err) { setError(err.message || "Unable to load employee details."); }
    finally { setLoading(false); }
  }
  async function print(mode) {
    if (!terms || missing.length || referenceLoading || !selectedManagerId) { setError("Complete required fields, select a reporting manager and generate the offer reference before printing."); return; }
    if (mode !== "offer" && !jobDescription.responsibilities.trim()) {
      setError("Enter the key responsibilities before generating the Job Description.");
      return;
    }
    setError("");
    const logo = new URL("/zrt-logo.jpeg", window.location.href).href;
    const { frame, img } = createPrintDocument({ values, sections, brandingLogo: logo, signatureDataUrl: signatureAuthorized ? signatureDataUrl : "", jobDescription, mode });
    try { await Promise.race([img.decode(), new Promise(resolve => setTimeout(resolve, 1200))]); } catch { /* Leave logo image in print layout; report unavailable asset. */ }
    if (!img.complete || img.naturalWidth === 0) {
      setError("The official Zermatt logo could not be loaded. Printing was stopped to prevent an unbranded letter.");
      frame.remove();
      return;
    }
    frame.contentWindow.focus();
    frame.contentWindow.print();
    window.setTimeout(() => frame.remove(), 12000);
  }
  return <section style={{ border: "1px solid #a3b5ab", borderRadius: 10, padding: 18, marginBottom: 18 }}>
    <h2>Zermatt Offer Letter Composer · Draft v1.0</h2>
    <p>Load an employee's authoritative CHRiS terms, complete editable HR fields, review clauses, then print or save as PDF. The printed letter has no draft watermark. Printing does not approve, sign, issue or archive the letter.</p>
    <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 15 }}>
      <div style={{ minWidth: 280, flex: "1 1 360px", position: "relative" }}>
        <label htmlFor="zermatt-offer-employee-name">Search employee by name</label>
        <input id="zermatt-offer-employee-name" aria-label="Search employee by name" style={{ display: "block", width: "100%", boxSizing: "border-box" }}
          value={employeeNameSearch} autoComplete="off" onChange={e => { setEmployeeNameSearch(e.target.value); setTerms(null); setSelectedEmployeeNumber(""); setError(""); }}
          placeholder="Type first, middle or surname" />
        {searchLoading && <p role="status">Searching employees…</p>}
        {employeeNameSearch.trim().length >= 2 && !searchLoading && !matches.length && !selectedEmployeeNumber && <p>No matching employees in your authorized branch.</p>}
        {matches.length > 0 && !selectedEmployeeNumber && <div role="listbox" aria-label="Matching employees" style={{ border: "1px solid #91a99d", borderRadius: 6, maxHeight: 250, overflowY: "auto", background: "var(--chris-surface, #fff)", padding: 4 }}>
          {matches.map(person => <button key={person.employeeNumber} role="option" aria-selected="false" type="button"
            style={{ display: "block", width: "100%", padding: 10, marginBottom: 4, textAlign: "left", background: "transparent", color: "inherit", border: "1px solid #aaa", borderRadius: 4, cursor: "pointer" }}
            disabled={loading} onClick={() => load(person.employeeNumber)}>
            <strong>{person.employeeName}</strong> · {person.designation} · {person.branch}
          </button>)}
        </div>}
        {selectedEmployeeNumber && <p>Selected employee: <strong>{values.employee_full_name}</strong></p>}
      </div>
    </div>
    {error && <p role="alert" style={{ color: "#d85a44" }}>{error}</p>}
    {terms && <>
      <p><strong>{terms.employeeName}</strong> · {terms.designation} · {terms.branch} · {terms.employmentLevel} · <strong>{terms.annualLeaveSource === "OUTSIDE_POLICY" ? "Outside standard annual leave policy" : terms.annualLeaveDays + " " + terms.annualLeaveUnit.replaceAll("_", " ").toLowerCase() + " annual leave"}</strong> · {terms.yearEndBonusEligible ? "Year-End Bonus subject to management approval" : "Expatriate — bonus excluded"}</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12 }}>
        {fields.map(([key,label]) => <label key={key} style={{ display: "grid", gap: 4 }}>{label}{required.includes(key) ? " *" : ""}
          <input aria-label={label} disabled={key === "gross_monthly_salary" && Boolean(terms.endMonthGross)} readOnly={key === "offer_reference_number" || key === "salary_amount_in_words"}
            value={values[key] || ""} onChange={e => setValues(v => key === "gross_monthly_salary"
              ? { ...v, gross_monthly_salary: e.target.value, salary_amount_in_words: nairaToWords(e.target.value) }
              : { ...v, [key]: e.target.value })} />
        </label>)}
      </div>
      <div style={{ marginTop: 15, maxWidth: 560 }}>
        <label htmlFor="offer-reporting-manager">Reports to — departmental line manager *</label>
        <input id="offer-reporting-manager" aria-label="Reports to — search by name"
          placeholder="Search by name, job title or employee number"
          value={managerSearch} onChange={e => {

            setManagerSearch(e.target.value); setSelectedManagerId(""); setManagerMatches([]);
            setValues(v => ({ ...v, reporting_manager_or_department: "" }));
          }} />
        {selectedManagerId && <button type="button" onClick={() => {
          setSelectedManagerId(""); setManagerSearch("");
          setValues(v => ({...v, reporting_manager_or_department:""}));

        }}>Change manager</button>}
        {!managerSearching && !selectedManagerId && !managerMatches.length && !error && <p role="status">{managerSearch.trim() ? "No match. Clear the search to view the departmental list." : "No eligible manager found. Check departmental reporting assignments in Line Managers."}</p>}
        {managerSearching && <p role="status">Searching reporting managers…</p>}
        {!!managerMatches.length && !selectedManagerId && <div role="listbox" aria-label="Matching reporting managers" style={{ border: "1px solid #91a99d", borderRadius: 6, padding: 4, maxHeight: 230, overflowY: "auto" }}>
          {managerMatches.map(person => <button key={person.employeeNumber} type="button"
            style={{ display:"block", width:"100%", padding:8, textAlign:"left", marginBottom:4 }}
            onClick={() => { setSelectedManagerId(person.id); setManagerSearch(person.name);
              setManagerMatches([]); setValues(v => ({ ...v, reporting_manager_or_department: [person.name, person.designation].filter(Boolean).join(" — ") })); }}>
            {person.assigned ? "Current manager · " : ""}{person.name} · {person.employeeNumber} · {person.designation} · {person.department} · {person.branch}
          </button>)}
        </div>}
        {selectedManagerId && <p>Selected: <strong>{values.reporting_manager_or_department}</strong></p>}
      </div>
      {referenceLoading && <p role="status">Generating unique offer reference…</p>}
      <div style={{ border: "1px solid #9db2a5", padding: 12, borderRadius: 6, marginTop: 14 }}>
        <strong>Authorized signatory signature — optional, per offer letter</strong>
        <p>The signature is loaded only in this browser for the current draft. It is not published, automatically saved or attached to other employees' letters.</p>
        <label>Attach signature image (PNG or JPEG, maximum 1 MB)
          <input type="file" accept="image/png,image/jpeg" onChange={event => {
            const file = event.target.files?.[0];
            setSignatureAuthorized(false); setSignatureDataUrl("");
            if (!file) return;
            if (!["image/png","image/jpeg"].includes(file.type) || file.size > 1024 * 1024) {
              setError("Signature must be a PNG or JPEG image no larger than 1 MB."); return;
            }
            const reader = new FileReader();
            reader.onload = () => { setSignatureDataUrl(String(reader.result || "")); setError(""); };
            reader.onerror = () => setError("Unable to load signature image.");
            reader.readAsDataURL(file);
          }} />
        </label>
        {signatureDataUrl && <>
          <img src={signatureDataUrl} alt="Signature attachment preview" style={{ maxWidth: 240, maxHeight: 80, display: "block", margin: "10px 0", background: "white" }} />
          <label><input type="checkbox" checked={signatureAuthorized} onChange={e => setSignatureAuthorized(e.target.checked)} />
            I confirm that the designated signatory authorized attaching this signature to this specific draft.
          </label>
        </>}
        <p>Draft PDFs remain watermarked and require the established approval/issuance process.</p>
      </div>
      <p style={{ marginTop: 10 }}>{terms.endMonthGross ? "Month-end gross salary comes from the recorded salary split and excludes TSP. Correct the salary rate and reload the employee if needed." : "No split amount is available to this account. Verify the approved month-end salary with Payroll before manual entry."}</p>
      <button type="button" onClick={() => setEditClauses(v => !v)}>{editClauses ? "Close clause editor" : "Customize clauses"}</button>
      {editClauses && <div style={{ display: "grid", gap: 12, marginTop: 12 }}>
        {sections.map(([heading, text], i) => <label key={heading} style={{ display: "grid", gap: 4 }}>{heading}
          <textarea rows={5} readOnly={i === 12 || (i === 0 && Boolean(terms.endMonthGross))} value={text} onChange={e => setOverrides(v => ({ ...v, [i]: e.target.value }))} />
        </label>)}
        <button type="button" onClick={() => setOverrides({})}>Restore standard clauses</button>
      </div>}
      <fieldset style={{ display: "grid", gap: 12, marginTop: 18 }}>
        <legend>Job Description attachment</legend>
        <p role="status">{jobDescription.status || "No matching saved JD. Complete the fields for HR review."} Edits apply to this letter only.</p>
        {[
          ["purpose", "Role purpose"],
          ["responsibilities", "Key responsibilities"],
          ["requirements", "Qualifications and requirements"],
        ].map(([key, label]) => (
          <label key={key} style={{ display: "grid", gap: 4 }}>
            {label}
            <textarea
              rows={key === "responsibilities" ? 6 : 3}
              maxLength={6000}
              value={jobDescription[key]}
              onChange={event => setJobDescription(current => ({ ...current, [key]: event.target.value }))}
            />
          </label>
        ))}
      </fieldset>
      <p style={{ marginTop: 12 }}>For PDF output, select <strong>Save as PDF</strong> and turn off <strong>Headers and footers</strong> in the browser print dialog if the option appears. This removes browser-generated date/time, page title and URL.</p>
      <p style={{ marginTop: 12 }}><strong>Review:</strong> {missing.length ? `Complete ${missing.length} required field(s): ${missing.join(", ")}` : "All required fields entered. Final HR/legal review and signatory approval still required."}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" disabled={Boolean(missing.length)} onClick={() => print("offer")}>Print / Save Draft PDF</button>
        <button type="button" disabled={Boolean(missing.length) || !jobDescription.responsibilities.trim()} onClick={() => print("jd")}>Print Job Description</button>
        <button type="button" disabled={Boolean(missing.length) || !jobDescription.responsibilities.trim()} onClick={() => print("pack")}>Print Offer with Job Description</button>
      </div>
    </>}
  </section>;
}
