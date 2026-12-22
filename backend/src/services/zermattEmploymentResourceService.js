const { ZERMATT_DESIGNATION_LEVELS, ZERMATT_EMPLOYMENT_LEVELS } = require("../config/zermattEmploymentLevels");
const { getZermattSopLibrary } = require("./zermattSopResourceService");

const LEGAL_RESOURCES = [
  {
    id: "labour-act",
    title: "Nigerian Labour Act — HR Operational Guide",
    category: "LAW",
    authority: "Federal Ministry of Labour and Employment",
    sourceUrl: "https://www.labour.gov.ng/resources/",
    reviewNote: "Operational summary only. Check the current official text and legal advice before relying on a statutory interpretation.",
    sections: [
      ["Purpose", "Core reference for contracts of employment, wages, worker protections and labour administration in Nigeria."],
      ["HR controls", "Issue written employment terms; keep accurate employee and wage records; document lawful deductions; maintain fair disciplinary, grievance and exit processes; escalate statutory interpretation to qualified counsel."],
      ["CHRiS evidence", "Employment offer/contract, employee profile, compensation authority, attendance, leave, disciplinary records, notices, acknowledgements and exit documentation should remain date-stamped and auditable."],
    ],
  },
  {
    id: "tax-laws",
    title: "Nigeria Personal Income Tax / PAYE — Employer Guide",
    category: "TAX",
    authority: "Joint Revenue Board / Nigeria Revenue Service / relevant State Internal Revenue Service",
    sourceUrl: "https://www.jtb.gov.ng/media-center/jrb-releases-pit-guidelines-2026",
    reviewNote: "Use the current tax-year rules configured in CHRiS. Tax law and rates are effective-dated and must not be hard-coded from an obsolete year.",
    sections: [
      ["2026 framework", "Personal income tax administration changed under Nigeria's 2025 tax reform laws; employers should use the current JRB Personal Income Tax Guidelines and the applicable State tax authority requirements."],
      ["Payroll control", "Calculate PAYE from the active effective-dated payroll policy, preserve employee tax identifiers and relief evidence, reconcile deductions to approved payroll, and retain remittance evidence."],
      ["Zermatt rule", "Zermatt Leave Allowance is configured as an after-tax, non-taxable company benefit in CHRiS and must not increase PAYE chargeable income."],
    ],
  },
  {
    id: "pension-reform-act",
    title: "Pension Reform Act 2014 — Employer Guide",
    category: "PENSION",
    authority: "National Pension Commission (PenCom)",
    sourceUrl: "https://www.pencom.gov.ng/pra2014/",
    reviewNote: "Apply current PenCom rules, exemptions and guidance. Confirm contribution basis and employee applicability before payroll activation.",
    sections: [
      ["Core rule", "The Contributory Pension Scheme applies to covered private-sector employment. Under PRA 2014, the statutory minimum contribution rates are 10% employer and 8% employee of the applicable monthly emoluments, subject to the Act and current PenCom guidance."],
      ["Employer controls", "Collect and validate RSA/PFA information, calculate the correct contribution basis, reconcile payroll deductions and employer contributions, remit through the prescribed pension process, and retain schedules/evidence."],
      ["Insurance", "Maintain the required Group Life Insurance control for covered employees and retain policy/coverage evidence."],
    ],
  },
  {
    id: "minimum-wage",
    title: "National Minimum Wage — Compliance Note",
    category: "LAW",
    authority: "Federal Government / Federal Ministry of Labour and Employment",
    sourceUrl: "https://www.labour.gov.ng/resources/",
    reviewNote: "Confirm current statutory amount, coverage and exemptions for each worker category before relying on this summary.",
    sections: [["Control", "Salary-rate approvals and payroll readiness should flag any covered employee whose authorized pay falls below the current applicable national minimum wage."]],
  },
  {
    id: "employees-compensation",
    title: "Employees’ Compensation Act 2010 / NSITF — Employer Guide",
    category: "SOCIAL_INSURANCE",
    authority: "Nigeria Social Insurance Trust Fund (NSITF)",
    sourceUrl: "https://nsitf.gov.ng/compensation/",
    reviewNote: "Report and manage workplace injury, occupational disease and compensation cases under the current NSITF process.",
    sections: [["HR controls", "Maintain employee coverage records, workplace incident reports, medical/evidence files, statutory notifications, return-to-work records and compensation case tracking."]],
  },
  {
    id: "data-protection",
    title: "Nigeria Data Protection Act 2023 — Employee Data Guide",
    category: "PRIVACY",
    authority: "Nigeria Data Protection Commission (NDPC)",
    sourceUrl: "https://www.ndpc.gov.ng/ndp-act-2023/",
    reviewNote: "Employee information must be processed under a valid lawful basis with proportionate access, retention and security controls.",
    sections: [["CHRiS controls", "Use tenant isolation, role-based access, audit trails, minimum-necessary access, secure attachments, controlled exports, documented retention and incident escalation for employee personal data."]],
  },
  {
    id: "osh",
    title: "Occupational Safety & Health — Workplace Guide",
    category: "SAFETY",
    authority: "Federal Ministry of Labour and Employment",
    sourceUrl: "https://www.labour.gov.ng/policies-and-regulations/",
    reviewNote: "Apply the current National Policy on Occupational Safety and Health and any industry/site-specific requirements.",
    sections: [["Zermatt controls", "Induct employees on hazards, emergency response, fire safety, manual handling, security, incident reporting, alcohol-service/stock-area risks, PPE where required, and safe equipment use."]],
  },
];

const EMPLOYMENT_POLICY = {
  id: "zermatt-employment-policy",
  title: "Zermatt Liquor Limited Employment Policy & Employee Handbook",
  category: "POLICY",
  version: "1.3-draft-for-management-approval",
  sections: [
    ["1. Purpose & scope", "Sets minimum employment standards for Zermatt employees across Head Office, branches, Beer Barn, retail, warehouse, logistics and support functions. Statutory law prevails where it grants a mandatory right or obligation."],
    ["2. Employment categories", "Employment status, type, designation, employment level, location, manager and cost centre are authoritative CHRiS records. Changes require approved, effective-dated HR action."],
    ["3. Recruitment & appointment", "Selection should be merit-based and documented. Every employee receives an approved offer/appointment record, role description and onboarding requirements before or at commencement."],
    ["4. Probation & confirmation", "Probation expectations, reviews and confirmation decisions must be documented. Extensions require written reasons and a revised review date."],
    ["5. Attendance & working time", "Employees must comply with assigned schedules, clocking/manual attendance controls, punctuality and absence-notification rules. Payroll inputs must remain auditable."],
    ["6. Compensation & payroll", "Pay is based on authorized salary rates and approved payroll. Unauthorized deductions or off-system pay changes are prohibited. Payroll corrections follow the controlled reopen/recalculate/approve workflow."],
    ["6.0. Deactivated employee payroll exclusion", "An employee deactivated in a calendar month is excluded from that entire month’s payroll, without proration, and remains excluded while inactive. Deactivation automatically removes unpaid draft payroll lines and refreshes totals. Mid-month drafts follow the same eligibility rule; outstanding carry-forward balances remain in their ledger. Submitted payroll must return for correction before approval. Actual paid and approved history remains auditable and is not erased."],
    ["6.1. Mid-month Transport Support Pay", "This arrangement applies only to full-time employees. Payment is due on the 15th of each month. For a full agreed monthly gross salary of NGN 100,000 or above, 25% is allocated to Mid-month Transport Support Pay and 75% to end-of-month gross. Below NGN 100,000, the allocation is 16% and 84%. The threshold is assessed against the full agreed monthly gross before any new-hire proration. Other employment types receive 100% as end-of-month gross, with no mid-month allocation and no employee statutory deductions under this Zermatt payroll rule. Full-time employee statutory deductions are applied to end-of-month gross."],
    ["6.2. Salary components and payroll cycle", "Basic (57%), housing (11%), transport (10%), meal (9%), medical (8%) and utility (5%) are all derived from end-of-month gross. End-of-month gross uses a 26-day cycle for full-time employees, reflecting one weekly off day. For full-time hires after the first day, CHRiS counts calendar days from the employment effective date through month-end inclusively, deducts one off day for every complete seven eligible calendar days, and caps automatic normal payable days at 26. Gross is prorated as the end-month gross basis divided by 26 multiplied by payable days. The off day is not tied to a particular weekday. Authorized HR-entered days override this automatic calculation for verified exceptions. Non-full-time employees retain their configured payroll basis. Overtime and public-holiday rates use end-of-month gross rather than the full monthly salary. The existing annual-leave calculation remains unchanged."],
    ["6.3. New hires and salary authority", "For full-time employees resuming after the 1st, the mid-month element is prorated over the inclusive 1st–15th period: normal mid-month allocation multiplied by eligible days divided by 15. A resumption after the 15th gives no current mid-month entitlement. Unworked days before resumption are not unpaid arrears. CHRiS derives both salary elements from the full salary recorded through the regular Zermatt salary authority; new hires follow the same allocation rules."],
    ["6.4. Reconciliation, loans and approvals", "Missed mid-month entitlement is carried to the following month’s 15th under Previous Unpaid. Previous overpayments are recovered on the following month’s 15th under Previous Overpaid, with any unrecovered balance retained in the reconciliation ledger. Loan recovery must never be executed in mid-month payroll; loans remain in the regular end-of-month recovery process. The separate Transport Support Pay portal uses the regular approval sequence: Head HR, Payroll Auditor, General Manager, then Chief Accountant for payment confirmation. Full-salary imports and corrections require review; approved payroll history remains preserved."],
    ["6.5. Employee loans and surety", 'Loan Surety: Branch HR and Head HR select another employee through the searchable Loan Surety field. The surety covers only the shortfall after the applicant’s available EoSB; applicants without eligible EoSB require full loan cover. Only full-time employees with eligible and sufficient available EoSB, or expatriate employees without any EoSB requirement, may act as sureties. A full-time surety may guarantee one outstanding loan. An expatriate surety may guarantee up to three employees with outstanding loans. Self-guarantees and reuse of committed collateral are prohibited. CHRiS must validate these rules before recording the approved loan or top-up. GM approval and Accounts payment remain outside CHRiS; system clearance does not replace them.'],
    ["7. Leave", "Leave is administered through approved policy, entitlement, request, approval, commencement and return-to-work records. Employees must complete required handover/replacement arrangements before proceeding on leave where applicable."],
    ["8. Leave Allowance", "Eligible Zermatt employees receive Leave Allowance under the approved company formula and eligibility rule configured in CHRiS. It is treated by Zermatt as an after-tax, non-taxable benefit and shown separately from taxable salary."],
    ["9. Pension & statutory obligations", "Applicable deductions and employer obligations are processed using current effective-dated statutory rules. HR/Payroll must retain reconciliation and remittance evidence."],
    ["Quarterly Performance Evaluation", require("./performanceEvaluationRules").POLICY.rules.join(" ")],
    ["10. Conduct & ethics", "Employees must act honestly, protect company assets/stock/cash, avoid conflicts of interest, comply with lawful instructions, prevent theft/fraud and follow branch operating controls."],
    ["11. Respectful workplace", "Harassment, bullying, discrimination, retaliation and violence are prohibited. Complaints should be reported promptly and handled confidentially, fairly and without retaliation."],
    ["12. Alcohol, stock & cash controls", "Employees must follow authorization, stock movement, cash handling, sale, consumption, wastage, variance and security controls. Company products/assets may not be removed or consumed without authorization."],
    ["13. Health, safety & security", "Employees must follow safety procedures, report hazards/incidents, cooperate with investigations, use required protective equipment and comply with emergency/security instructions."],
    ["14. Confidentiality, privacy & systems", "Business, customer, employee and commercial information must be protected. Access to CHRiS and other systems is personal, role-based and auditable; credentials must not be shared."],
    ["15. Performance management", "Performance concerns should ordinarily progress through documented coaching, expectations, review, warning/PIP where appropriate, employee response and a reasoned decision consistent with policy and law."],
    ["16. Discipline & grievance", "Allegations must be documented, investigated fairly, communicated to the employee, and the employee must have a reasonable opportunity to respond before a disciplinary decision is made."],
    ["17. Training & development", "Mandatory and role-specific training, succession actions and development interventions should be recorded in CHRiS with attendance and evaluation evidence."],
    ["18. Transfers & promotions", "Transfers, promotions and reporting-line changes require approved effective dates and must update the employee's authoritative organizational records without rewriting history."],
    ["19. Separation & clearance", "Resignation, termination, retirement, redundancy and other exits require documented authority, final-pay review, asset/stock/cash clearance, access revocation, handover and retention of the exit record."],
    ["20. Policy governance", "HR owns this policy; management approval is required before issue. Legal/statutory sections must be reviewed when Nigerian employment, tax, pension, privacy or safety requirements change."],
  ],
};

const ONBOARDING_MATERIALS = [
  ["Welcome Pack", `Welcome to Zermatt Liquor Limited. Use this pack to find your team, prepare for your first shift and know where to take a question.

1. Our business and culture
Zermatt operates sports bar, restaurant, nightclub, wine retail and wholesale businesses. Our work brings together guest service, kitchen and bar operations, sales, stores, finance, security and support teams.
Professionalism means being ready for your shift and following through on commitments. Teamwork includes giving the next shift a clear handover. Show respect by listening to colleagues and guests. If you see a better way to work, discuss it with your supervisor before changing an established procedure.

2. Your team and contacts
Ask Branch HR to complete these details before your first shift. Use approved business contact channels.
Branch and reporting point __________________________
Department and role ________________________________
First shift date and time ____________________________
Line Manager and contact ___________________________
Supervisor or mentor _______________________________
Branch HR and contact ______________________________
Duty manager and security contact ____________________
Head Office HR escalation channel ____________________

3. Finding help
Take duty assignments, service questions and shift handovers to your supervisor. Contact HR about your offer, attendance corrections, leave, benefits or a workplace concern. If the concern involves your supervisor, speak directly with HR. Ask the duty manager who is responsible for emergencies on your shift.

4. Your first week
☐ Check your role, branch, reporting line and start date against your appointment letter.
☐ Attend induction, meet your mentor and walk through your work area.
☐ Learn the attendance procedure and how to report a missed entry.
☐ Review the procedures for your role and agree on your first supervised task.
☐ Arrange a first-week check-in and note any missing tools or access.

5. Policies, pay and benefits
Ask HR for the current Employee Handbook and the procedures for your role. HR can find the handbook under Documents → Company Policies in CHRiS. Ask about your pay cycle, payslips, applicable leave, transport support, pension and other benefits. Your appointment terms and approved policies determine eligibility.
Questions for the first check-in ______________________
Employee and date _________________________________
HR representative and date __________________________`],
  ["Pre-boarding Checklist", `Complete before the employee reports for duty. Branch HR coordinates the checks with the hiring manager. Record outstanding work and its owner. Keep confidential documents in the authorised employee record.

1. Appointment and identity
☐ Match the approved offer to the employee’s name, role, employment type, location, start date and reporting line.
☐ Check whether the employee already has a CHRiS record or an earlier employment episode before creating a new record.
☐ Verify identity and contact information through the approved process. Confirm emergency contact details privately.
☐ Identify any role-specific qualifications or documents still outstanding. Record the expected submission date.

2. Position and salary setup
☐ Check the department, designation, employment level, cost centre and effective date against the approved requisition.
☐ Confirm the assigned Line Manager and that the manager can access the assessment workflow.
☐ Enter the approved full monthly gross once. Verify the month-end amount and standard TSP together equal the approved gross before proration.
☐ Flag a late start entry to Head HR if the employee joined during an already approved TSP period.
☐ Verify bank details, applicable statutory identifiers and pension information through the secure HR channel. Do not copy account numbers onto this checklist.

3. Workspace and induction
☐ Confirm the first shift, reporting point, uniform, tools and any required protective equipment.
☐ Arrange the minimum systems and premises access needed for the role. Record who will activate each item.
☐ Confirm the mentor, induction host and first-week training timetable.
☐ Send reporting instructions through an approved channel and confirm receipt.

4. Readiness review
Employee number and branch _________________________
Open item / owner / due date _________________________
Decision   ☐ Ready   ☐ Pending HR review
Prepared by / date __________________________________
Reviewed by / date __________________________________`],
  ["Day 1 Induction Agenda", `Use this agenda for the first working day. HR and the duty manager may adapt the suggested timings to the shift. Complete any required safety briefing before the employee begins the relevant task.

1. Welcome and introductions · 15 minutes
HR introduces the employee to the branch, explains the business and confirms the reporting line. Show the employee where to keep personal belongings and where to ask for help.
☐ Confirm preferred name, employee number, duty station and mentor.

2. Appointment and working arrangements · 25 minutes
Review the offer, job description, shift roster, breaks, attendance recording and notice of absence. Explain who approves schedule changes and how to raise a question about employment terms.
☐ Give the employee access to the current handbook and record questions.

3. Pay, leave and conduct · 25 minutes
Demonstrate where to find payslips and request leave. Explain the difference between regular salary and any applicable transport support. Discuss customer service, respectful conduct, confidentiality and how to raise a concern.
☐ Ask the employee to identify the right contact for payroll and attendance corrections.

4. Site walk and security · 30 minutes
The duty manager leads a walk through the actual work area. Point out emergency routes, the assembly point, first-aid contacts, restricted areas and how to report a hazard. Explain local controls for cash, stock, keys and devices.
☐ Record any site briefing that needs a follow-up demonstration.

5. Role introduction and handover · 30 minutes
The manager demonstrates a routine task and the expected standard. Let the employee describe the steps and practise under supervision. Agree on the next shift and first check-in.
Employee / induction date ____________________________
Facilitators / topics outstanding _______________________
Employee acknowledgement __________________________
Supervisor accepting handover ________________________`],
  ["First Week Checklist", `The employee and supervisor should review this checklist together by the end of the first working week. Tick only activities completed or demonstrated. Mark irrelevant items N/A.

1. Role and relationships
☐ Explain the purpose of the role and identify three responsibilities from the job description.
☐ Meet the team members who supply information, approve work or receive the shift handover.
☐ Identify the supervisor, mentor and HR contact for this branch.
☐ Agree on the first three objectives, the evidence to keep and the review dates.

2. Procedures and systems
☐ Locate the current SOPs for the role. Review one routine procedure and one exception with the supervisor.
☐ Demonstrate attendance recording and report a sample missed entry through the correct channel.
☐ Verify that the employee can access required systems using an individual account.
☐ Explain how to report equipment faults, missing access or a request outside the employee’s authority.

3. Supervised practice
☐ Complete a routine task while the supervisor observes accuracy, service and safe working.
☐ Where relevant, demonstrate stock counts, cash reconciliation, issue of keys or handover of equipment.
☐ Explain what to do when a guest complains, a count differs or an item is damaged.
☐ Practise a shift handover, including unresolved work and the person taking responsibility.

4. First check-in
Employee / department / dates ________________________
What went well _____________________________________
Task requiring more practice __________________________
Support agreed / owner / due date _____________________
Next check-in ______________________________________
Employee / supervisor _______________________________`],
  ["30/60/90 Day Plan", `Use this plan to agree on outcomes with the Line Manager. The checkpoints guide development. HR must confirm the actual probation dates from the appointment and CHRiS record.

1. Agree on measures before starting
Select three role-specific outcomes. For each, record the expected result, how it will be measured, the source of evidence and a review date. For example, an Accounts Assistant could reconcile an assigned batch, flag unmatched entries and submit the exception list by the agreed deadline.
Outcome 1 / measure / evidence _______________________
Outcome 2 / measure / evidence _______________________
Outcome 3 / measure / evidence _______________________

2. Days 1–30 · Learn and practise
Review the job description, service standards and key controls. Shadow a colleague, practise core tasks with supervision and explain when to escalate. Keep a short record of training and feedback.
Manager check: Observe a complete task, compare it with the agreed standard and demonstrate any missed step.
Evidence / gap / support agreed _______________________

3. Days 31–60 · Deliver with increasing independence
Take responsibility for agreed work within assigned authority. Track deadlines, accuracy and handovers. Bring one example of an exception and explain how it was resolved.
Manager check: Sample completed work, review any recurring errors and agree on one improvement with a due date.
Progress against each measure ________________________

4. Days 61–90 · Demonstrate consistency
Review results across several shifts or reporting periods. Discuss conduct, attendance, feedback and unresolved training needs. Separate verified performance gaps from delays caused by missing access or equipment.
Manager check: Review the evidence with the employee and prepare the formal probation assessment when due.
Final evidence / next milestone ________________________
Employee / Line Manager / review date _________________`],
  ["Manager Onboarding Checklist", `The Line Manager owns the role-specific introduction and follow-up. Coordinate with Branch HR and identify a supervisor or mentor for the probation period.

1. Before resumption
☐ Read the approved job description. List the tasks the employee can perform independently and those requiring sign-off.
☐ Confirm the workstation, equipment, roster, access requests and training arrangements.
☐ Select a mentor who is available on the employee’s shift. Agree on when the mentor will report progress.
☐ Prepare examples of good work and common errors using anonymised material.

2. First shift
☐ Introduce the team, reporting line and escalation contacts. Explain how the role affects the next team or shift.
☐ Walk through the work area and confirm completion of required safety instruction.
☐ Demonstrate a key task and observe the employee repeating it. Record any follow-up training.
☐ Explain how to raise concerns privately and where to obtain HR support.

3. Objectives and follow-up
☐ Agree on measurable probation objectives and explain the evidence expected for each.
☐ Schedule first-week and periodic check-ins. Confirm the formal review date with HR.
☐ Record feedback with dates, observable examples, employee comments and support offered.
☐ Follow up on gaps in access, equipment or training before assessing performance.
☐ Review progress with the employee and submit the assessment through ESS when due.

4. Handover to HR
Employee / role / location ____________________________
Mentor / manager ___________________________________
Outstanding action / owner / date _____________________
Training record reference ____________________________
Next review and manager signature ____________________`],
  ["Payroll & Benefits Orientation", `Use this guide during a private payroll briefing. Have the employee’s approved appointment or salary revision available. Discuss personal figures only with the employee and authorised HR staff.

1. Understanding the pay cycle
The approved full monthly gross is the starting salary before deductions. For eligible full-time employees, CHRiS divides this amount between mid-month Transport Support Pay (TSP) and month-end salary. TSP forms part of the gross salary.
• Below ₦100,000, the standard split is 16% TSP and 84% month-end.
• At ₦100,000 or more, the standard split is 25% TSP and 75% month-end.
• For an ineligible employment type, the standard TSP allocation is zero. Ask HR to confirm the employment type on record.

2. Worked example
On ₦200,000 full monthly gross, the standard TSP is ₦50,000 and the month-end allocation is ₦150,000. For a start on the 15th, one eligible TSP day gives ₦50,000 ÷ 15 = ₦3,333.33. Month-end proration is calculated separately.
If the employee joined after the TSP register was approved, ask HR to check the approved period and any separate payment with Accounts before carrying a shortfall forward.

3. Reading the payslip
☐ Check the pay period, employee number, salary basis and payable days.
☐ Compare allowances, overtime and adjustments with approved records.
☐ Ask HR to explain applicable PAYE, pension and other deductions. Check any approved loan or salary advance recovery against its schedule.
☐ Confirm eligibility for leave allowance and other benefits using the appointment terms and handbook.

4. Reporting a discrepancy
Open ESS → Payslips. Give HR the period, disputed line, expected amount and the supporting reference through a private channel. Ask for the correction reference and follow-up date. Report changed bank or pension details through the approved verification process.
Briefing date / HR representative ______________________
Question / follow-up date _____________________________`],
  ["Leave & Attendance Orientation", `Use your assigned roster and the current handbook to plan attendance and leave. Ask your supervisor to demonstrate the local attendance method before the first shift.

1. Recording attendance
Confirm the shift date, reporting time and location. Record attendance using your own authorised method. Where the branch uses a manual register, follow the supervisor’s instructions for recording arrival and departure.
For a missed clocking, give your supervisor the date, actual time and supporting evidence. Ask for the correction to be checked before payroll closes.

2. Delay or unexpected absence
Contact your supervisor as soon as you know you may be late or absent. Explain the affected shift, likely return and any urgent duties that need cover. Follow HR instructions for supporting documents and keep private medical information in the designated HR channel.

3. Planning a leave request
☐ Check your eligibility, leave type and available balance in ESS → Leave & Attendance.
☐ Confirm the start date, return date and applicable public holidays with HR.
☐ Agree on a handover or replacement with the manager and record the covering colleague.
☐ Submit the request and any required evidence. Check its approval status before relying on planned leave.
☐ Hand over pending matters, deadlines, keys or equipment through the approved process. Never hand over account passwords.

4. Returning to work
Report to the supervisor and complete the branch return process. If a change to the return date is needed, notify HR promptly. If approved leave appears as absence, provide the approval reference and dates for correction. HR should check the approval before processing any absence deduction.
Roster contact / reporting channel _____________________
Handover recipient / open duties ______________________
Leave reference / expected return _____________________`],
  ["Health, Safety & Security Induction", `The duty manager or designated safety lead should deliver this briefing at the actual worksite. Follow the site emergency plan and instructions from trained responders. Complete the walk-through before signing.

1. Walk the emergency route
☐ Point out the alarm, primary exit, alternative exit and assembly point. Walk the routes with the employee.
☐ Identify the person who coordinates evacuation, the first-aid contact and the security post.
☐ Explain how to raise an alarm, request help, account for staff and report a missing person. Follow evacuation instructions and wait for authorised clearance before re-entry.

2. Recognise hazards in the work area
☐ Kitchen and bar teams should identify hot surfaces, wet floors, broken glass, sharp tools and equipment that requires training.
☐ Stores and receiving teams should review lifting aids, clear routes, stacking rules and when to request assistance with a load.
☐ Floor and security teams should review crowd movement, restricted areas, guest incidents and escalation to the duty manager.
☐ Office and retail teams should identify trip hazards, safe equipment use and controls for visitors, cash and keys.

3. Report and escalate
Stop the affected task if it is unsafe. Alert the supervisor or designated responder. Keep others away from danger where safe to do so. Report injuries, near misses, damaged equipment and threats through the site reporting channel. Record the time, location, facts and people notified.
Do not obstruct escape routes, bypass equipment safeguards, enter restricted areas without authority or attempt an intervention beyond your training.

4. Site-specific record
Branch / work area __________________________________
Assembly point / alternative route _____________________
Emergency contact / first aider ________________________
Security escalation contact ___________________________
Employee demonstration / remaining training ___________
Facilitator / employee / date __________________________`],
  ["Data Privacy & IT Security Induction", `This induction covers employee records, customer information, internal reports and work devices. Ask the team lead to demonstrate the approved tools and reporting channels for this role.

1. Access and account use
☐ Sign in with your own account. Request only the access your duties require.
☐ Use a unique password and enable multi-factor authentication where available. Keep passwords, verification codes and reset links private.
☐ Lock the screen when leaving a workstation and sign out of shared devices. Report unexpected access to another employee’s information.

2. Handling information
Check the recipient, purpose and attachment before sharing a record. Use approved business channels. Share only what the recipient needs. Keep payslips, identity documents, bank details, disciplinary records and customer information away from public screens and group chats.
Collect printed records promptly. Store paper files in the assigned location and follow HR instructions for returning or disposing of them.

3. Spotting suspicious requests
A message may appear to come from a manager and ask for an urgent change to payment details. Pause and verify the instruction through a known contact or the established approval workflow. Avoid opening unexpected links or attachments. Report suspicious messages to the designated support contact.

4. Responding to an incident
Report a lost device, misplaced file, unexpected login or message sent to the wrong person promptly. Give the time, system, type of information involved and action already taken. Preserve relevant evidence through the approved channel. Follow IT and HR instructions for containment and follow-up.
Approved storage and sharing channel __________________
IT support / HR contact ______________________________
Employee explains how to report a suspected incident ☐
Employee / facilitator / date __________________________`],
  ["Probation Review Form", `Use this worksheet to prepare a probation assessment. Complete the formal submission in CHRiS. The worksheet does not change employment status.

1. Employee and review details
Employee name / number _____________________________
Branch / department / role ____________________________
Line Manager / HR coordinator _________________________
Employment start / probation end ______________________
Review period / cycle / meeting date ___________________

2. Objectives and results
For each objective, compare the expected standard with actual delivery. Cite dated examples or records and explain any changes to the duties or working conditions.
Objective 1 / expected result __________________________
Actual result / evidence ______________________________
Objective 2 / expected result __________________________
Actual result / evidence ______________________________
Objective 3 / expected result __________________________
Actual result / evidence ______________________________

3. Conduct, attendance and capability
Describe observed teamwork, customer service, reliability and compliance with role procedures. Verify attendance against the roster and approved leave before recording an exception.
Achievements and strengths __________________________
Conduct examples / dates _____________________________
Attendance and verified exceptions ____________________
Capability gaps / impact ______________________________
Training or coaching provided / outcome ________________
Further support / responsible person / review date _______

4. Employee comments
Invite the employee to describe achievements, obstacles, disagreements and support required. Record the response accurately. Acknowledgement records participation in the discussion.
Comments __________________________________________
Employee acknowledgement / date _____________________

5. Line Manager recommendation
☐ Confirm employment   ☐ Extend probation   ☐ Terminate employment
Reason and supporting evidence _______________________
If extended, proposed end date and improvement goals ____
Manager signature / date _____________________________
Submit through ESS → Probation Assessments → Open review → Submit to Head HR.

6. HR review and decision
Branch HR verification / outstanding evidence ____________
Head HR review   ☐ Return for clarification   ☐ Record decision
Final outcome / reason / effective date _________________
Extension end date / support / follow-up ________________
Head HR signature / date / CHRiS reference _____________
Record the authorised outcome in CHRiS. Where separation applies, follow the controlled clearance and settlement process.`],
];

const HR_TEMPLATES = [
  ["Employment Offer Letter", "Candidate name; role; location; reporting line; start date; employment type; probation; compensation; benefits; conditions precedent; acceptance/signatures."],
  ["Appointment / Employment Contract", "Parties; role; commencement; place of work; hours; remuneration; statutory deductions; leave; confidentiality; conduct; discipline; termination; property; data protection; governing law; signatures. Legal review required before issue."],
  ["Confirmation Letter", "Employee details; effective confirmation date; role/location; continuity of existing terms; signature/acknowledgement."],
  ["Probation Extension Letter", "Original review date; documented gaps; support/actions; revised objectives; new review date; consequence of non-improvement; acknowledgement."],
  ["Promotion Letter", "Old/new designation and level; effective date; salary change if any; reporting line; location/cost centre; acceptance."],
  ["Transfer Letter", "Current/new location/department/reporting line; effective date; handover; relocation terms if applicable; acknowledgement."],
  ["Salary Review Letter", "Current/revised salary authority; effective date; whether benefits change; payroll effective period; approval."],
  ["Query / Explanation Request", "Specific allegation/facts; date/time/location; policy/control involved; evidence reference; response deadline; fair-hearing statement; issuer."],
  ["Written Warning", "Finding; employee response considered; required standard; corrective action; monitoring period; consequence; acknowledgement."],
  ["Final Warning", "Prior interventions; final finding; exact improvement/behavior standard; review period; consequence; acknowledgement."],
  ["Performance Improvement Plan", "Performance gap; evidence/baseline; expected standard; actions/support; KPIs; check-in dates; employee response; outcome rules."],
  ["Disciplinary Hearing Invitation", "Allegation; hearing date/place; evidence/access; right to respond; permitted companion/representation where policy applies; non-prejudgment statement."],
  ["Disciplinary Outcome", "Allegation; evidence; response; findings; policy basis; decision; effective date; appeal/review path if applicable."],
  ["Leave Approval & Handover", "Leave type; dates/days; balance; replacement/handover person; outstanding tasks; return date; approvals."],
  ["Return-to-Work / Leave Resumption", "Actual return date; leave completed/early return; fitness/return document where required; work handback; status restoration."],
  ["Resignation Acknowledgement", "Notice receipt; proposed last day; notice treatment; handover; clearance; final pay; assets; access revocation."],
  ["Termination Letter", "Approved reason and process record; effective date; notice/payment treatment; final pay; clearance; return of property; confidentiality. Legal/HR review required before issue."],
  ["Redundancy / Restructuring Letter", "Business rationale; consultation/process record; affected role; effective date; statutory/contractual payments; clearance. Legal review required."],
  ["Exit Clearance", "Department handover; stock/cash; loans/advances; devices/assets; uniforms/keys; documents; system access; final-pay authorization."],
  ["Employment Verification / Reference", "Employee identity; role; dates of employment; factual status; authorized disclosure and signatory."],
  ["Employee Biodata & Emergency Contact", "Identity/contact; address; next of kin/emergency contact; relationship; phone; privacy notice/acknowledgement."],
  ["Employee HR File Checklist", "Offer/contract; identity; qualifications; bank/statutory data; emergency contact; JD; induction; policies; payroll authority; performance; training; discipline; leave; changes; exit."],
  ["Policy Acknowledgement", "Policy title/version; employee confirmation of receipt/read/understanding; questions route; signature/date."],
  ["Confidentiality & Acceptable Use Acknowledgement", "Information handling; systems; passwords; devices; records; prohibited disclosure; incident reporting; signature."],
  ["Asset Issue / Return Form", "Asset ID/description/condition; issue date; custodian; return date/condition; variance/damage; approvals."],
  ["Induction Attendance & Sign-off", "Topics; facilitators; date; employee attendance; acknowledgements; outstanding actions."],
  ["Training Attendance & Evaluation", "Programme; objectives; participants; attendance; pre/post assessment; feedback; line-manager follow-up."],
  ["Handover Checklist", "Responsibilities; open tasks; documents; passwords/access transfer through approved IT process; cash/stock/assets; risks; successor/replacement acknowledgement."],
];

const TRACK_RESPONSIBILITIES = {
  EXECUTIVE_MANAGEMENT: ["Set enterprise strategy and performance priorities", "Approve material policies, budgets and controls", "Ensure governance, risk and statutory compliance", "Lead senior management and organizational capability", "Protect enterprise reputation, assets and stakeholder interests"],
  HUMAN_RESOURCES: ["Deliver workforce planning and employee lifecycle operations", "Maintain accurate, auditable employee records", "Administer performance, employee relations and policy controls", "Support managers on lawful and consistent people decisions", "Produce workforce insights and compliance evidence"],
  HUMAN_RESOURCES_SPECIALIST: ["Own specialist HR processes and service standards", "Maintain accurate specialist records and controls", "Provide employee/manager guidance within policy", "Track exceptions, KPIs and required follow-up", "Support audit-ready HR documentation"],
  FINANCE: ["Maintain accurate financial and payroll-related records", "Reconcile cash, accounts and supporting schedules", "Apply authorization and segregation-of-duty controls", "Escalate variances and control breaches", "Support timely management and statutory reporting"],
  AUDIT_INTERNAL_CONTROL: ["Test compliance with approved controls", "Investigate and document exceptions objectively", "Track remediation actions", "Protect audit independence and evidence integrity", "Report material control risks to authorized management"],
  BEER_BARN_OPERATIONS: ["Deliver safe, efficient floor and service operations", "Coordinate staffing, service standards and shift controls", "Control stock, cash, wastage and operational handovers", "Resolve guest/service issues within authority", "Enforce safety, conduct and branch procedures"],
  BEER_BARN_BAR: ["Prepare and serve authorized beverages to standard", "Protect bar stock, measures, cash and equipment", "Maintain hygiene and workstation readiness", "Follow responsible-service and security controls", "Record variances, wastage and incidents promptly"],
  BEER_BARN_KITCHEN: ["Prepare food safely and consistently", "Maintain hygiene, temperature and storage controls", "Control ingredients, portions and wastage", "Keep kitchen/equipment clean and serviceable", "Follow shift handover and safety procedures"],
  BEER_BARN_SERVICE: ["Provide timely, courteous guest service", "Accurately capture and deliver orders", "Protect company stock/equipment and report variances", "Maintain service-area cleanliness and readiness", "Escalate guest, safety and security issues appropriately"],
  BB_TAKEAWAY: ["Process takeaway orders accurately and promptly", "Maintain product, cash and packaging controls", "Protect hygiene and presentation standards", "Reconcile shift activity and variances", "Follow customer-service and security procedures"],
  ZERMATT_OPERATIONS: ["Run branch/floor operations to approved standards", "Coordinate staffing, sales and service execution", "Protect stock, cash, assets and operational records", "Monitor KPIs, incidents and exceptions", "Enforce branch, safety and security controls"],
  ZERMATT_SALES: ["Deliver sales and customer-service targets ethically", "Maintain accurate product and transaction records", "Protect stock, cash and point-of-sale controls", "Support merchandising and product availability", "Escalate customer, stock and system exceptions"],
  SUPPLY_CHAIN: ["Plan and execute authorized purchasing, stores, inventory or logistics activity", "Maintain complete movement and source documents", "Protect stock from loss, damage and unauthorized movement", "Reconcile inventory and investigate variances", "Apply vendor, approval and segregation-of-duty controls"],
  SECURITY: ["Protect people, premises, stock, cash and assets", "Control access and patrol assigned areas", "Respond to incidents proportionately and escalate promptly", "Maintain incident/visitor/security records", "Support emergency and investigation procedures"],
  SECURITY_CROWD_CONTROL: ["Maintain safe entry, crowd and venue order", "Apply access rules consistently and professionally", "De-escalate conflict and summon support when required", "Protect guests, employees and assets", "Document significant incidents"],
  SECURITY_TRAFFIC_CONTROL: ["Direct vehicle and pedestrian movement safely", "Maintain access/parking controls", "Prevent obstruction and unsafe driving in controlled areas", "Escalate incidents and security concerns", "Support peak-period traffic plans"],
  HOUSEKEEPING_FACILITIES: ["Maintain clean, safe and serviceable premises", "Complete assigned cleaning/maintenance schedules", "Report defects and hazards promptly", "Protect tools, consumables and company property", "Maintain completion and maintenance records"],
  DOMESTIC_SUPPORT: ["Maintain assigned domestic areas to required hygiene standards", "Protect household/company property and supplies", "Follow schedules and lawful instructions", "Report defects, hazards and incidents", "Maintain discretion and confidentiality"],
  ENTERTAINMENT: ["Deliver approved entertainment programming professionally", "Coordinate timing, audience experience and venue requirements", "Protect equipment and content controls", "Follow safety, conduct and noise/event rules", "Escalate technical or security issues"],
  ENTERTAINMENT_DJ: ["Deliver scheduled music programming to approved standards", "Prepare and protect music/equipment setup", "Coordinate cues with operations and entertainment teams", "Observe content, conduct and venue controls", "Report equipment or safety issues"],
  ENTERTAINMENT_TECH: ["Operate and maintain audio/visual systems safely", "Prepare equipment before events/shifts", "Troubleshoot faults and document repairs", "Protect technical assets and cabling", "Coordinate technical requirements with operations"],
  ICT: ["Maintain reliable and secure business technology services", "Administer authorized users, devices, networks and systems", "Protect data, backups and access controls", "Resolve incidents and document changes", "Escalate cybersecurity risks and material outages"],
  EXECUTIVE_SUPPORT: ["Manage executive schedules, correspondence and confidential records", "Coordinate meetings, travel and follow-up actions", "Prepare accurate briefs and documents", "Protect sensitive information", "Track delegated actions to completion"],
  CORPORATE_GOVERNANCE: ["Support corporate governance and statutory records", "Maintain board/company secretarial documentation", "Track resolutions, filings and governance actions", "Protect confidential corporate records", "Advise authorized leadership on governance process"],
};

function titleCaseTrack(track) {
  return String(track || "GENERAL").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

function levelRecord(levelNumber) {
  return ZERMATT_EMPLOYMENT_LEVELS.find((item) => item.levelNumber === levelNumber) || null;
}

function makeJobDescription(role) {
  const level = levelRecord(role.levelNumber);
  const baseResponsibilities = TRACK_RESPONSIBILITIES[role.careerTrack] || [
    "Deliver assigned responsibilities to approved standards",
    "Maintain accurate records and comply with company controls",
    "Protect company assets and confidential information",
    "Escalate risks, incidents and exceptions promptly",
    "Support team and business objectives",
  ];
  const leadership = role.levelNumber >= 8
    ? ["Lead planning, resource allocation, performance and control effectiveness for the assigned function."]
    : role.levelNumber >= 4
      ? ["Coordinate assigned colleagues/shift activity and escalate unresolved operating issues."]
      : [];
  return {
    id: role.code,
    jobTitle: role.name,
    designationCode: role.code,
    careerTrack: role.careerTrack,
    function: titleCaseTrack(role.careerTrack),
    employmentLevel: level ? `${level.code} — ${level.name}` : `L${role.levelNumber}`,
    reportsTo: role.levelNumber >= 11 ? "Board / Ownership as applicable" : "Assigned Line Manager under the approved Zermatt reporting structure",
    locationScope: "As assigned in CHRiS (Head Office / Branch / Operational Site)",
    rolePurpose: `To deliver ${role.name} responsibilities within Zermatt Liquor Limited's approved operating, customer-service, financial, people, safety and control framework.`,
    responsibilities: [...leadership, ...baseResponsibilities],
    kpis: ["Quality/accuracy of role outputs", "Timeliness and service delivery", "Compliance/control exceptions", "Attendance and reliability", "Role-specific productivity, sales, cost, stock, service or risk measures as applicable"],
    qualifications: role.levelNumber >= 9 ? "Relevant degree/professional qualification or equivalent demonstrable experience; substantial role and people-management experience." : role.levelNumber >= 6 ? "Relevant diploma/degree/professional training or equivalent practical experience appropriate to the role." : "Relevant education, trade/service training or demonstrable practical competence appropriate to the role.",
    competencies: ["Integrity and accountability", "Role/technical competence", "Communication and teamwork", "Customer/business awareness", "Safety and control discipline"],
    compliance: ["Comply with Zermatt Employment Policy, Code of Conduct and applicable SOPs", "Maintain required records and audit evidence", "Protect confidential, employee, customer and business data", "Report suspected fraud, theft, harassment, safety incidents or control breaches promptly"],
    documentStatus: "Management review / role-holder validation required before final issue",
  };
}

function getZermattEmploymentResourceLibrary() {
  const sopLibrary = getZermattSopLibrary();
  return {
    generatedAt: new Date().toISOString(),
    tenant: "zermatt-liquor-limited",
    disclaimer: "This library combines Zermatt HR working documents with plain-language compliance guidance. Statutory summaries are not a substitute for the official law, regulator guidance or legal advice. Management must approve company policies/templates/SOPs before issue.",
    legalResources: LEGAL_RESOURCES,
    employmentPolicy: EMPLOYMENT_POLICY,
    employmentOfferTemplate: {
      title: "Zermatt Standard Offer of Employment · Version 1.0",
      policyMode: "AUTHORITATIVE_EMPLOYEE_LEVEL_LEAVE_AND_YEAR_END_BONUS",
      body: [
        "TO: {{employee_full_name}} | FROM: ADMINISTRATION & HUMAN RESOURCES DEPARTMENT | DATE: {{letter_date}} | REFERENCE: {{offer_reference_number}}",
        "Dear {{employee_salutation_name}},",
        "SUBJECT: OFFER OF EMPLOYMENT",
        "We are pleased to offer you employment with Zermatt Liquor Limited as {{job_title}}, effective {{commencement_date}}, at {{branch_name}}, subject to the following terms.",
        "1. REMUNERATION: Your gross monthly salary is {{gross_monthly_salary}} ({{salary_amount_in_words}}), subject to PAYE, employee pension contributions and other lawful deductions.",
        "2. HOURS OF WORK: Your working day commences at {{work_start_time}} in accordance with the approved duty roster, with at least one rest day in every seven consecutive days subject to applicable law. Reasonable operational changes may be made with appropriate notice.",
        "3. PROBATION: You shall serve {{probation_duration}} probation. During probation either party may give one day's written notice or the lawful payment in lieu, subject to applicable law. Confirmation may follow satisfactory evaluation.",
        "4. PAYROLL: The payroll period runs from the first to last day of each calendar month. Salary is paid in accordance with the approved payroll schedule. Partial periods are calculated in accordance with payroll policy.",
        "5. MISCONDUCT: Theft, fraud, gross insubordination, fighting, corruption, prohibited substance use while on duty, or serious negligence may lead to disciplinary action including summary dismissal after investigation, due process and in accordance with law.",
        "6. TERMINATION AFTER PROBATION: Written notice or payment in lieu is one week for service above three months and below two years, two weeks for two to less than five years, and one month for five years and above, subject to statutory minimums.",
        "7. ABSENCE: Notify your line manager promptly when absent. Three consecutive working days without communication may trigger an inquiry and disciplinary process. Employment does not terminate automatically; lawful leave and justified absences are respected.",
        "8. BANK DETAILS: Submit accurate personal bank information within two weeks of resumption and promptly advise HR of any changes.",
        "9. BENEFITS: Pension is governed by applicable law. Annual leave: {{annual_leave_days}} {{annual_leave_day_unit}}, sourced from the employee's effective CHRiS employment-level entitlement and approved exceptions; never from a generic fixed allowance. Recognized public holidays and applicable HMO coverage are provided according to policy.",
        "9A. YEAR-END BONUS: {{year_end_bonus_clause}}",
        "10. CONFIDENTIALITY: Protect Zermatt's confidential business, employee and customer information during and after employment, subject to lawful disclosure requirements.",
        "11. GUARANTORS: Submit two duly completed guarantor forms in accordance with onboarding policy.",
        "12. AGREEMENT: This letter and incorporated employment documents set out the principal terms. Material changes follow an authorized documented process. Sign and return the acceptance copy.",
        "13. PLACE OF WORK: Your initial duty station is {{work_location_address}}. Resume on {{commencement_date}} and report to {{reporting_manager_or_department}}.",
        "14. DUTIES: Your attached Job Description governs your responsibilities; reasonable operational amendments may be communicated according to your employment terms.",
        "Congratulations on your appointment.",
        "Yours faithfully, For: ZERMATT LIQUOR LIMITED | Signature: __________ | {{authorized_signatory_name}}, {{authorized_signatory_position}} | Date: __________",
        "EMPLOYEE ACCEPTANCE: I, {{employee_full_name}}, accept this offer and its conditions. Signature: __________ | Date: __________",
        "Confidential Employment Document | Powered and generated by CHRiS",
      ],
    },
    onboardingMaterials: ONBOARDING_MATERIALS.map(([title, content], index) => ({ id: `onboarding-${index + 1}`, title, content })),
    hrTemplates: HR_TEMPLATES.map(([title, content], index) => ({ id: `template-${index + 1}`, title, content })),
    standardOperatingProcedures: sopLibrary.sops,
    sopCategories: sopLibrary.categories,
    sopStatus: sopLibrary.status,
    jobDescriptions: ZERMATT_DESIGNATION_LEVELS.map(makeJobDescription),
    summary: {
      legalResources: LEGAL_RESOURCES.length,
      onboardingMaterials: ONBOARDING_MATERIALS.length,
      hrTemplates: HR_TEMPLATES.length,
      standardOperatingProcedures: sopLibrary.sops.length,
      jobDescriptions: ZERMATT_DESIGNATION_LEVELS.length,
    },
  };
}

module.exports = { getZermattEmploymentResourceLibrary, makeJobDescription };

