"use strict";

const drafts = {
  "FIN-FA": {
    purpose: "Help management assess funding, investment and operating decisions by explaining cash needs, costs and financial risks.",
    duties: [
      "Reconcile forecasts to approved budgets and the latest accounts. Flag missing or inconsistent inputs.",
      "Model cash flow, financing costs and downside scenarios for proposed investments and operating changes.",
      "Compare options in a decision paper showing assumptions, risks and the effect on liquidity.",
      "Track actual results against recommendations and report material variances to management.",
      "Disclose conflicts of interest and refer commitments to the authorised signatory."
    ],
    skills: ["Financial modelling, management accounts and cash flow analysis", "Clear written recommendations and confidential handling of financial information"]
  },
  "PROC-HP": {
    purpose: "Keep branches supplied on time while controlling purchasing costs, supplier performance and the movement of goods.",
    duties: [
      "Consolidate branch requisitions with Stores and Finance. Check stock, budgets and reorder dates before purchasing.",
      "Review supplier quotations, lead times and quality records. Document the selection and obtain approval before commitment.",
      "Coordinate purchase orders, dispatch plans and branch deliveries. Escalate shortages and agree recovery dates.",
      "Reconcile delivery notes, goods received and invoices with Stores and Accounts. Track discrepancies through closure.",
      "Review supplier performance, delivery costs and overdue orders. Assign corrective actions and coach purchasing and logistics staff."
    ],
    skills: ["Procurement planning, supplier negotiation, inventory controls and logistics coordination", "Team supervision, cost analysis and audit documentation"]
  }
};

function liveJob(role, baseline) {
  const lines = String(role.description || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const duties = lines.indexOf("Responsibilities:");
  const skills = lines.indexOf("Skills and knowledge:");
  const structured = duties >= 2 && skills > duties;
  const draft = !lines.length && drafts[role.code];
  const bullets = rows => rows.filter(x => x.startsWith("- ")).map(x => x.slice(2));
  const level = role.employmentLevel;
  const compliance = structured ? lines.slice(skills+1).filter(x=>!x.startsWith("- ")) : [];
  const storedManager = lines.find(x=>x.startsWith("Reports to: "))?.slice(12);
  const rolePurpose = structured ? lines[1].replace(" as "+lines[0]+" at ", " as "+role.name+" at ")
    : draft?.purpose || baseline?.rolePurpose || "";
  return {
    id:role.id, designationCode:role.code, jobTitle:role.name,
    function:role.department?.name || baseline?.function || role.careerTrack || "Assigned department",
    employmentLevel:level ? [level.code,level.name].filter(Boolean).join(" — ") : "Confirm level with HR",
    reportsTo:role.reportsToDesignation?.name || storedManager || "Confirm the assigned line manager in CHRiS",
    locationScope:"As assigned in CHRiS", rolePurpose,
    responsibilities:structured ? bullets(lines.slice(duties+1,skills)) : draft?.duties || (lines.length ? lines : baseline?.responsibilities || []),
    competencies:structured ? bullets(lines.slice(skills+1)) : draft?.skills || baseline?.competencies || [],
    compliance:compliance.length ? compliance : baseline?.compliance || ["Follow delegated authority, document approvals and protect confidential records."],
    kpis:baseline?.kpis || [], qualifications:"",
    documentStatus:structured ? "Saved designation JD · Verify duties and reporting line before issue." : "Working draft · HR review required before issue."
  };
}

const roleSelect = {id:true,code:true,name:true,description:true,careerTrack:true,
  department:{select:{name:true}},employmentLevel:{select:{name:true,code:true}},
  reportsToDesignation:{select:{name:true}}};
module.exports = { liveJob, roleSelect };
