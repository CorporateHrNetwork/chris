const { reportSheetCatalog, selectReportSheets } = require("../services/payrollReportSheetSelection");
const accountantAccess = require('../services/branchAccountantPayrollAccessService');
const supplementaryReports = require("../services/payrollSupplementaryReportService");
const payrollIncidents = require("../services/payrollReportIncidentService");
const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");
const { employeeTemplateScope, employeeName: templateEmployeeName, normalizeName, hasPayrollEntry, variableInputTemplateBuffer } = require("../services/payrollVariableInputTemplateService");
const { addNativeExcelCharts, addDashboardListValidation } = require("../services/excelNativeChartService");

const prisma = require("../config/prisma");
const {
  requireAuth,
  requirePermission,
} = require("../middleware/authMiddleware");
const {
  getPayrollReadiness,
} = require("../services/payrollReadinessService");
const payroll = require("../services/payrollOperationsService");
const payrollApprovalWorkflow = require("../services/payrollApprovalWorkflowService");
const nigeriaPayroll = require("../services/nigeriaPayrollComplianceService");
const {
  validateNigeriaPayrollApproval,
} = require("../services/payrollApprovalComplianceService");
const {
  isZermatt,
  isHeadHr,
  isBranchHr,
  isPayrollAuditor,
  isGeneralManager,
  isChiefAccountant,
} = require("../services/zermattHrFinancialAccessService");
const variablePayroll = require("../services/zermattVariablePayrollService");
const { markDraftRunsRecalculationRequired } = require("../services/payrollDraftFreshnessService");
const { synchronizePayrollAuthorityFromMappings } = require("../services/employeePayrollAuthoritySyncService");

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    const name = String(file.originalname || "").toLowerCase();
    if (!name.endsWith(".xlsx") && !name.endsWith(".xls")) {
      return callback(new Error("Upload an Excel .xlsx or .xls file."));
    }
    callback(null, true);
  },
});

router.use(requireAuth);

function requireZermattHeadHrPayrollAuthority(req, res, next) {
  if (!isZermatt(req) || isHeadHr(req)) return next();
  return res.status(403).json({
    status: "error",
    code: "ZERMATT_HEAD_HR_PAYROLL_AUTHORITY_REQUIRED",
    message: "ZERMATT payroll preparation, processing, execution and approval are restricted to the Head of HR.",
  });
}

function sendError(res, error, fallback = "Payroll operation failed.") {
  if (error?.code) {
    return res.status(error.statusCode || 400).json({
      status: "error",
      code: error.code,
      message: error.message || fallback,
      details: error.details,
    });
  }
  console.error("Payroll operation error:", error);
  return res.status(500).json({ status: "error", message: error?.message || fallback });
}

// Zermatt's sequential workflow is opt-in while legacy payroll is preserved.
// GM final approval and payout export remain disabled until the compliance and export
// paths are integrated transactionally; neither operation is exposed here.
function requireZermattApprovalRole(roleCheck) {
  return (req, res, next) => {
    if (isZermatt(req) && roleCheck(req)) return next();
    return res.status(403).json({
      status: "error",
      code: "ZERMATT_PAYROLL_APPROVAL_ROLE_REQUIRED",
      message: "This Zermatt payroll approval stage requires its designated role.",
    });
  };
}

router.get("/runs/:id/approval-workflow", requireZermattApprovalRole(
  (req) => isHeadHr(req) || isPayrollAuditor(req) || isGeneralManager(req) || isChiefAccountant(req)
), async (req, res) => {
  try {
    const data = await payrollApprovalWorkflow.get({
      organizationId: req.auth.organizationId,
      runId: req.params.id,
    });
    if(data){data.emailConfigured=require("../services/payrollStageEmailService").mailConfigured();data.emailNotifications=await prisma.$queryRawUnsafe('SELECT responsibility,stage,status,attempts,"lastError","sentAt","createdAt" FROM payroll_stage_email_outbox WHERE "organizationId"=$1 AND "runId"=$2 ORDER BY "createdAt" DESC LIMIT 30',req.auth.organizationId,req.params.id);}
    return res.json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to read payroll approval workflow.");
  }
});

router.get("/runs/:id/approval-workflow/history", requireZermattApprovalRole(
  (req) => isHeadHr(req) || isPayrollAuditor(req) || isGeneralManager(req) || isChiefAccountant(req)
), async (req, res) => {
  try {
    const data = await payrollApprovalWorkflow.history({
      organizationId: req.auth.organizationId,
      runId: req.params.id,
    });
    return res.json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to load payroll approval history.");
  }
});
 
router.get("/approval-workflow/assignments", requireZermattApprovalRole(isHeadHr), async (req,res)=>{
  try {
    const data=await payrollApprovalWorkflow.listAssignments({organizationId:req.auth.organizationId});
    return res.json({status:"success",data});
  } catch(error){ return sendError(res,error,"Unable to load payroll approval assignments."); }
});

router.put("/approval-workflow/assignments/:responsibility", requireZermattApprovalRole(isHeadHr), async (req,res)=>{
  try {
    const responsibility=String(req.params.responsibility||"").trim().toUpperCase();
    const assignedUserId=String(req.body?.assignedUserId||"").trim();
    if(!assignedUserId) return res.status(400).json({status:"error",code:"PAYROLL_APPROVAL_ASSIGNEE_REQUIRED",message:"assignedUserId is required."});
    const data=await payrollApprovalWorkflow.assignResponsibility({
      organizationId:req.auth.organizationId,responsibility,assignedUserId,assignedByUserId:req.auth.userId
    });
    return res.json({status:"success",data});
  } catch(error){ return sendError(res,error,"Unable to assign payroll approval responsibility."); }
});


// Read-only GM gate: validate workflow stage, payroll state, and statutory readiness.
// This does not approve payroll or release funds.
router.get("/runs/:id/approval-workflow/gm-readiness", requireZermattApprovalRole(isGeneralManager), async (req, res) => {
  try {
    const workflow = await payrollApprovalWorkflow.get({
      organizationId: req.auth.organizationId, runId: req.params.id,
    });
    const run = await prisma.$queryRawUnsafe(
      'SELECT "id","status" FROM "payroll_runs" WHERE "organizationId"=$1 AND "id"=$2 LIMIT 1',
      req.auth.organizationId, req.params.id
    );
    if (!run[0]) return res.status(404).json({ status: "error", code: "PAYROLL_RUN_NOT_FOUND" });
    const statutory = await validateNigeriaPayrollApproval({
      organizationId: req.auth.organizationId, runId: req.params.id,
    });
    const eligible = workflow?.stage === "GM_PROCESSING" && run[0].status === "PENDING_APPROVAL" &&
      statutory.valid === true && statutory.approvalBlocked !== true;
    return res.json({
      status: "success",
      data: {
        readyForManualReview: eligible,
        stage: workflow?.stage || null,
        payrollStatus: run[0].status,
        statutory,
        requiresStatutoryConfirmation: true,
        approvalEnabled: false,
      },
    });
  } catch (error) {
    return sendError(res, error, "Unable to validate GM payroll readiness.");
  }
});

router.post("/runs/:id/approval-workflow/start", requireZermattApprovalRole(isHeadHr), async (req, res) => {
  try {
    const data = await payrollApprovalWorkflow.ensure({
      organizationId: req.auth.organizationId,
      runId: req.params.id,
      actorUserId: req.auth.userId,
    });
    return res.json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to start payroll approval workflow.");
  }
});

router.post("/runs/:id/approval-workflow/action", requireAuth, async (req, res) => {
  const action = String(req.body?.action || "").trim().toUpperCase();
  const roles = {
    REQUEST_AUDIT: isHeadHr,
    AUDIT_OPEN: isPayrollAuditor,
    AUDIT_APPROVE: isPayrollAuditor,
    AUDIT_DISAPPROVE: isPayrollAuditor,
    REINITIATE_AUDIT: isHeadHr,
    REQUEST_GM: isHeadHr,
    GM_OPEN: isGeneralManager,
    GM_APPROVE: isGeneralManager,
    GM_DISAPPROVE: isGeneralManager,
    PAYOUT_EXPORTED: isChiefAccountant,
  };
  if (!isZermatt(req) || !roles[action] || !roles[action](req)) {
    return res.status(403).json({
      status: "error",
      code: "ZERMATT_PAYROLL_APPROVAL_ACTION_FORBIDDEN",
      message: "This payroll approval action is unavailable or is not permitted for your role.",
    });
  }
  try {
    const data = await payrollApprovalWorkflow.transition({
      organizationId: req.auth.organizationId,
      runId: req.params.id,
      actorUserId: req.auth.userId,
      action,
      notes: req.body?.notes,
    });
    return res.json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to update payroll approval stage.");
  }
});

router.get(
  "/readiness",
  requirePermission("payroll.view"),
  async (req, res) => {
    try {
      const data = await getPayrollReadiness({
        organizationId: req.auth.organizationId,
        periodId: req.query?.periodId || null,
      });
      return res.json({ status: "success", data });
    } catch (error) {
      return sendError(res, error, "Unable to load payroll readiness.");
    }
  }
);

router.get("/compliance-policy", requirePermission("payroll.view"), async (req, res) => {
  try {
    return res.json({
      status: "success",
      data: await nigeriaPayroll.getCompliancePolicy({ organizationId: req.auth.organizationId }),
    });
  } catch (error) {
    return sendError(res, error, "Unable to load payroll compliance policy.");
  }
});

router.get("/tax-reliefs", requirePermission("payroll.view"), async (req, res) => {
  try {
    return res.json({
      status: "success",
      data: await nigeriaPayroll.listTaxReliefs({
        organizationId: req.auth.organizationId,
        taxYear: req.query?.taxYear || null,
      }),
    });
  } catch (error) {
    return sendError(res, error, "Unable to load payroll tax reliefs.");
  }
});

router.post("/tax-reliefs/rent", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const relief = await nigeriaPayroll.declareRentRelief({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      input: req.body || {},
    });
    const payrollDraftFreshness = relief?.status === "VERIFIED"
      ? await markDraftRunsRecalculationRequired({
          organizationId: req.auth.organizationId,
          actorUserId: req.auth.userId,
          reason: `System-derived Rent Relief for ${relief.employeeNumber || relief.employeeId} changed PAYE inputs; draft payroll must be recalculated.`,
        })
      : null;
    return res.status(201).json({ status: "success", data: { relief, payrollDraftFreshness } });
  } catch (error) {
    return sendError(res, error, "Unable to record rent relief declaration.");
  }
});

router.patch("/tax-reliefs/:id/decision", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await nigeriaPayroll.decideRentRelief({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      reliefId: req.params.id,
      decision: req.body?.decision,
      notes: req.body?.notes,
    });
    let payrollDraftFreshness = null;
    if (String(req.body?.decision || "").trim().toUpperCase() === "VERIFY") {
      payrollDraftFreshness = await markDraftRunsRecalculationRequired({
        organizationId: req.auth.organizationId,
        actorUserId: req.auth.userId,
        reason: `Verified rent relief for ${data?.employeeId || "employee"} changed PAYE inputs; draft payroll must be recalculated.`,
      });
    }
    return res.json({ status: "success", data: { relief: data, payrollDraftFreshness } });
  } catch (error) {
    return sendError(res, error, "Unable to decide rent relief declaration.");
  }
});


router.post(
  "/tax-reliefs/bulk/verify",
  requirePermission("payroll.manage"),
  requireZermattHeadHrPayrollAuthority,
  async (req, res) => {
    try {
      const data = await nigeriaPayroll.bulkVerifyRentReliefs({
        organizationId: req.auth.organizationId,
        actorUserId: req.auth.userId,
        reliefIds: req.body?.reliefIds,
        notes: req.body?.notes,
      });

      const payrollDraftFreshness = await markDraftRunsRecalculationRequired({
        organizationId: req.auth.organizationId,
        actorUserId: req.auth.userId,
        reason: `${data.verified} rent-relief record(s) were bulk verified; draft PAYE must be recalculated.`,
      });

      return res.json({
        status: "success",
        message: `${data.verified} rent-relief record(s) verified successfully.`,
        data: {
          ...data,
          payrollDraftFreshness,
        },
      });
    } catch (error) {
      return sendError(res, error, "Unable to bulk verify rent relief.");
    }
  }
);


function rentReliefTemplateBuffer() {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ["CHRiS PAYE Rent Relief Bulk Import"],
      ["Complete one employee per row. Employee Number is preferred; exact Employee Name can be used when Employee Number is unavailable."],
      ["Required fields: Employee Number and Tax Year. For ZERMATT, CHRiS computes Recorded Rent as Monthly Gross × 11% × 56 and applies the equivalent statutory Rent Relief directly to payroll."],
      ["For ZERMATT, formula-derived rows are system-verified automatically and become payroll-eligible without a separate evidence-verification step."],
      ["For ZERMATT, formula-derived records are synchronized from payroll salary data; recalculation can update a previous system-derived value when salary changes."],
      ["CHRiS calculates eligible relief from the active payroll policy and uses it in PAYE only after verification."],
      ["After successful import, any existing draft payroll is marked for recalculation."],
    ]),
    "Instructions"
  );
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ["Employee No", "Employee Name", "Tax Year", "Monthly Gross Salary", "Housing %", "Monthly Housing Allowance", "Recorded Rent (Gross × 11% × 56)", "Evidence / Document Reference", "Notes"],
      ["ZLL000001", "Jane Mary Doe", 2026, "", "", "", "", "ZLL-RR-2026-0001", "Amounts are computed from CHRiS payroll during validation."],
    ]),
    "Rent Relief"
  );
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

function normalizeEmployeeMatchName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

async function prepareRentReliefWorkbook(organizationId, buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const sheetName =
    workbook.SheetNames.find((name) => ["rent relief", "rent relief template", "tax evidence register"].includes(String(name).trim().toLowerCase())) ||
    workbook.SheetNames[0];
  if (!sheetName) throw payroll.operationalError("EMPTY_WORKBOOK", "The workbook does not contain a worksheet.");

  const sourceRows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "", raw: false });
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { slug: true },
  });
  const zermattSystemRent = organization?.slug === "zermatt-liquor-limited";

  const employees = await prisma.employee.findMany({
    where: { organizationId },
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      middleName: true,
      lastName: true,
    },
    orderBy: { employeeNumber: "asc" },
  });

  const employeeByNumber = new Map(
    employees.map((row) => [String(row.employeeNumber || "").trim().toUpperCase(), row])
  );
  const employeesByName = new Map();
  for (const employee of employees) {
    const fullName = [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(" ");
    const key = normalizeEmployeeMatchName(fullName);
    if (!key) continue;
    const current = employeesByName.get(key) || [];
    current.push(employee);
    employeesByName.set(key, current);
  }

  const existingRows = await prisma.$queryRawUnsafe(
    `SELECT "employeeId","taxYear","status"
       FROM "payroll_tax_reliefs"
      WHERE "organizationId"=$1 AND "reliefType"='RENT'`,
    organizationId
  );
  const existingByEmployeeYear = new Map(
    existingRows.map((row) => [`${row.employeeId}:${Number(row.taxYear)}`, row])
  );

  const seenEmployeeYears = new Set();
  const parsedRows = sourceRows.map((row, index) => {
    const employeeNumberInput = getCell(row, [
      "Employee No",
      "Employee Number",
      "Employee Number*",
      "Employee ID",
    ]).toUpperCase();
    const employeeNameInput = getCell(row, [
      "Employee Name",
      "Employee Name*",
      "Name",
    ]);
    const taxYearRaw = getCell(row, ["Tax Year", "Tax Year*"]);
    const annualRentRaw = getCell(row, [
      "Annual Rent Paid",
      "Annual Rent Paid (₦)",
      "Annual Rent Paid (₦)*",
      "Annual Rent Paid*",
      "Annual Rent",
    ]);
    const evidenceReference = getCell(row, [
      "Evidence / Document Reference",
      "Evidence / Document Reference*",
      "Evidence Reference",
      "Document Reference",
    ]);
    const notes = getCell(row, [
      "Notes",
      "Verification Notes",
      "Verification Notes / HR Notes",
      "Remarks",
    ]);

    const errors = [];
    let employee = employeeNumberInput ? employeeByNumber.get(employeeNumberInput) : null;

    if (!employee && !employeeNumberInput && employeeNameInput) {
      const matches = employeesByName.get(normalizeEmployeeMatchName(employeeNameInput)) || [];
      if (matches.length === 1) employee = matches[0];
      else if (matches.length > 1) errors.push("Employee Name matches more than one CHRiS employee. Add Employee Number.");
    }

    if (!employee) {
      errors.push(
        employeeNumberInput
          ? "Employee Number was not found in this organization."
          : "Employee could not be matched. Add Employee Number or an exact CHRiS Employee Name."
      );
    }

    const taxYear = Number(String(taxYearRaw || "").replace(/,/g, ""));
    if (!Number.isInteger(taxYear) || taxYear < 2026) errors.push("Tax Year must be 2026 or later.");

    const annualRentPaid = Number(String(annualRentRaw || "").replace(/[₦,\s]/g, ""));

    if (!zermattSystemRent && !evidenceReference) errors.push("Evidence / Document Reference is required for bulk rent relief.");

    if (employee && Number.isInteger(taxYear)) {
      const employeeYearKey = `${employee.id}:${taxYear}`;
      if (seenEmployeeYears.has(employeeYearKey)) {
        errors.push("This employee and tax year appear more than once in the workbook.");
      } else {
        seenEmployeeYears.add(employeeYearKey);
      }
      if (!zermattSystemRent && existingByEmployeeYear.get(employeeYearKey)?.status === "VERIFIED") {
        errors.push("A VERIFIED rent-relief record already exists and cannot be overwritten.");
      }
    }

    return {
      rowNumber: index + 2,
      employee,
      taxYear,
      annualRentPaid,
      evidenceReference,
      notes,
      errors,
    };
  });

  return Promise.all(parsedRows.map(async (row) => {
    const errors = [...row.errors];
    const employeeName = row.employee
      ? [row.employee.firstName, row.employee.middleName, row.employee.lastName].filter(Boolean).join(" ")
      : "";
    let basis = null;
    if (row.employee && Number.isInteger(row.taxYear) && row.taxYear >= 2026) {
      try {
        basis = await nigeriaPayroll.getHousingDerivedRentBasis({
          organizationId,
          employeeNumber: row.employee.employeeNumber,
          taxYear: row.taxYear,
        });
      } catch (error) {
        errors.push(error.message || "Unable to derive Payroll Housing Allowance.");
      }
    }

    return {
      rowNumber: row.rowNumber,
      valid: errors.length === 0,
      errors,
      input: errors.length
        ? null
        : {
            employeeNumber: row.employee.employeeNumber,
            taxYear: row.taxYear,
            annualRentPaid: basis.annualRentBasis,
            evidenceReference: row.evidenceReference,
            notes: row.notes || "System-derived Zermatt recorded rent: Monthly Gross × Housing % × 56.",
          },
      display: {
        employeeNumber: row.employee?.employeeNumber || "",
        employeeName: employeeName || "",
        taxYear: row.taxYear || "",
        monthlyGrossSalary: basis?.monthlyGrossSalary ?? "",
        housingAllowanceRate: basis?.housingAllowanceRate ?? "",
        monthlyHousingAllowance: basis?.monthlyHousingAllowance ?? "",
        annualRentPaid: basis?.annualRentBasis ?? "",
        eligibleRelief: basis?.eligibleRentRelief ?? "",
        evidenceReference: row.evidenceReference,
        status: zermattSystemRent ? "VERIFIED / PAYROLL ACTIVE" : "PENDING_VERIFICATION",
      },
    };
  }));
}

async function currentRentReliefExportBuffer(organizationId, taxYear) {
  const year = Number(taxYear);
  if (!Number.isInteger(year) || year < 2026) {
    throw payroll.operationalError("INVALID_TAX_YEAR", "Tax Year must be 2026 or later.");
  }

  const policy = await nigeriaPayroll.getActivePolicy({
    organizationId,
    asOf: `${year}-12-31`,
  });
  if (!policy) {
    throw payroll.operationalError(
      "PAYROLL_POLICY_NOT_CONFIGURED",
      `No active payroll policy covers tax year ${year}.`
    );
  }

  const housingRate = 11;
  const reliefRate = Number(policy.payeRules?.rentReliefRate ?? 20);
  const reliefCap = Number(policy.payeRules?.rentReliefCap ?? 500000);

  const rows = await prisma.$queryRawUnsafe(
    `SELECT
        e."employeeNumber",
        CONCAT_WS(' ',e."firstName",e."middleName",e."lastName") AS "employeeName",
        e.status::text AS "employeeStatus",
        e."employmentType",
        d.name AS "department",
        l.name AS "location",
        sr.amount AS "monthlyGrossSalary",
        sr.currency,
        sr."effectiveFrom" AS "salaryEffectiveFrom",
        tr."annualDeclaredAmount",
        tr."eligibleReliefAmount",
        tr."evidenceReference",
        tr.status AS "reliefStatus",
        tr.notes
      FROM employees e
      LEFT JOIN departments d
        ON d.id=e."departmentId" AND d."organizationId"=e."organizationId"
      LEFT JOIN organization_locations l
        ON l.id=e."locationId" AND l."organizationId"=e."organizationId"
      LEFT JOIN LATERAL (
        SELECT s.amount,s.currency,s."effectiveFrom"
          FROM payroll_salary_rates s
         WHERE s."organizationId"=e."organizationId"
           AND s."employeeId"=e.id
           AND s.status='ACTIVE'
           AND s."effectiveFrom" <= CURRENT_DATE
           AND (s."effectiveTo" IS NULL OR s."effectiveTo" >= CURRENT_DATE)
         ORDER BY s."effectiveFrom" DESC
         LIMIT 1
      ) sr ON TRUE
      LEFT JOIN payroll_tax_reliefs tr
        ON tr."organizationId"=e."organizationId"
       AND tr."employeeId"=e.id
       AND tr."taxYear"=$2
       AND tr."reliefType"='RENT'
     WHERE e."organizationId"=$1
       AND e.status::text IN ('ACTIVE','PROBATION','LEAVE','SUSPENDED')
     ORDER BY e."employeeNumber"`,
    organizationId,
    year
  );

  const reportRows = rows.map((row) => {
    const gross = row.monthlyGrossSalary == null ? null : Number(row.monthlyGrossSalary);
    const monthlyHousing = gross == null ? null : Math.round((gross * housingRate / 100) * 100) / 100;
    const annualHousing = monthlyHousing == null ? null : Math.round((monthlyHousing * 56) * 100) / 100;
    const derivedEligible = annualHousing == null
      ? null
      : Math.min(reliefCap, Math.round((annualHousing * reliefRate / 100) * 100) / 100);
    return [
      row.employeeNumber,
      row.employeeName,
      row.employeeStatus,
      row.employmentType || "",
      row.department || "",
      row.location || "",
      gross ?? "",
      row.currency || "NGN",
      housingRate,
      monthlyHousing ?? "",
      annualHousing ?? "",
      derivedEligible ?? "",
      row.annualDeclaredAmount == null ? "" : Number(row.annualDeclaredAmount),
      row.eligibleReliefAmount == null ? "" : Number(row.eligibleReliefAmount),
      row.reliefStatus || "NOT RECORDED",
      row.evidenceReference || "",
      row.notes || "",
      row.salaryEffectiveFrom ? new Date(row.salaryEffectiveFrom).toISOString().slice(0,10) : "",
    ];
  });

  const workbook = XLSX.utils.book_new();
  const summary = XLSX.utils.aoa_to_sheet([
    ["CHRiS Current Rent Relief Register"],
    ["Tax Year", year],
    ["Housing Allowance % of Monthly Gross", housingRate],
    ["Rent Relief Rate %", reliefRate],
    ["Rent Relief Cap", reliefCap],
    ["Employees in current register", reportRows.length],
    ["Generated At (UTC)", new Date().toISOString()],
    [],
    ["Definition", "Zermatt Recorded Rent = current Monthly Gross × Housing % × 56. Recorded figures are shown separately from current derived figures so salary changes remain auditable."],
  ]);
  summary["!cols"] = [{wch:34},{wch:105}];
  XLSX.utils.book_append_sheet(workbook, summary, "Summary");

  const register = XLSX.utils.aoa_to_sheet([
    ["Employee No","Employee Name","Employee Status","Employment Type","Department","Location","Monthly Gross Salary","Currency","Housing %","Monthly Housing Allowance","Current Recorded Rent (Gross × 11% × 56)","Current Eligible Rent Relief","Recorded Annual Rent Basis","Recorded Eligible Rent Relief","Relief Status","Evidence / Reference","Notes","Salary Effective From"],
    ...reportRows,
  ]);
  register["!cols"] = [
    {wch:16},{wch:34},{wch:18},{wch:18},{wch:34},{wch:24},{wch:22},{wch:10},{wch:12},
    {wch:24},{wch:26},{wch:27},{wch:28},{wch:29},{wch:22},{wch:34},{wch:70},{wch:20},
  ];
  XLSX.utils.book_append_sheet(workbook, register, "Current Rent Relief");
  return XLSX.write(workbook,{type:"buffer",bookType:"xlsx"});
}

router.get(
  "/tax-reliefs/rent/export-current",
  requirePermission("payroll.view"),
  async (req,res) => {
    try {
      const year = Number(req.query?.taxYear || new Date().getFullYear());
      const buffer = await currentRentReliefExportBuffer(req.auth.organizationId, year);
      res.setHeader("Content-Disposition", `attachment; filename="CHRIS_Current_Rent_Relief_${year}.xlsx"`);
      res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      return res.send(buffer);
    } catch (error) {
      return sendError(res,error,"Unable to export current rent relief register.");
    }
  }
);

router.get(
  "/tax-reliefs/rent/housing-basis",
  requirePermission("payroll.view"),
  async (req, res) => {
    try {
      const taxYear = req.query?.taxYear || new Date().getFullYear();
      const data = await nigeriaPayroll.getHousingDerivedRentBasis({
        organizationId: req.auth.organizationId,
        employeeNumber: req.query?.employeeNumber,
        taxYear,
      });
      return res.json({ status: "success", data });
    } catch (error) {
      return sendError(res, error, "Unable to derive rent relief from Payroll Housing Allowance.");
    }
  }
);

router.get(
  "/tax-reliefs/rent/template",
  requirePermission("payroll.manage"),
  requireZermattHeadHrPayrollAuthority,
  async (req, res) => {
    res.setHeader("Content-Disposition", 'attachment; filename="CHRIS_PAYE_Rent_Relief_Bulk_Template.xlsx"');
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return res.send(rentReliefTemplateBuffer());
  }
);

router.post(
  "/tax-reliefs/rent/bulk/preview",
  requirePermission("payroll.manage"),
  requireZermattHeadHrPayrollAuthority,
  upload.single("file"),
  async (req, res) => {
    try {
      if (!req.file?.buffer) throw payroll.operationalError("IMPORT_FILE_REQUIRED", "Select an Excel file to validate.");
      const rows = await prepareRentReliefWorkbook(req.auth.organizationId, req.file.buffer);
      return res.json({
        status: "success",
        data: {
          rows,
          totalRows: rows.length,
          validRows: rows.filter((row) => row.valid).length,
          invalidRows: rows.filter((row) => !row.valid).length,
        },
      });
    } catch (error) {
      return sendError(res, error, "Unable to validate rent relief workbook.");
    }
  }
);

router.post(
  "/tax-reliefs/rent/bulk/import",
  requirePermission("payroll.manage"),
  requireZermattHeadHrPayrollAuthority,
  upload.single("file"),
  async (req, res) => {
    try {
      if (!req.file?.buffer) throw payroll.operationalError("IMPORT_FILE_REQUIRED", "Select an Excel file to import.");
      const rows = await prepareRentReliefWorkbook(req.auth.organizationId, req.file.buffer);
      const results = [];

      for (const row of rows) {
        if (!row.valid) {
          results.push({ rowNumber: row.rowNumber, success: false, employee: row.display, errors: row.errors });
          continue;
        }
        try {
          const saved = await nigeriaPayroll.declareRentRelief({
            organizationId: req.auth.organizationId,
            actorUserId: req.auth.userId,
            input: row.input,
          });
          results.push({ rowNumber: row.rowNumber, success: true, employee: saved, errors: [] });
        } catch (error) {
          results.push({
            rowNumber: row.rowNumber,
            success: false,
            employee: row.display,
            errors: [error.message || "Unable to save rent relief."],
          });
        }
      }

      const imported = results.filter((row) => row.success).length;
      const failed = results.length - imported;

      return res.status(207).json({
        status: "success",
        message: `${imported} rent-relief record(s) imported. Zermatt formula-derived rows are system-verified and payroll-active automatically. ${failed} row(s) failed.`,
        data: {
          results,
          imported,
          failed,
          total: results.length,
          payrollDraftFreshness: imported > 0
            ? await markDraftRunsRecalculationRequired({
                organizationId: req.auth.organizationId,
                actorUserId: req.auth.userId,
                reason: `${imported} Rent Relief record(s) changed PAYE inputs; draft payroll must be recalculated.`,
              })
            : null,
        },
      });
    } catch (error) {
      return sendError(res, error, "Unable to import rent relief workbook.");
    }
  }
);

router.get("/periods", requirePermission("payroll.view"), async (req, res) => {
  try {
    return res.json({ status: "success", data: await payroll.listPeriods({ organizationId: req.auth.organizationId }) });
  } catch (error) {
    return sendError(res, error, "Unable to load payroll periods.");
  }
});

router.post("/periods", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await payroll.createPeriod({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      input: req.body || {},
    });
    return res.status(201).json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to create payroll period.");
  }
});

router.patch("/periods/:id/status", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await payroll.updatePeriodStatus({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      periodId: req.params.id,
      status: req.body?.status,
      reason: req.body?.reason,
    });
    return res.json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to update payroll period.");
  }
});

router.get("/salary-rates", requirePermission("payroll.view"), async (req, res) => {
  try {
    return res.json({ status: "success", data: await payroll.listSalaryRates({ organizationId: req.auth.organizationId }) });
  } catch (error) {
    return sendError(res, error, "Unable to load salary rates.");
  }
});

router.post("/salary-rates", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await payroll.saveSalaryRate({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      input: req.body || {},
    });
    return res.status(201).json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to save salary rate.");
  }
});

router.patch("/salary-rates/:id/retire", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await payroll.retireSalaryRate({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      rateId: req.params.id,
      effectiveTo: req.body?.effectiveTo,
      reason: req.body?.reason,
    });
    return res.json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to retire salary rate.");
  }
});

function salaryTemplateBuffer() {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ["CHRiS Salary Rates Bulk Import"],
      ["One employee per row. Employee Number must already exist in CHRiS."],
      ["Monthly Gross Salary is the authoritative monthly gross compensation amount."],
      ["For ZERMATT, CHRiS splits gross into Basic 57%, Housing 11%, Transport 10%, Meal 9%, Medical 8%, Utility 5%."],
      ["Effective From must use YYYY-MM-DD. Effective To is optional."],
      ["Existing overlapping active rates are rejected rather than silently overwritten."],
    ]),
    "Instructions"
  );
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ["Employee No", "Monthly Gross Salary", "Currency", "Effective From", "Effective To", "Reason"],
      ["ZLL000001", 450000, "NGN", "2026-09-01", "", "Release-1 opening salary authority"],
    ]),
    "Salary Rates"
  );
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
}

router.get("/salary-rates/template", requirePermission("payroll.manage"), async (req, res) => {
  res.setHeader("Content-Disposition", 'attachment; filename="CHRIS_Salary_Rates_Bulk_Template.xlsx"');
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  return res.send(salaryTemplateBuffer());
});

function normalizeHeader(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function getCell(row, names) {
  const entries = Object.entries(row || {});
  for (const name of names) {
    const match = entries.find(([key]) => normalizeHeader(key) === normalizeHeader(name));
    if (match) return String(match[1] ?? "").trim();
  }
  return "";
}

async function prepareSalaryWorkbook(organizationId, buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const sheetName = workbook.SheetNames.find((name) => String(name).trim().toLowerCase() === "salary rates") || workbook.SheetNames[0];
  if (!sheetName) throw payroll.operationalError("EMPTY_WORKBOOK", "The workbook does not contain a worksheet.");
  const sourceRows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "", raw: false });
  const employees = await prisma.employee.findMany({
    where: { organizationId },
    select: { employeeNumber: true, firstName: true, middleName: true, lastName: true },
  });
  const employeeMap = new Map(employees.map((row) => [row.employeeNumber.toUpperCase(), row]));

  return sourceRows.map((row, index) => {
    const employeeNumber = getCell(row, ["Employee No", "Employee Number", "Employee ID"]).toUpperCase();
    const amountRaw = getCell(row, ["Monthly Gross Salary", "Gross Salary", "Monthly Gross"]);
    const currency = (getCell(row, ["Currency"]) || "NGN").toUpperCase();
    const effectiveFrom = getCell(row, ["Effective From", "Start Date"]);
    const effectiveTo = getCell(row, ["Effective To", "End Date"]);
    const reason = getCell(row, ["Reason", "Notes"]);
    const employee = employeeMap.get(employeeNumber);
    const amount = Number(String(amountRaw).replace(/,/g, ""));
    const errors = [];
    if (!employeeNumber || !employee) errors.push("Employee Number was not found in this organization.");
    if (!Number.isFinite(amount) || amount <= 0) errors.push("Monthly Gross Salary must be greater than zero.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) errors.push("Effective From must use YYYY-MM-DD.");
    if (effectiveTo && !/^\d{4}-\d{2}-\d{2}$/.test(effectiveTo)) errors.push("Effective To must use YYYY-MM-DD when supplied.");
    if (effectiveTo && effectiveFrom && effectiveTo < effectiveFrom) errors.push("Effective To cannot be earlier than Effective From.");
    return {
      rowNumber: index + 2,
      valid: errors.length === 0,
      errors,
      input: errors.length ? null : { employeeNumber, amount, currency, effectiveFrom, effectiveTo, reason },
      display: {
        employeeNumber,
        employeeName: employee ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(" ") : "",
        amount: Number.isFinite(amount) ? amount : amountRaw,
        currency,
        effectiveFrom,
        effectiveTo,
      },
    };
  });
}

router.post("/salary-rates/bulk/preview", requirePermission("payroll.manage"), upload.single("file"), async (req, res) => {
  try {
    if (!req.file?.buffer) throw payroll.operationalError("IMPORT_FILE_REQUIRED", "Select an Excel file to validate.");
    const rows = await prepareSalaryWorkbook(req.auth.organizationId, req.file.buffer);
    return res.json({
      status: "success",
      data: {
        rows,
        totalRows: rows.length,
        validRows: rows.filter((row) => row.valid).length,
        invalidRows: rows.filter((row) => !row.valid).length,
      },
    });
  } catch (error) {
    return sendError(res, error, "Unable to validate salary rates workbook.");
  }
});

router.post("/salary-rates/bulk/import", requirePermission("payroll.manage"), upload.single("file"), async (req, res) => {
  try {
    if (!req.file?.buffer) throw payroll.operationalError("IMPORT_FILE_REQUIRED", "Select an Excel file to import.");
    const rows = await prepareSalaryWorkbook(req.auth.organizationId, req.file.buffer);
    const results = [];
    for (const row of rows) {
      if (!row.valid) {
        results.push({ rowNumber: row.rowNumber, success: false, employee: row.display, errors: row.errors });
        continue;
      }
      try {
        const created = await payroll.saveSalaryRate({
          organizationId: req.auth.organizationId,
          actorUserId: req.auth.userId,
          input: row.input,
        });
        results.push({ rowNumber: row.rowNumber, success: true, employee: created, errors: [] });
      } catch (error) {
        results.push({ rowNumber: row.rowNumber, success: false, employee: row.display, errors: [error.message || "Unable to save salary rate."] });
      }
    }
    return res.status(207).json({
      status: "success",
      message: "Salary rate import completed with row-level results.",
      data: {
        results,
        created: results.filter((row) => row.success).length,
        failed: results.filter((row) => !row.success).length,
        total: results.length,
      },
    });
  } catch (error) {
    return sendError(res, error, "Unable to import salary rates.");
  }
});

for (const [path, kind] of [["allowances", "ALLOWANCE"], ["deductions", "DEDUCTION"]]) {
  router.get(`/${path}`, requirePermission("payroll.view"), async (req, res) => {
    try {
      return res.json({ status: "success", data: await payroll.listComponents({ organizationId: req.auth.organizationId, kind }) });
    } catch (error) {
      return sendError(res, error, `Unable to load ${path}.`);
    }
  });
  router.post(`/${path}`, requirePermission("payroll.manage"), async (req, res) => {
    try {
      const data = await payroll.saveComponent({
        organizationId: req.auth.organizationId,
        actorUserId: req.auth.userId,
        kind,
        input: req.body || {},
      });
      return res.status(201).json({ status: "success", data });
    } catch (error) {
      return sendError(res, error, `Unable to save ${kind.toLowerCase()}.`);
    }
  });
}

router.patch("/components/:id/status", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await payroll.updateComponentStatus({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      componentId: req.params.id,
      status: req.body?.status,
      reason: req.body?.reason,
    });
    return res.json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to update payroll component.");
  }
});

// Employee-level entries only. Payroll processing, catalogue changes and cancellations
// continue to use their existing management gates.
function requirePayrollInputEntry(req, res, next) {
  if (req.auth?.permissions?.includes("payroll.manage") || !isBranchHr(req)) {
    return requirePermission("payroll.manage")(req, res, next);
  }
  return requirePermission("payroll.view")(req, res, () => {
    const { activeLocationId, availableLocations = [], locationScope } = req.auth;
    const assigned = availableLocations.map(location => location.id).filter(Boolean);
    if (activeLocationId ? !assigned.includes(activeLocationId) : locationScope === "ALL_LOCATIONS" || assigned.length !== 1) {
      return res.status(403).json({status:"error", message:"Select an assigned branch before recording payroll inputs."});
    }
    req.branchInputLocation = activeLocationId || assigned[0];
    return next();
  });
}

async function assertExistingInputScope(req, plan) {
  if (!req.branchInputLocation) return;
  const rows = await prisma.$queryRawUnsafe(
    plan
      ? 'SELECT "employeeId" FROM payroll_deduction_plans WHERE "organizationId"=$1 AND id=$2'
      : 'SELECT "employeeId" FROM payroll_variable_inputs WHERE "organizationId"=$1 AND id=$2',
    req.auth.organizationId, req.params.id
  );
  const employee = rows[0] && await prisma.employee.findFirst({
    where:{organizationId:req.auth.organizationId, id:rows[0].employeeId, locationId:req.branchInputLocation},
    select:{id:true}
  });
  if (!employee) throw payroll.operationalError("PAYROLL_INPUT_SCOPE_DENIED", "Select a payroll input in your assigned branch.", 403);
}

async function assertPayrollInputEmployeeScope(req, employeeNumber) {
  const normalized = String(employeeNumber || "").trim().toUpperCase();
  if (!normalized) throw payroll.operationalError("EMPLOYEE_REQUIRED", "Employee Number is required.");
  const employee = await prisma.employee.findFirst({
    where: { organizationId: req.auth.organizationId, employeeNumber: normalized },
    select: { id: true, employeeNumber: true, locationId: true },
  });
  if (!employee) throw payroll.operationalError("EMPLOYEE_NOT_FOUND", `Employee ${normalized} was not found.`, 404);
  if (req.auth?.activeLocationId && employee.locationId !== req.auth.activeLocationId) {
    throw payroll.operationalError("PAYROLL_INPUT_ACTIVE_BRANCH_MISMATCH", "The selected employee does not belong to the active branch.", 403);
  }
  if (req.auth?.locationScope !== "ALL_LOCATIONS") {
    const allowed = new Set((req.auth?.availableLocations || []).map((location) => location.id).filter(Boolean));
    if (!employee.locationId || !allowed.has(employee.locationId)) {
      throw payroll.operationalError("PAYROLL_INPUT_LOCATION_ACCESS_DENIED", "The selected employee is outside your assigned branch/location scope.", 403);
    }
  }
  return employee;
}

router.get("/variable-components", requirePermission("payroll.view"), async (req, res) => {
  try {
    const data = await variablePayroll.listVariableComponents({
      organizationId: req.auth.organizationId,
      kind: req.query?.kind,
    });
    return res.json({ status: "success", data, canManage: req.auth.permissions?.includes("payroll.manage") === true });
  } catch (error) {
    return sendError(res, error, "Unable to load variable payroll component catalogue.");
  }
});

router.post("/variable-components", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await variablePayroll.createVariableComponent({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      kind: req.body?.kind,
      input: req.body || {},
    });
    return res.status(201).json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to create payroll component.");
  }
});

// Branch context is resolved by authenticated middleware, never by query parameters.
async function filterPayrollEmployeeRows(req, rows) {
  const auth = req.auth;
  if (!auth.activeLocationId && auth.locationScope === "ALL_LOCATIONS") return rows;
  const allowed = (auth.availableLocations || []).map(location => location.id);
  const locationIds = auth.activeLocationId
    ? allowed.includes(auth.activeLocationId) ? [auth.activeLocationId] : []
    : allowed;
  const employees = await prisma.employee.findMany({
    where: { organizationId: auth.organizationId, locationId: { in: locationIds } },
    select: { employeeNumber: true },
  });
  const numbers = new Set(employees.map(employee => employee.employeeNumber));
  return rows.filter(row => numbers.has(row.employeeNumber));
}

router.get("/variable-inputs", requirePermission("payroll.view"), async (req, res) => {
  try {
    const data = await variablePayroll.listVariableInputs({
      organizationId: req.auth.organizationId,
      kind: req.query?.kind || null,
    });
    return res.json({ status: "success", data: await filterPayrollEmployeeRows(req, data) });
  } catch (error) {
    return sendError(res, error, "Unable to load variable payroll inputs.");
  }
});

router.post("/variable-inputs", requirePayrollInputEntry, async (req, res) => {
  try {
    await assertPayrollInputEmployeeScope(req, req.body?.employeeNumber);
    const data = await variablePayroll.createVariableInput({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      input: req.body || {},
    });
    const freshness = await markDraftRunsRecalculationRequired({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      reason: `${req.body?.componentCode || "Variable payroll input"} changed for ${req.body?.employeeNumber || "employee"}; draft payroll must be recalculated.`,
    });
    return res.status(201).json({
      status: "success",
      message: "Payroll input saved. Any existing draft payroll is marked for recalculation.",
      data: { input: data, payrollDraftFreshness: freshness },
    });
  } catch (error) {
    return sendError(res, error, "Unable to save payroll input.");
  }
});

router.patch("/variable-inputs/:id", requirePayrollInputEntry, async (req, res) => {
  try {
    await assertExistingInputScope(req, false);
    if (req.body?.employeeNumber) await assertPayrollInputEmployeeScope(req, req.body.employeeNumber);
    const data = await variablePayroll.updateVariableInput({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      inputId: req.params.id,
      input: req.body || {},
    });
    const freshness = await markDraftRunsRecalculationRequired({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      reason: `Payroll input ${req.params.id} was corrected; affected draft payroll must be recalculated.`,
    });
    return res.json({
      status: "success",
      message: "Payroll input corrected. Any affected draft payroll is marked for recalculation.",
      data: { input: data, payrollDraftFreshness: freshness },
    });
  } catch (error) {
    return sendError(res, error, "Unable to correct payroll input.");
  }
});


router.delete("/variable-inputs/:id", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await variablePayroll.cancelVariableInput({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      inputId: req.params.id,
      reason: req.body?.reason,
    });
    const freshness = await markDraftRunsRecalculationRequired({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      reason: `Payroll input ${req.params.id} was deleted; affected draft payroll must be recalculated.`,
    });
    return res.json({
      status: "success",
      message: "Payroll input deleted and retained in audit history. Any affected draft payroll is marked for recalculation.",
      data: { input: data, payrollDraftFreshness: freshness },
    });
  } catch (error) {
    return sendError(res, error, "Unable to delete payroll input.");
  }
});

router.get("/deduction-plans", requirePermission("payroll.view"), async (req, res) => {
  try {
    const data = await variablePayroll.listDeductionPlans({ organizationId: req.auth.organizationId });
    return res.json({ status: "success", data: await filterPayrollEmployeeRows(req, data) });
  } catch (error) {
    return sendError(res, error, "Unable to load recurring deduction schedules.");
  }
});

router.post("/deduction-plans", requirePayrollInputEntry, async (req, res) => {
  try {
    await assertPayrollInputEmployeeScope(req, req.body?.employeeNumber);
    const data = await variablePayroll.createDeductionPlan({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      input: req.body || {},
    });
    const freshness = await markDraftRunsRecalculationRequired({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      reason: `Recurring deduction ${req.body?.componentCode || ""} was scheduled for ${req.body?.employeeNumber || "employee"}; affected draft payroll must be recalculated.`,
    });
    return res.status(201).json({
      status: "success",
      message: "Recurring deduction schedule created. It will stop automatically after the final mapped payroll month.",
      data: { plan: data, payrollDraftFreshness: freshness },
    });
  } catch (error) {
    return sendError(res, error, "Unable to create recurring deduction schedule.");
  }
});

router.patch("/deduction-plans/:id", requirePayrollInputEntry, async (req, res) => {
  try {
    await assertExistingInputScope(req, true);
    if (req.body?.employeeNumber) await assertPayrollInputEmployeeScope(req, req.body.employeeNumber);
    const data = await variablePayroll.updateDeductionPlan({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      planId: req.params.id,
      input: req.body || {},
    });
    const freshness = await markDraftRunsRecalculationRequired({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      reason: `Recurring deduction plan ${req.params.id} was corrected; affected draft payroll must be recalculated.`,
    });
    return res.json({
      status: "success",
      message: "Recurring deduction corrected. Any affected draft payroll is marked for recalculation.",
      data: { plan: data, payrollDraftFreshness: freshness },
    });
  } catch (error) {
    return sendError(res, error, "Unable to correct recurring deduction.");
  }
});


router.delete("/deduction-plans/:id", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await variablePayroll.cancelDeductionPlan({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      planId: req.params.id,
      reason: req.body?.reason,
    });
    const freshness = await markDraftRunsRecalculationRequired({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      reason: `Recurring deduction plan ${req.params.id} was deleted; affected draft payroll must be recalculated.`,
    });
    return res.json({
      status: "success",
      message: "Recurring deduction plan deleted and retained in audit history. Any affected draft payroll is marked for recalculation.",
      data: { plan: data, payrollDraftFreshness: freshness },
    });
  } catch (error) {
    return sendError(res, error, "Unable to delete recurring deduction.");
  }
});


router.get("/variable-inputs/template", requirePayrollInputEntry, async (req, res) => {
  try {
    const kind = String(req.query?.kind || "ALLOWANCE").trim().toUpperCase();
    if (!["ALLOWANCE", "DEDUCTION"].includes(kind)) throw payroll.operationalError("INVALID_COMPONENT_KIND", "Template kind must be ALLOWANCE or DEDUCTION.");
    const [employees, components, periods] = await Promise.all([
      prisma.employee.findMany({
        where: employeeTemplateScope(req.auth),
        select: { employeeNumber: true, firstName: true, middleName: true, lastName: true, location: { select: { name: true } } },
        orderBy: { employeeNumber: "asc" },
      }),
      variablePayroll.listVariableComponents({ organizationId: req.auth.organizationId, kind }),
      payroll.listPeriods({ organizationId: req.auth.organizationId }),
    ]);
    const requestedPeriod = String(req.query?.payrollPeriodId || "").trim();
    const period = requestedPeriod ? periods.find(period => period.id === requestedPeriod) : null;
    if (requestedPeriod && (!period || period.status === "CLOSED")) throw payroll.operationalError("INVALID_PAYROLL_PERIOD", "Select an available payroll period for the template.");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Disposition", `attachment; filename="CHRiS_${kind === "DEDUCTION" ? "Deductions" : "Allowances"}_Bulk_Input_Template.xlsx"`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return res.send(variableInputTemplateBuffer({ kind, employees, components, periods, payrollPeriodCode: period?.code || "" }));
  } catch (error) {
    return sendError(res, error, "Unable to generate payroll input template.");
  }
});

function parseMoneyCell(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(number) ? number : NaN;
}

async function prepareVariableInputWorkbook(req, buffer, requestedKind) {
  const kind = String(requestedKind || "").trim().toUpperCase();
  if (!["ALLOWANCE", "DEDUCTION"].includes(kind)) throw payroll.operationalError("INVALID_COMPONENT_KIND", "Bulk upload kind must be ALLOWANCE or DEDUCTION.");
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const sheetName = workbook.SheetNames.find((name) => String(name).trim().toLowerCase() === "payroll inputs") || workbook.SheetNames[0];
  if (!sheetName) throw payroll.operationalError("EMPTY_WORKBOOK", "The workbook does not contain a worksheet.");
  const sourceRows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: "", raw: false });
  const [components, periods, employees] = await Promise.all([
    variablePayroll.listVariableComponents({ organizationId: req.auth.organizationId, kind }),
    payroll.listPeriods({ organizationId: req.auth.organizationId }),
    prisma.employee.findMany({
      where: { organizationId: req.auth.organizationId, ...(req.branchInputLocation ? {locationId:req.branchInputLocation} : {}) },
      select: { employeeNumber: true, firstName: true, middleName: true, lastName: true, locationId: true },
    }),
  ]);
  const componentMap = new Map(components.map((row) => [String(row.code).toUpperCase(), row]));
  const periodMap = new Map();
  for (const period of periods) {
    periodMap.set(String(period.id), period);
    periodMap.set(String(period.code).toUpperCase(), period);
    const startMonth = String(period.periodStart || "").slice(0, 7);
    if (startMonth) periodMap.set(startMonth.toUpperCase(), period);
  }
  const employeeMap = new Map(employees.map((row) => [String(row.employeeNumber).toUpperCase(), row]));
  const allowedLocations = new Set((req.auth?.availableLocations || []).map((location) => location.id).filter(Boolean));

  const enteredRows = sourceRows.map((row, index) => ({ row, rowNumber: Number.isInteger(row.__rowNum__) ? row.__rowNum__ + 1 : index + 2 })).filter(({ row }) => hasPayrollEntry(row));
  if (!enteredRows.length) throw payroll.operationalError("EMPTY_PAYROLL_INPUTS", "Complete a component and its amount or quantity for at least one employee before validating.");
  return enteredRows.map(({ row, rowNumber }) => {
    const employeeNumber = getCell(row, ["Employee No", "Employee Number", "Employee ID"]).toUpperCase();
    const suppliedEmployeeName = getCell(row, ["Employee Name", "Full Name"]);
    const rowKind = (getCell(row, ["Kind"]) || kind).toUpperCase();
    const componentCode = getCell(row, ["Component Code", "Code"]).toUpperCase();
    const frequency = (getCell(row, ["Frequency"]) || "ONE_TIME").toUpperCase().replace(/[ -]+/g, "_");
    const payrollPeriodRaw = getCell(row, ["Payroll Period", "Period"]);
    const referencePeriodRaw = getCell(row, ["Reference Payroll Period", "Reference Period"]);
    const startPeriodRaw = getCell(row, ["Start Payroll Period", "Start Period"]) || payrollPeriodRaw;
    const amount = parseMoneyCell(getCell(row, ["Amount"]));
    const quantity = parseMoneyCell(getCell(row, ["Quantity", "Days", "Hours"]));
    const totalAmount = parseMoneyCell(getCell(row, ["Total Amount", "Total Deduction"]));
    const scheduleMethodRaw = (getCell(row, ["Schedule By", "Schedule Method"]) || "INSTALLMENT_COUNT").toUpperCase().replace(/[ -]+/g, "_");
    const scheduleMethod = scheduleMethodRaw === "AMOUNT_PER_INSTALLMENT" ? "INSTALLMENT_AMOUNT" : scheduleMethodRaw;
    const installmentCountRaw = parseMoneyCell(getCell(row, ["Number of Installments", "Installments"]));
    const installmentAmount = parseMoneyCell(getCell(row, ["Installment Amount", "Amount Per Installment"]));
    const reference = getCell(row, ["Reference", "External Reference"]);
    const remarks = getCell(row, ["Remarks", "Notes"]);
    const employee = employeeMap.get(employeeNumber);
    const component = componentMap.get(componentCode);
    const payrollPeriod = periodMap.get(String(payrollPeriodRaw).toUpperCase());
    const referencePayrollPeriod = referencePeriodRaw ? periodMap.get(String(referencePeriodRaw).toUpperCase()) : null;
    const startPayrollPeriod = periodMap.get(String(startPeriodRaw).toUpperCase());
    const errors = [];

    if (!employee) errors.push("Employee Number was not found.");
    if (employee && suppliedEmployeeName && normalizeName(suppliedEmployeeName) !== normalizeName(templateEmployeeName(employee))) errors.push("Employee Name does not match Employee No. Download a fresh template or correct the employee identity.");
    if (employee && req.auth?.activeLocationId && employee.locationId !== req.auth.activeLocationId) errors.push("Employee is outside the active branch.");
    if (employee && req.auth?.locationScope !== "ALL_LOCATIONS" && (!employee.locationId || !allowedLocations.has(employee.locationId))) errors.push("Employee is outside your assigned branch/location scope.");
    if (rowKind !== kind) errors.push(`Kind must be ${kind}.`);
    if (!component) errors.push("Component Code was not found in the active catalogue.");
    if (!["ONE_TIME", "RECURRING"].includes(frequency)) errors.push("Frequency must be ONE_TIME or RECURRING.");
    if (kind === "ALLOWANCE" && frequency === "RECURRING") errors.push("Allowance bulk inputs are payroll-period entries; use ONE_TIME.");
    if (frequency === "ONE_TIME") {
      if (!payrollPeriod) errors.push("Payroll Period was not found.");
      if (component?.calculationType === "ENTERED_AMOUNT" && !(amount > 0)) errors.push("Amount must be greater than zero.");
      if (component && component.calculationType !== "ENTERED_AMOUNT" && !(quantity > 0)) errors.push("Quantity must be greater than zero.");
    } else {
      if (!startPayrollPeriod) errors.push("Start Payroll Period was not found.");
      if (component && component.installmentEligible !== true) errors.push("Selected deduction is not configured for installments.");
      if (!(totalAmount > 0)) errors.push("Total Amount must be greater than zero.");
      if (!["INSTALLMENT_COUNT", "INSTALLMENT_AMOUNT"].includes(scheduleMethod)) errors.push("Schedule By must be INSTALLMENT_COUNT or INSTALLMENT_AMOUNT.");
      if (scheduleMethod === "INSTALLMENT_COUNT" && !(Number.isInteger(installmentCountRaw) && installmentCountRaw > 0)) errors.push("Number of Installments must be a positive whole number.");
      if (scheduleMethod === "INSTALLMENT_AMOUNT" && !(installmentAmount > 0)) errors.push("Installment Amount must be greater than zero.");
    }
    if (referencePeriodRaw && !referencePayrollPeriod) errors.push("Reference Payroll Period was not found.");

    let schedulePreview = null;
    if (!errors.length && frequency === "RECURRING") {
      const start = new Date(`${String(startPayrollPeriod.periodStart).slice(0, 10)}T00:00:00.000Z`);
      schedulePreview = variablePayroll.buildInstallmentSchedule({
        totalAmount,
        scheduleMethod,
        installmentCount: installmentCountRaw,
        installmentAmount,
        startYear: start.getUTCFullYear(),
        startMonth: start.getUTCMonth() + 1,
      });
    }

    const input = errors.length ? null : frequency === "RECURRING"
      ? {
          employeeNumber,
          componentCode,
          totalAmount,
          scheduleMethod,
          installmentCount: installmentCountRaw,
          installmentAmount,
          startPayrollPeriodId: startPayrollPeriod.id,
          reference,
          remarks,
        }
      : {
          employeeNumber,
          kind,
          componentCode,
          payrollPeriodId: payrollPeriod.id,
          amount,
          quantity,
          referencePayrollPeriodId: referencePayrollPeriod?.id || null,
          reference,
          remarks,
        };
    return {
      rowNumber,
      valid: errors.length === 0,
      errors,
      input,
      frequency,
      display: {
        employeeNumber,
        employeeName: employee ? [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(" ") : "",
        componentCode,
        componentName: component?.name || "",
        payrollPeriod: payrollPeriod?.code || payrollPeriodRaw,
        startPayrollPeriod: startPayrollPeriod?.code || startPeriodRaw,
        amount,
        quantity,
        totalAmount,
        schedule: schedulePreview?.schedule || [],
      },
    };
  });
}

router.post("/variable-inputs/bulk/preview", requirePayrollInputEntry, upload.single("file"), async (req, res) => {
  try {
    if (!req.file?.buffer) throw payroll.operationalError("IMPORT_FILE_REQUIRED", "Select an Excel file to validate.");
    const rows = await prepareVariableInputWorkbook(req, req.file.buffer, req.query?.kind);
    return res.json({
      status: "success",
      data: {
        rows,
        totalRows: rows.length,
        validRows: rows.filter((row) => row.valid).length,
        invalidRows: rows.filter((row) => !row.valid).length,
      },
    });
  } catch (error) {
    return sendError(res, error, "Unable to validate payroll-input workbook.");
  }
});

router.post("/variable-inputs/bulk/import", requirePayrollInputEntry, upload.single("file"), async (req, res) => {
  try {
    if (!req.file?.buffer) throw payroll.operationalError("IMPORT_FILE_REQUIRED", "Select an Excel file to import.");
    const rows = await prepareVariableInputWorkbook(req, req.file.buffer, req.query?.kind);
    const results = [];
    for (const row of rows) {
      if (!row.valid) {
        results.push({ rowNumber: row.rowNumber, success: false, input: row.display, errors: row.errors });
        continue;
      }
      try {
        const created = row.frequency === "RECURRING"
          ? await variablePayroll.createDeductionPlan({
              organizationId: req.auth.organizationId,
              actorUserId: req.auth.userId,
              input: row.input,
              source: "BULK_IMPORT",
            })
          : await variablePayroll.createVariableInput({
              organizationId: req.auth.organizationId,
              actorUserId: req.auth.userId,
              input: row.input,
              source: "BULK_IMPORT",
            });
        results.push({ rowNumber: row.rowNumber, success: true, input: created, errors: [] });
      } catch (error) {
        results.push({ rowNumber: row.rowNumber, success: false, input: row.display, errors: [error.message || "Unable to import row."] });
      }
    }
    const created = results.filter((row) => row.success).length;
    let freshness = null;
    if (created) {
      freshness = await markDraftRunsRecalculationRequired({
        organizationId: req.auth.organizationId,
        actorUserId: req.auth.userId,
        reason: `${created} payroll allowance/deduction input(s) were imported; affected draft payroll must be recalculated.`,
      });
    }
    return res.status(207).json({
      status: "success",
      message: "Payroll input import completed with row-level results.",
      data: {
        results,
        created,
        failed: results.filter((row) => !row.success).length,
        total: results.length,
        payrollDraftFreshness: freshness,
      },
    });
  } catch (error) {
    return sendError(res, error, "Unable to import payroll inputs.");
  }
});

router.get("/salary-advances", requirePermission("payroll.view"), async (req, res) => {
  try {
    return res.json({ status: "success", data: await payroll.listSalaryAdvances({ organizationId: req.auth.organizationId }) });
  } catch (error) {
    return sendError(res, error, "Unable to load salary advances.");
  }
});

router.post("/salary-advances", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await payroll.createSalaryAdvance({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      input: req.body || {},
    });
    return res.status(201).json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to create salary advance.");
  }
});

router.patch("/salary-advances/:id/status", requirePermission("payroll.manage"), async (req, res) => {
  try {
    const data = await payroll.updateSalaryAdvanceStatus({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      advanceId: req.params.id,
      status: req.body?.status,
      reason: req.body?.reason,
    });
    return res.json({ status: "success", data });
  } catch (error) {
    return sendError(res, error, "Unable to update salary advance.");
  }
});

router.get("/paid-leave", requirePermission("payroll.view"), async (req, res) => {
  try {
    return res.json({
      status: "success",
      data: await payroll.listPaidLeave({ organizationId: req.auth.organizationId, periodId: req.query?.periodId || null }),
    });
  } catch (error) {
    return sendError(res, error, "Unable to load paid leave payroll inputs.");
  }
});

// Read-only, period-specific reconciliation: authoritative Employee + Salary
// Rate versus payroll snapshot. Never creates payroll lines or pay instructions.
router.get("/coverage/employee", requirePermission("payroll.view"), async (req,res) => {
  try {
    if (!isZermatt(req)) return res.status(404).json({status:"error",message:"Zermatt payroll reconciliation only."});
    const employeeNumber=String(req.query.employeeNumber || "").trim().toUpperCase();
    const periodId=String(req.query.periodId || "").trim();
    if(!/^ZLL[0-9]{6}$/.test(employeeNumber) || !periodId) {
      return res.status(400).json({status:"error",message:"Valid Zermatt employee number and payroll period are required."});
    }
    const employee=await prisma.employee.findFirst({
      where:{organizationId:req.auth.organizationId,employeeNumber},
      select:{
        id:true,employeeNumber:true,firstName:true,middleName:true,lastName:true,status:true,
        employmentType:true,costCentreId:true,locationId:true,hireDate:true,exitDate:true,
        location:{select:{name:true}},
      },
    });
    if(!employee) return res.status(404).json({status:"error",message:"Employee not found in Zermatt."});
    const authorized=(req.auth.availableLocations || []).map(x=>x.id);
    if(req.auth.locationScope!=="ALL_LOCATIONS" && (!employee.locationId || !authorized.includes(employee.locationId))) {
      return res.status(403).json({status:"error",message:"Employee is outside your authorized payroll branch."});
    }
    if(req.auth.activeLocationId && employee.locationId!==req.auth.activeLocationId) {
      return res.status(403).json({status:"error",message:"Select the employee's assigned payroll branch."});
    }
    const periods=await prisma.$queryRawUnsafe(
      `SELECT id,code,"periodStart","periodEnd",status FROM public.payroll_periods
       WHERE "organizationId"=$1 AND id=$2 LIMIT 1`,req.auth.organizationId,periodId);
    const period=periods[0];
    if(!period)return res.status(404).json({status:"error",message:"Payroll period not found."});
    const start=new Date(period.periodStart),end=new Date(period.periodEnd);
    const [deactivation] = await prisma.$queryRawUnsafe(
      "SELECT * FROM chris_monthly_payroll_deactivation($1, $2, $3::date, $4::date)",
      req.auth.organizationId, employee.id, period.periodStart, period.periodEnd
    );
    const rates=await prisma.$queryRawUnsafe(
      `SELECT id,amount,"fullMonthlyGross","effectiveFrom","effectiveTo",status
       FROM public.payroll_salary_rates WHERE "organizationId"=$1 AND "employeeId"=$2
       ORDER BY "effectiveFrom" DESC LIMIT 25`,req.auth.organizationId,employee.id);
    const validRate=rates.find(r=>r.status==="ACTIVE" && new Date(r.effectiveFrom)<=end && (!r.effectiveTo || new Date(r.effectiveTo)>=start));
    const runs=await prisma.$queryRawUnsafe(
      `SELECT r.id,r.status,r."employeeCount",r."updatedAt" FROM public.payroll_runs r
       WHERE r."organizationId"=$1 AND r."periodId"=$2 ORDER BY r."updatedAt" DESC LIMIT 10`,
      req.auth.organizationId,periodId);
    const runLines=runs.length?await prisma.$queryRawUnsafe(
      `SELECT "runId","baseSalary","grossPay" FROM public.payroll_run_lines
       WHERE "organizationId"=$1 AND "employeeId"=$2 AND "runId" = ANY($3::text[])`,
      req.auth.organizationId,employee.id,runs.map(r=>r.id)): [];
    const presentIds=new Set(runLines.map(line=>line.runId));
    const activeStates=["ACTIVE","PROBATION","LEAVE","SUSPENDED"];
    const blockers=[];
    if(!activeStates.includes(employee.status) && !(employee.status === "INACTIVE" && deactivation?.permits_inclusion))blockers.push("EMPLOYMENT_STATUS_NOT_PAYROLL_CURRENT");
    if(employee.hireDate && new Date(employee.hireDate)>end)blockers.push("HIRE_DATE_AFTER_PERIOD_END");
    if(deactivation?.has_deactivation && !deactivation.permits_inclusion)blockers.push("DEACTIVATION_EVENT_IN_PERIOD");
    if(!employee.employmentType)blockers.push("EMPLOYMENT_TYPE_MISSING");
    if(!employee.costCentreId)blockers.push("COST_CENTRE_MISSING");
    if(!validRate)blockers.push("NO_SALARY_RATE_EFFECTIVE_IN_PERIOD");
    const currentRun=runs[0]||null;
    const inCurrentRun=Boolean(currentRun && presentIds.has(currentRun.id));
    const status=blockers.length?"AUTHORITY_OR_ELIGIBILITY_BLOCKED"
      :!currentRun?"NO_PAYROLL_RUN"
      :inCurrentRun?"PRESENT_IN_PAYROLL"
      :["DRAFT","REJECTED"].includes(currentRun.status)?"DRAFT_RECALCULATION_REQUIRED"
      :"APPROVED_OR_SUBMITTED_RUN_MISSING_EMPLOYEE";
    return res.json({status:"success",data:{
      employeeNumber:employee.employeeNumber,
      employeeName:[employee.firstName,employee.middleName,employee.lastName].filter(Boolean).join(" "),
      branch:employee.location?.name||"Unassigned",employmentStatus:employee.status,
      hireDate:employee.hireDate,periodCode:period.code,periodStart:period.periodStart,periodEnd:period.periodEnd,
      eligibleByCurrentRules:!blockers.length,blockers,
      salaryRate:validRate?{effectiveFrom:validRate.effectiveFrom,effectiveTo:validRate.effectiveTo,
        endMonthGross:Number(validRate.amount),fullMonthlyGross:validRate.fullMonthlyGross==null?null:Number(validRate.fullMonthlyGross)}:null,
      salaryRateHistory:rates.map(r=>({status:r.status,effectiveFrom:r.effectiveFrom,effectiveTo:r.effectiveTo})),
      run:currentRun?{id:currentRun.id,status:currentRun.status,employeeCount:currentRun.employeeCount,included:inCurrentRun}:null,
      status, action:status==="DRAFT_RECALCULATION_REQUIRED"?"RECALCULATE_DRAFT"
        :status==="APPROVED_OR_SUBMITTED_RUN_MISSING_EMPLOYEE"?"REOPEN_THROUGH_APPROVAL_WORKFLOW"
        :status==="AUTHORITY_OR_ELIGIBILITY_BLOCKED"?"CORRECT_EMPLOYEE_AUTHORITY":"NONE",
    }});
  }catch(error){console.error("Payroll employee coverage:",error);return res.status(500).json({status:"error",message:"Unable to reconcile employee payroll coverage."});}
});

router.get("/runs", requirePermission("payroll.view"), async (req, res) => {
  try {
    return res.json({ status: "success", data: await payroll.listRuns({ organizationId: req.auth.organizationId }) });
  } catch (error) {
    return sendError(res, error, "Unable to load payroll runs.");
  }
});

// An external payment is recorded separately from CHRiS payroll approval and exports.
// This audit event is a payment-status record, never a bank instruction or salary recalculation.
router.get("/runs/manual-payment-status", requirePermission("payroll.view"), async (req, res) => {
  try {
    const records = await prisma.organizationAudit.findMany({
      where: { organizationId: req.auth.organizationId, entityType: "PayrollRun", action: "PAYROLL_MANUAL_PAYMENT_CONFIRMED" },
      select: { entityId: true, newValue: true, createdAt: true, actorUserId: true },
      orderBy: { createdAt: "desc" },
    });
    return res.json({
      status: "success",
      data: {
        canConfirm: isZermatt(req) && isChiefAccountant(req),
        records: Object.fromEntries(records.map(event => [event.entityId, {
          ...event.newValue,
          recordedAt: event.createdAt,
          recordedByUserId: event.actorUserId,
        }])),
      },
    });
  } catch (error) {
    return sendError(res, error, "Unable to load manual payroll payment statuses.");
  }
});

router.post("/runs/:id/confirm-manual-payment", requirePermission("payroll.view"), async (req, res) => {
  if (!isZermatt(req) || !isChiefAccountant(req)) {
    return res.status(403).json({
      status: "error", code: "PAYROLL_PAYMENT_CONFIRMATION_AUTHORITY_REQUIRED",
      message: "Only the assigned Zermatt Chief Accountant may confirm external main-payroll payment.",
    });
  }
  try {
    const paymentDate = String(req.body?.paymentDate || "").trim();
    const reference = String(req.body?.reference || "").trim();
    const paidAmount = Number(req.body?.paidAmount);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) ||
        !Number.isFinite(Date.parse(paymentDate)) ||
        new Date(paymentDate).toISOString().slice(0, 10) !== paymentDate ||
        paymentDate > new Date().toISOString().slice(0, 10)) {
      return res.status(400).json({ status: "error", message: "Enter a valid actual payment date no later than today." });
    }
    if (reference.length < 4 || reference.length > 200 ||
        !Number.isFinite(paidAmount) || paidAmount <= 0 || Math.abs(Math.round(paidAmount * 100) - paidAmount * 100) > 0.0001 ||
        req.body?.confirmActualPayment !== true) {
      return res.status(400).json({
        status: "error",
        message: "Confirm an actual completed full payment, valid amount and bank/payment batch reference.",
      });
    }
    const runs = await payroll.listRuns({ organizationId: req.auth.organizationId });
    const run = runs.find(item => item.id === req.params.id);
    if (!run) return res.status(404).json({ status: "error", message: "Payroll run not found." });
    if (run.status !== "APPROVED" || Math.round(Number(run.netPreviewTotal) * 100) !== Math.round(paidAmount * 100)) {
      return res.status(409).json({
        status: "error", message: "The approved payroll net total must match the full amount actually paid; partial or unapproved payments cannot be marked PAID.",
      });
    }
    const approval = await payrollApprovalWorkflow.get({ organizationId: req.auth.organizationId, runId: run.id });
    if (approval?.stage !== "PAYOUT_EXPORTED_LOCKED") {
      return res.status(409).json({
        status: "error", message: "The Chief Accountant must first complete the approved payout export and external approvals.",
      });
    }
    const recorded = await prisma.$transaction(async tx => {
      const rows = await tx.$queryRawUnsafe(
        'SELECT id,status FROM public.payroll_runs WHERE id=$1 AND "organizationId"=$2 FOR UPDATE',
        run.id, req.auth.organizationId
      );
      if (rows[0]?.status !== "APPROVED") throw payroll.operationalError(
        "PAYROLL_PAYMENT_APPROVAL_CHANGED", "The approved payroll state changed; refresh and review the run.", 409
      );
      const previous = await tx.organizationAudit.findFirst({
        where: { organizationId: req.auth.organizationId, entityType: "PayrollRun", entityId: run.id, action: "PAYROLL_MANUAL_PAYMENT_CONFIRMED" },
      });
      if (previous) throw payroll.operationalError(
        "PAYROLL_ALREADY_MARKED_PAID", "This payroll has already been manually confirmed as paid.", 409
      );
      const evidence = {
        paymentStatus: "PAID", paymentDate, reference, paidAmount: Math.round(paidAmount * 100) / 100,
        periodCode: run.periodCode, source: "EXTERNAL_ACCOUNTS_MANUAL_CONFIRMATION",
      };
      await tx.organizationAudit.create({
        data: {
          organizationId: req.auth.organizationId, actorUserId: req.auth.userId,
          entityType: "PayrollRun", entityId: run.id, action: "PAYROLL_MANUAL_PAYMENT_CONFIRMED",
          previousValue: { runStatus: run.status },
          newValue: evidence,
          reason: "Chief Accountant confirms the full approved payroll was actually paid outside CHRiS using the recorded bank/payment reference.",
        },
      });
      return evidence;
    }, { isolationLevel: "Serializable" });
    return res.json({
      status: "success", data: recorded,
      message: "External main payroll payment confirmed in the audit register. No bank transaction was initiated.",
    });
  } catch (error) {
    return sendError(res, error, "Unable to record manual main-payroll payment.");
  }
});

router.get("/runs/:id/lines", requirePermission("payroll.view"), async (req, res) => {
  try {
    return res.json({ status: "success", data: await payroll.listRunLines({ organizationId: req.auth.organizationId, runId: req.params.id }) });
  } catch (error) {
    return sendError(res, error, "Unable to load payroll run lines.");
  }
});

router.post("/runs/draft", requirePermission("payroll.process"), requireZermattHeadHrPayrollAuthority, async (req, res) => {
  try {
    await synchronizePayrollAuthorityFromMappings({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
    });

    const readiness = await getPayrollReadiness({
      organizationId: req.auth.organizationId,
      periodId: req.body?.periodId || null,
    });
    if (!readiness.executionEnabled) {
      const incompleteEmployees = (readiness.employees || [])
        .filter((employee) => !employee.readyForExecution)
        .slice(0, 25)
        .map((employee) => ({ employeeNumber: employee.employeeNumber, blockers: employee.blockers }));
      throw payroll.operationalError(
        "PAYROLL_EXECUTION_READINESS_INCOMPLETE",
        `${Math.max(0, Number(readiness.summary?.currentEmployees || 0) - Number(readiness.summary?.readyForExecution || 0))} current employee(s) are not ready for draft payroll execution.`,
        409,
        { employees: incompleteEmployees }
      );
    }

    const organization = await prisma.organization.findUnique({
      where: { id: req.auth.organizationId },
      select: { country: true, slug: true },
    });
    const isNigeriaPayroll = String(organization?.country || "").trim().toLowerCase() === "nigeria" || organization?.slug === "zermatt-liquor-limited";
    const data = isNigeriaPayroll
      ? await nigeriaPayroll.executeNigeriaDraftPayroll({
          organizationId: req.auth.organizationId,
          actorUserId: req.auth.userId,
          periodId: req.body?.periodId,
          freshRun: req.body?.freshRun === true,
        })
      : await payroll.executeDraftPayroll({
          organizationId: req.auth.organizationId,
          actorUserId: req.auth.userId,
          periodId: req.body?.periodId,
        });

    return res.status(201).json({
      status: "success",
      message: isNigeriaPayroll
        ? "Draft payroll calculated with the effective Nigeria PAYE/pension policy. No payment instruction has been posted."
        : "Draft payroll calculated. No payment instruction has been posted.",
      data,
    });
  } catch (error) {
    return sendError(res, error, "Unable to calculate draft payroll.");
  }
});

router.post("/runs/:id/submit", requirePermission("payroll.process"), requireZermattHeadHrPayrollAuthority, async (req, res) => {
  try {
    return res.json({
      status: "success",
      data: await payroll.submitPayrollRun({
        organizationId: req.auth.organizationId,
        actorUserId: req.auth.userId,
        runId: req.params.id,
        notes: req.body?.notes,
      }),
    });
  } catch (error) {
    return sendError(res, error, "Unable to submit payroll run.");
  }
});

router.post("/runs/:id/decision", requirePermission("payroll.manage"), requireZermattHeadHrPayrollAuthority, async (req, res) => {
  try {
    // Never let the legacy single-approver path bypass a started sequential workflow.
    if (isZermatt(req)) {
      const activeWorkflow = await payrollApprovalWorkflow.get({
        organizationId: req.auth.organizationId,
        runId: req.params.id,
      });
      if (activeWorkflow) {
        return res.status(409).json({
          status: "error",
          code: "ZERMATT_SEQUENTIAL_APPROVAL_REQUIRED",
          message: "This payroll run uses sequential approvals; legacy approval and rejection are disabled.",
        });
      }
    }
    const decision = String(req.body?.decision || "").trim().toUpperCase();
    let isNigeriaPayroll = false;
    let statutoryCompliance = null;

    if (decision === "APPROVE") {
      const organization = await prisma.organization.findUnique({
        where: { id: req.auth.organizationId },
        select: { country: true, slug: true },
      });
      isNigeriaPayroll = String(organization?.country || "").trim().toLowerCase() === "nigeria" || organization?.slug === "zermatt-liquor-limited";
      if (isNigeriaPayroll) {
        statutoryCompliance = await validateNigeriaPayrollApproval({
          organizationId: req.auth.organizationId,
          runId: req.params.id,
        });
      }
    }

    const data = await payroll.decidePayrollRun({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      runId: req.params.id,
      decision: req.body?.decision,
      statutoryReviewed: req.body?.statutoryReviewed === true,
      statutoryObligationsRequired: isNigeriaPayroll,
      statutoryCompliance,
      notes: req.body?.notes,
    });

    return res.json({
      status: "success",
      message: decision === "APPROVE" && statutoryCompliance?.withheldCount
        ? `Payroll approved. ${statutoryCompliance.withheldCount} employee(s) have statutory remittance items withheld pending completion of required statutory details.`
        : decision === "APPROVE"
          ? "Payroll approved. Statutory liabilities were confirmed for remittance processing."
          : "Payroll decision recorded.",
      data,
    });
  } catch (error) {
    return sendError(res, error, "Unable to decide payroll run.");
  }
});



function payrollObject(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try { return JSON.parse(value); } catch { return {}; }
}

function payrollSection(sectionData, ...keys) {
  const root = payrollObject(sectionData);
  for (const key of keys) {
    const value = root?.[key];
    if (value && typeof value === "object") return value;
  }
  return {};
}

function payrollComponentKey(item, prefix) {
  const code = String(item?.code || "").trim();
  const name = String(item?.name || "").trim();
  return prefix + ":" + (code || name || "OTHER").toUpperCase();
}

function payrollComponentLabel(item, prefix) {
  const code = String(item?.code || "").trim();
  const name = String(item?.name || "").trim();
  const value = [code, name].filter(Boolean).join(" — ") || "Other";
  return prefix + " · " + value;
}

function payrollPrettyLabel(value) {
  return String(value || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function payrollBranchLabel(meta = {}) {
  const code = String(meta.branchCode || "").trim().toUpperCase();
  const name = String(meta.branch || "").trim();
  const upper = name.toUpperCase();
  if (code === "HO" || code === "ABJ" || upper.includes("ABUJA") || upper.includes("HEAD OFFICE")) return "Abuja";
  if (code === "LAG" || upper.includes("LAGOS")) return "Lagos";
  if (code === "PHC" || upper.includes("PORT HARCOURT") || /(^|\s)PHC(\s|$)/.test(upper)) return "Port Harcourt";
  return name || code || "Unassigned";
}

function payrollBranchRank(branch) {
  const value = String(branch || "").toUpperCase();
  if (value === "ABUJA") return 0;
  if (value === "LAGOS") return 1;
  if (value === "PHC" || value === "PORT HARCOURT") return 2;
  return 3;
}

function payrollSheetName(value, used) {
  const base = String(value || "Branch")
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 27) || "Branch";
  let candidate = base;
  let index = 2;
  while (used.has(candidate)) candidate = (base.slice(0, 24) + " " + index++).slice(0, 31);
  used.add(candidate);
  return candidate;
}

function payrollWorkbookModel(lines, employeeMeta, incidents = []) {
  const structureKeys = new Set();
  const allowanceLabels = new Map();
  const deductionLabels = new Map();

  for (const line of lines) {
    const details = line.details || {};
    for (const key of Object.keys(details.salaryStructure || {})) {
      if (String(key).toLowerCase() !== "basic") structureKeys.add(key);
    }
    const allowanceItems = details.allowanceItems || details.customAllowances || [];
    const deductionItems = details.deductionItems || details.customDeductions || [];
    for (const item of allowanceItems) {
      allowanceLabels.set(payrollComponentKey(item, "ALW"), payrollComponentLabel(item, "Allowance"));
    }
    for (const item of deductionItems) {
      deductionLabels.set(payrollComponentKey(item, "DED"), payrollComponentLabel(item, "Deduction"));
    }
  }

  const structuredColumns = [...structureKeys].sort().map((key) => ({ key, label: payrollPrettyLabel(key) }));
  const allowanceColumns = [...allowanceLabels.entries()].sort((a,b) => a[1].localeCompare(b[1])).map(([key,label]) => ({ key,label }));
  const deductionColumns = [...deductionLabels.entries()].sort((a,b) => a[1].localeCompare(b[1])).map(([key,label]) => ({ key,label }));

  const headers = [
    "Employee No", "Employee Name", "Designation", "Employment Type",
    "Department", "Branch",
    "PFA", "Pension PIN", "TIN", "PAYE State",
    "Basic",
    ...structuredColumns.map((item) => item.label),
    ...allowanceColumns.map((item) => item.label),
    "Total Allowances", "Gross Pay",
    "PAYE", "Employee Pension", "Employer Pension", "Total Pension", "NHF",
    "NSITF Employer", "ITF Employer",
    ...deductionColumns.map((item) => item.label),
    "Payroll Deductions", "Salary Advance", "Loan Recovery", "Leave Allowance", "Net Pay", "Account Number",
    "Expected Days", "Worked Days", "Days Difference", "Payroll Notes",
  ];

  const rows = lines.map((line) => {
    const details = line.details || {};
    const statutory = details.statutory || {};
    const structure = details.salaryStructure || {};
    const meta = employeeMeta.get(line.employeeId) || {};
    const snapshot = details.organizationSnapshot || {};
    const dimensionMeta = {
      designation:
        snapshot.designationName ||
        meta.designation ||
        "",
      employmentType:
        snapshot.employmentType ||
        meta.employmentType ||
        "",
      department:
        snapshot.departmentName ||
        meta.department ||
        "Unassigned",
      departmentCode:
        snapshot.departmentCode ||
        meta.departmentCode ||
        "",
      costCentre:
        snapshot.costCentreName ||
        meta.costCentre ||
        "Unassigned",
      costCentreCode:
        snapshot.costCentreCode ||
        meta.costCentreCode ||
        "",
      branch:
        snapshot.locationName ||
        meta.branch ||
        "Unassigned",
      branchCode:
        snapshot.locationCode ||
        meta.branchCode ||
        "",
    };
    const allowanceItems = details.allowanceItems || details.customAllowances || [];
    const deductionItems = details.deductionItems || details.customDeductions || [];
    const allowanceValues = new Map(allowanceItems.map((item) => [payrollComponentKey(item, "ALW"), Number(item.value ?? item.amount ?? 0)]));
    const deductionValues = new Map(deductionItems.map((item) => [payrollComponentKey(item, "DED"), Number(item.value ?? item.amount ?? 0)]));
    const employeePension = Number(statutory.employeePension || 0);
    const employerPension = Number(statutory.employerPension || 0);

    return {
      employeeId: line.employeeId,
      branch: payrollBranchLabel(dimensionMeta),
      department: dimensionMeta.department,
      departmentCode: dimensionMeta.departmentCode,
      costCentre: dimensionMeta.costCentre,
      costCentreCode: dimensionMeta.costCentreCode,
      cells: [
        line.employeeNumber,
        line.employeeName,
        dimensionMeta.designation,
        dimensionMeta.employmentType,
        dimensionMeta.department,
        payrollBranchLabel(dimensionMeta),
        meta.pensionPfa || "",
        meta.pensionPin || "",
        meta.taxIdentificationNumber || "",
        meta.payeState || "",
        Number(structure.basic ?? line.baseSalary ?? 0),
        ...structuredColumns.map((item) => Number(structure[item.key] || 0)),
        ...allowanceColumns.map((item) => Number(allowanceValues.get(item.key) || 0)),
        Number(line.allowances || 0),
        Number(line.grossPay || 0),
        Number(statutory.payeTax || 0),
        employeePension,
        employerPension,
        employeePension + employerPension,
        Number(statutory.nhfEmployee || 0),
        Number(statutory.nsitfEmployer || 0),
        Number(statutory.itfEmployerAccrual || 0),
        ...deductionColumns.map((item) => Number(deductionValues.get(item.key) || 0)),
        Number(line.deductions || 0),
        Number(line.advanceRecovery || 0),
        Number(line.loanRecovery ?? details.loanRecoveryTotal ?? 0),
        details.leaveAllowance?.amount == null ? "" : Number(details.leaveAllowance.amount),
        Number(line.netPreview || 0),
        String(meta.accountNumber || ""),
        details.attendance?.standardDays ?? "",
        details.attendance?.payableDays ?? "",
        details.attendance?.standardDays != null && details.attendance?.payableDays != null ? Number(details.attendance.payableDays) - Number(details.attendance.standardDays) : "",
        payrollIncidents.summaryFor(incidents, line.employeeId),
      ],
      line,
      meta,
    };
  });

  return { headers, rows, structuredColumns, allowanceColumns, deductionColumns };
}

function payrollAppendRegisterSheet(workbook, sheetName, headers, rows) {
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows.map((row) => row.cells)]);
  sheet["!cols"] = headers.map((header) => ({
    wch: /Name|Designation|PFA|Allowance|Deduction/.test(header) ? 24 :
      /Account|PIN|TIN|Employee No|Email/.test(header) ? 20 : 16,
  }));
  if (rows.length) sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: headers.length - 1 } }) };
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
}

function appendAccountExceptions(workbook, model, selectedIndexes = null) {
  const accountIndex = model.headers.indexOf("Account Number");
  if (selectedIndexes && !selectedIndexes.includes(accountIndex)) return;
  const identityHeaders = ["Employee No", "Employee Name", "Branch", "Account Number"];
  const indexes = identityHeaders.map(header => model.headers.indexOf(header))
    .filter(index => index >= 0 && (!selectedIndexes || selectedIndexes.includes(index)));
  const rows = [];
  for (const row of model.rows) {
    const account = row.meta.accountNumber || "";
    const issues = [];
    if (!account) issues.push("Missing account number");
    else if (/^\d{1,9}$/.test(account)) issues.push("Account number under 10 digits");
    else if (!/^\d{10}$/.test(account)) issues.push("Account number must contain exactly 10 digits");
    if (!row.meta.bankName) issues.push("Missing bank");
    if (issues.length) rows.push({cells: [...indexes.map(index => row.cells[index]), issues.join(", ")]});
  }
  payrollAppendRegisterSheet(workbook, "Account Exceptions", [...indexes.map(index => model.headers[index]), "Issue"], rows);
}

function appendWorkforceSheets(workbook, workforceComparison, workforceScopeRestricted = false) {
  if (workforceComparison) {
    const append = (name, headers, rows) => payrollAppendRegisterSheet(workbook, name, headers, rows.map(cells => ({cells})));
    const m = workforceComparison.movements;
    const headers = ["Employee No","Name","Previous Branch","Current Branch","Previous Department","Current Department","Classification","Previous Gross","Current Gross","Gross Variance","Employment Evidence","Previous Branch Source","Current Branch Source","Previous Department Source","Current Department Source"];
    const reportClass = x=>x.classification==="Hire candidate"?"Payroll addition":x.classification==="Exit/deactivated candidate"?"Payroll removal":x.classification;
    const sourceLabel = source => source==="Employee directory fallback" ? "Employee directory (historical assignment unverified)" : source || "";
    const cells = x => [x.employeeNumber,x.employeeName,x.oldBranch,x.newBranch,x.oldDepartment,x.newDepartment,reportClass(x),x.previousGross,x.currentGross,x.grossVariance,x.verification,sourceLabel(x.oldDimensions?.branchSource),sourceLabel(x.newDimensions?.branchSource),sourceLabel(x.oldDimensions?.departmentSource),sourceLabel(x.newDimensions?.departmentSource)];
    append("Payroll Removals",headers,m.filter(x=>x.classification==="Exit/deactivated candidate").map(cells));
    append("Payroll Additions",headers,m.filter(x=>x.classification==="Hire candidate").map(cells));
    append("Employee Movements",headers,m.map(cells));
    const pct = x => x == null ? "Unavailable" : x*100;
    append("Workforce KPIs",["Scope","Previous paid headcount","Current paid headcount","New hires / additions","Exits / removals","Retained payroll employees","Average paid headcount","Payroll-based labour turnover (%)","Payroll retention (%)","Headcount growth (%)","Previous gross","Current gross","Gross variance","Payroll growth (%)","Average current gross","Verified employment turnover (%) — see Monthly Workforce KPIs","Verified absenteeism (%) — see Monthly Workforce KPIs"],workforceComparison.summaries.map(x=>[x.label,x.opening,x.closing,x.additions,x.removals,x.opening-x.removals,x.averagePaidHeadcount,pct(x.payrollTurnoverRate),pct(x.payrollRetentionRate),pct(x.headcountGrowthRate),x.previousGross,x.currentGross,x.grossVariance,pct(x.payrollGrowthRate),x.averageCurrentGross,pct(x.labourTurnoverRate),pct(x.absenteeismRate)]));
    const a = workforceComparison.attendanceShortfalls;
    if (a) {
      append("Worked Day Analysis",["Employee No","Employee Name","Branch","Expected Days","Payable Days","Shortfall Days","Recorded absence deficit","Unclassified days","Excluded adjustment days","Estimated gross shortfall cost","Source","Notes"],a.records.map(x=>[x.employeeNumber,x.employeeName,x.branch,x.expected,x.payable,x.shortfall,x.confirmed,x.unclassified,x.excluded,x.shortfallCost,x.source,x.notes]));
      append("Attendance KPI Coverage",["Metric","Value","Interpretation"],[
        ["Covered payroll lines",a.covered,"Expected and payable days both recorded"],
        ["Total payroll lines",a.total,"Missing inputs excluded from shortfall rate"],
        ["Expected days (covered)",a.expected,"Payroll standard days, not independently verified roster days"],
        ["Shortfall days (covered)",a.shortfall,"May include approved leave, proration and other adjustments"],
        ["Worked-day shortfall (%)",pct(a.rate),"Includes adjustments"],
        ["Payroll-based recorded absence proxy (%)",pct(a.absenceProxy),"Only explicit non-provisional leave-return deficits; unclassified and authorized adjustments excluded from numerator"],
        ["Coverage (%)",a.total?100*a.covered/a.total:"Unavailable","Review missing evidence before drawing conclusions"]
      ]);
    }
    append("Absenteeism Analysis",["Scope","Expected payroll days","Raw shortfall","Excluded adjustment days","Unclassified shortfall","Recorded absence deficit","Recorded absence proxy (%)","Worked-day shortfall (%)","Covered employees"],workforceComparison.summaries.map(x=>[x.label,x.attendance.expected,x.attendance.shortfall,x.attendance.excluded,x.attendance.unclassified,x.attendance.confirmed,pct(x.attendance.absenceProxy),pct(x.attendance.rate),x.attendance.covered]));
    append("Labour Turnover",["Scope","Opening payroll headcount","Closing payroll headcount","Average payroll headcount","Payroll additions","Payroll removals","Transfers in","Transfers out","Payroll labour turnover (%)","Management implication","Recommended action"],workforceComparison.summaries.map(x=>[x.label,x.opening,x.closing,x.averagePaidHeadcount,x.hires,x.exits,x.transfersIn,x.transfersOut,pct(x.payrollTurnoverRate),x.exits>0?"Payroll departures may create staffing gaps and replacement costs.":"No payroll departures identified in this scope.",x.exits>0?"Reconcile departures with HR records and assess replacement requirements.":"Continue monitoring retention and payroll coverage."]));
    append("Payroll Variance",["Scope","Previous gross","Current gross","Gross variance","Growth (%)","Management action"],workforceComparison.summaries.map(x=>[x.label,x.previousGross,x.currentGross,x.grossVariance,pct(x.payrollGrowthRate),"Review changes against hiring, exits, salary adjustments and approved payroll inputs."]));
    append("KPI Definitions",["Metric","Method"],[["Payroll turnover","Employees missing from the organization-wide current payroll / average scope payroll headcount; internal transfers excluded"],["Retention","Employees retained in scope / previous payroll headcount"],["Absence proxy","Explicit non-provisional leave-return deficits / covered expected payroll days; not verified unauthorized absence"],["Unknown shortfalls","Reported separately; not counted as confirmed absence"],["Authorized adjustments","Identifiable proration or authorization notes excluded from absence numerator; mixed reasons need review"],["Scope","Payroll comparisons, not independent attendance or employment records"],["Organizational dimensions","Saved payroll snapshot first; employee directory fallback if missing. Fallback historical assignments and branch transfers are indicative, not verified. See source columns."],["Employment evidence","Recorded employment episode dates, where available. Use New Hires in the Month and Exits in the Month for actual workforce events."]]);
    append("Management Insights",["Scope","Implication"],workforceComparison.summaries.flatMap(x=>x.implications.map(y=>[x.label,y])));
  } else if (!workforceScopeRestricted) {
    payrollAppendRegisterSheet(workbook,"Workforce KPIs",["Status"],[{cells:["Prior approved payroll unavailable or ambiguous; comparison not calculated."]}]);
  }
}

function payrollExternalWorkbook({ organization, run, lines, employeeMeta, stage, incidentSources = {}, workforceComparison, workforceScopeRestricted = false, monthlyHr, previousPayroll, listSheets = false, sheetSelection = null }) {
  const workbook = XLSX.utils.book_new();
  workbook.Workbook = workbook.Workbook || {};
  workbook.Workbook.CalcPr = { calcMode: "auto", fullCalcOnLoad: true, forceFullCalc: true };
  const isApproved = stage === "APPROVED_PAYOUT";
  const isGMReview = stage === "GM_REVIEW";
  const isCustomReport = stage === "CUSTOM_REPORT";
  const isAccountantReview = stage === "ACCOUNTANT_REVIEW" || isCustomReport;
  const organizationName = String(
    organization.legalName || organization.name || "Organisation"
  ).replace(/\s*[—-]\s*SYNTHETIC STAGING ACCEPTANCE\s*$/i, "").trim();
  const title = isCustomReport
    ? `${organizationName} Payroll — Selected Report Copy`
    : isAccountantReview
    ? `${organizationName} Payroll — Accountant Review Copy`
    : isApproved
    ? `${organizationName} Approved Payroll — External Approval & Payout Pack`
    : isGMReview
      ? `${organizationName} Auditor-Approved Payroll — GM Private External Review Pack`
      : `${organizationName} Draft Payroll — External HR Review Pack`;
  const controlLabel = isCustomReport
    ? `${run.status} — REPORT COPY — NOT A PAYOUT INSTRUCTION`
    : isAccountantReview
    ? `${run.status} — ACCOUNTANT REVIEW COPY — NOT A PAYOUT INSTRUCTION`
    : isApproved
    ? "APPROVED IN CHRiS — EXTERNAL APPROVAL / PAYOUT HANDOFF"
    : isGMReview
      ? "AUDITOR-APPROVED — GM PRIVATE EXTERNAL REVIEW — NOT YET GM APPROVED"
      : "PRE-APPROVAL REVIEW — NOT FOR PAYOUT";

  const incidents = payrollIncidents.buildIncidents({ run, lines, employeeMeta, sources: incidentSources });
  const model = payrollWorkbookModel(lines, employeeMeta, incidents);
  const total = (selector) => model.rows.reduce((sum, row) => sum + Number(selector(row) || 0), 0);
  const headerIndex = Object.fromEntries(model.headers.map((header, index) => [header, index]));
  const totalByHeader = (header) => {
    const index = headerIndex[header];
    return index == null ? 0 : model.rows.reduce((sum, row) => sum + Number(row.cells[index] || 0), 0);
  };

  const branchGroups = new Map();
  for (const row of model.rows) {
    const current = branchGroups.get(row.branch) || [];
    current.push(row);
    branchGroups.set(row.branch, current);
  }
  const branches = [...branchGroups.keys()].sort((a,b) => payrollBranchRank(a) - payrollBranchRank(b) || a.localeCompare(b));

  const gross = totalByHeader("Gross Pay");
  const net = totalByHeader("Net Pay");
  const paye = totalByHeader("PAYE");
  const employeePension = totalByHeader("Employee Pension");
  const employerPension = totalByHeader("Employer Pension");
  const nhf = totalByHeader("NHF");
  const nsitf = totalByHeader("NSITF Employer");
  const itf = totalByHeader("ITF Employer");
  const payrollDeductions = totalByHeader("Payroll Deductions");
  const advances = totalByHeader("Salary Advance");
  const loans = totalByHeader("Loan Recovery");
  const employerStatutory = employerPension + nsitf + itf;
  const leaveAllowance = totalByHeader("Leave Allowance");
  const totalEmployerCost = gross + employerStatutory + leaveAllowance;

  const dataEndRow = model.rows.length + 1;
  const payrollRegisterSheet = "Payroll Register";
  const payrollRange = (header) => {
    const index = headerIndex[header];
    if (index == null || !model.rows.length) return null;
    const column = XLSX.utils.encode_col(index);
    return `'${payrollRegisterSheet}'!$${column}$2:$${column}$${dataEndRow}`;
  };
  const employeeNumberRange = payrollRange("Employee No");
  const branchRange = payrollRange("Branch");
  const departmentRange = payrollRange("Department");
  const costCentreRange = model.rows.length ? `\x27Dashboard Lists\x27!$D$1:$D${model.rows.length}` : null;

  const selectedCriteria = [
    [branchRange, "$B$9"],
    [departmentRange, "$B$10"],
    [costCentreRange, "$B$11"],
  ].filter(([range]) => Boolean(range));

  const selectedCriterionFormula = (range, selectorCell) =>
    `--(((${selectorCell}="ALL")+(${range}=${selectorCell}))>0)`;

  const selectedSumFormula = (header) => {
    const range = payrollRange(header);
    if (!range) return null;
    const criteria = selectedCriteria
      .map(([criterionRange, selectorCell]) => selectedCriterionFormula(criterionRange, selectorCell));
    return `SUMPRODUCT(${range}${criteria.length ? "," + criteria.join(",") : ""})`;
  };

  const selectedHeadcountFormula = employeeNumberRange
    ? `SUMPRODUCT(--(${employeeNumberRange}<>"" )${selectedCriteria.length ? "," + selectedCriteria.map(([criterionRange, selectorCell]) => selectedCriterionFormula(criterionRange, selectorCell)).join(",") : ""})`
    : null;

  const formulaCell = (formula, value = 0, type = "n") =>
    formula ? { t: type, f: formula, v: type === "n" ? Number(value || 0) : String(value || "") } : value;

  const groupBy = (key) => {
    const groups = new Map();
    for (const row of model.rows) {
      const label = String(row[key] || "Unassigned").trim() || "Unassigned";
      const current = groups.get(label) || [];
      current.push(row);
      groups.set(label, current);
    }
    return groups;
  };

  const departmentGroups = groupBy("department");
  const costCentreGroups = groupBy("costCentre");
  const departments = [...departmentGroups.keys()].sort((a, b) => a.localeCompare(b));
  const costCentres = [...costCentreGroups.keys()].sort((a, b) => a.localeCompare(b));

  const branchSheetNames = new Map();
  const reservedSheetNames = new Set(["Payroll Dashboard", "Workflow Control", "Payroll Register"]);
  for (const branch of branches) {
    branchSheetNames.set(branch, payrollSheetName("Branch - " + branch, reservedSheetNames));
  }

  const statForRows = (label, rows, extra = {}) => {
    const sumHeader = (header) => {
      const index = headerIndex[header];
      return rows.reduce((sum, row) => sum + Number(row.cells[index] || 0), 0);
    };
    const grossValue = sumHeader("Gross Pay");
    const employerStatutoryValue =
      sumHeader("Employer Pension") +
      sumHeader("NSITF Employer") +
      sumHeader("ITF Employer");
    return {
      label,
      headcount: rows.length,
      gross: grossValue,
      net: sumHeader("Net Pay"),
      deductions: sumHeader("Payroll Deductions") + sumHeader("Salary Advance") + sumHeader("Loan Recovery"),
      paye: sumHeader("PAYE"),
      employeePension: sumHeader("Employee Pension"),
      employerPension: sumHeader("Employer Pension"),
      employerStatutory: employerStatutoryValue,
      leaveAllowance: sumHeader("Leave Allowance"),
      employerCost: grossValue + employerStatutoryValue + sumHeader("Leave Allowance"),
      ...extra,
    };
  };

  const branchStats = branches.map((branch) =>
    statForRows(branch, branchGroups.get(branch) || [], { branch })
  );
  const departmentStats = departments
    .map((department) => statForRows(department, departmentGroups.get(department) || [], { department }))
    .sort((a, b) => b.gross - a.gross || a.department.localeCompare(b.department));
  const costCentreStats = costCentres
    .map((costCentre) => {
      const rows = costCentreGroups.get(costCentre) || [];
      const code = rows.find((row) => row.costCentreCode)?.costCentreCode || "";
      return statForRows(costCentre, rows, { costCentre, code });
    })
    .sort((a, b) => b.gross - a.gross || a.costCentre.localeCompare(b.costCentre));

  const selectedEmployerStatutoryFormula = [
    selectedSumFormula("Employer Pension"),
    selectedSumFormula("NSITF Employer"),
    selectedSumFormula("ITF Employer"),
  ].filter(Boolean).join("+");
  const selectedTotalEmployerCostFormula = [
    selectedSumFormula("Gross Pay"),
    selectedSumFormula("Leave Allowance"),
    selectedEmployerStatutoryFormula,
  ].filter(Boolean).join("+");

  const selectedKpis = [
    ["Employee Headcount", formulaCell(selectedHeadcountFormula, model.rows.length), "count"],
    ["Gross Payroll", formulaCell(selectedSumFormula("Gross Pay"), gross), "money"],
    ["Net Salary", formulaCell(`${selectedSumFormula("Net Pay")}-${selectedSumFormula("Leave Allowance")}`, net-leaveAllowance), "money"],
    ["Total Net Payable", formulaCell(selectedSumFormula("Net Pay"), net), "money"],
    ["Leave Allowance", formulaCell(selectedSumFormula("Leave Allowance"), leaveAllowance), "money"],
    ["PAYE", formulaCell(selectedSumFormula("PAYE"), paye), "money"],
    ["Employee Pension", formulaCell(selectedSumFormula("Employee Pension"), employeePension), "money"],
    ["Employer Pension", formulaCell(selectedSumFormula("Employer Pension"), employerPension), "money"],
    ["Total Pension", formulaCell(
      [selectedSumFormula("Employee Pension"), selectedSumFormula("Employer Pension")].filter(Boolean).join("+"),
      employeePension + employerPension
    ), "money"],
    ["Payroll Deductions", formulaCell(selectedSumFormula("Payroll Deductions"), payrollDeductions), "money"],
    ["Salary Advances", formulaCell(selectedSumFormula("Salary Advance"), advances), "money"],
    ["Loan Recoveries", formulaCell(selectedSumFormula("Loan Recovery"), loans), "money"],
    ["Employer Statutory Cost", formulaCell(selectedEmployerStatutoryFormula, employerStatutory), "money"],
    ["Total Employer Cost", formulaCell(selectedTotalEmployerCostFormula, totalEmployerCost), "money"],
  ];

  const dashboardRows = [
    [`${organizationName.toUpperCase()} — PAYROLL DASHBOARD & KPI REPORT`],
    ["Organization", organizationName],
    ["Payroll Period", run.periodCode || ""],
    ["Run Status", run.status || ""],
    ["Control", controlLabel],
    ["Generated At", new Date().toISOString()],
    [],
    ["INTERACTIVE DASHBOARD CONTROLS"],
    ["Branch Focus", "ALL", "Click the dropdown and select ALL or a branch."],
    ["Department Focus", "ALL", "Click the dropdown and select ALL or a department."],
    ["Cost Centre Focus", "ALL", "Click the dropdown and select ALL or a cost centre."],
    ["Active View", formulaCell('"Viewing: "&B9&" | "&B10&" | "&B11', "Viewing: ALL | ALL | ALL", "s"), "KPIs and charts recalculate when Excel opens or a selector value changes."],
    [],
    ["SELECTED VIEW KPI"],
    ["KPI", "Value", "Quick Link"],
  ];

  const selectedKpiRows = [];
  const selectedKpiRowByLabel = new Map();
  for (const [label, value, kind] of selectedKpis) {
    const rowIndex = dashboardRows.length;
    dashboardRows.push([label, value, "Open Payroll Register"]);
    selectedKpiRows.push({ rowIndex, kind, label });
    selectedKpiRowByLabel.set(label, rowIndex);
  }

  dashboardRows.push([], ["SELECTED VIEW CHART DATA"]);
  const selectedChartHeaderRowIndex = dashboardRows.length;
  dashboardRows.push(["Metric", "Amount"]);
  const selectedChartMetrics = [
    ["Gross Payroll", gross],
    ["Net Salary", net-leaveAllowance],
    ["Payroll Deductions", payrollDeductions],
    ["PAYE", paye],
    ["Employer Statutory Cost", employerStatutory],
  ];
  const selectedChartRowIndexes = [];
  for (const [label, fallback] of selectedChartMetrics) {
    const rowIndex = dashboardRows.length;
    const sourceIndex = selectedKpiRowByLabel.get(label);
    dashboardRows.push([
      label,
      sourceIndex == null
        ? fallback
        : formulaCell(`B${sourceIndex + 1}`, fallback),
    ]);
    selectedChartRowIndexes.push(rowIndex);
  }

  dashboardRows.push([], ["BRANCH PAYROLL COMPARISON"]);
  const branchHeaderRowIndex = dashboardRows.length;
  dashboardRows.push([
    "Branch", "Headcount", "Gross Payroll", "Net Salary", "PAYE",
    "Employee Pension", "Employer Pension", "Employer Cost", "Open Branch Sheet", "Leave Allowance", "Total Net Payable"
  ]);
  const branchDashboardLinks = [];
  for (const stat of branchStats) {
    const rowIndex = dashboardRows.length;
    dashboardRows.push([
      stat.branch, stat.headcount, stat.gross, stat.net-stat.leaveAllowance, stat.paye,
      stat.employeePension, stat.employerPension, stat.employerCost, "Open Branch Sheet", stat.leaveAllowance, stat.net,
    ]);
    branchDashboardLinks.push({ rowIndex, branch: stat.branch });
  }

  dashboardRows.push([], ["DEPARTMENT PAYROLL ALLOCATION"]);
  const departmentHeaderRowIndex = dashboardRows.length;
  dashboardRows.push(["Department", "Headcount", "Gross Payroll", "Net Payroll", "Deductions", "Employer Cost", "Leave Allowance"]);
  const departmentDashboardRows = [];
  for (const stat of departmentStats) {
    const rowIndex = dashboardRows.length;
    dashboardRows.push([
      stat.department, stat.headcount, stat.gross, stat.net, stat.deductions, stat.employerCost, stat.leaveAllowance,
    ]);
    departmentDashboardRows.push({ rowIndex, stat });
  }

  dashboardRows.push([], ["COST CENTRE / OPERATING UNIT PAYROLL ALLOCATION"]);
  const costCentreHeaderRowIndex = dashboardRows.length;
  dashboardRows.push(["Cost Centre Code", "Cost Centre / Operating Unit", "Headcount", "Gross Payroll", "Net Payroll", "Deductions", "Employer Cost", "Leave Allowance"]);
  const costCentreDashboardRows = [];
  for (const stat of costCentreStats) {
    const rowIndex = dashboardRows.length;
    dashboardRows.push([
      stat.code, stat.costCentre, stat.headcount, stat.gross, stat.net, stat.deductions, stat.employerCost, stat.leaveAllowance,
    ]);
    costCentreDashboardRows.push({ rowIndex, stat });
  }

  dashboardRows.push([], ["STATUTORY COST COMPOSITION — SELECTED VIEW"]);
  const statutoryHeaderRowIndex = dashboardRows.length;
  dashboardRows.push(["Statutory Item", "Amount"]);
  const statutoryMix = [
    ["PAYE", "PAYE", paye],
    ["Employee Pension", "Employee Pension", employeePension],
    ["Employer Pension", "Employer Pension", employerPension],
    ["NHF", "NHF", nhf],
    ["NSITF Employer", "NSITF Employer", nsitf],
    ["ITF Employer", "ITF Employer", itf],
  ];
  const statutoryDashboardRows = [];
  for (const [label, header, value] of statutoryMix) {
    const rowIndex = dashboardRows.length;
    dashboardRows.push([label, formulaCell(selectedSumFormula(header), value)]);
    statutoryDashboardRows.push({ rowIndex, value });
  }

  dashboardRows.push(
    [],
    ["HOW TO USE THIS DASHBOARD"],
    ["1", "Choose Branch, Department and Cost Centre Focus from the dropdown lists. The selected-view KPIs and native Excel chart update when Excel recalculates."],
    ["2", "Use the real Excel charts on the right side of this dashboard for interactive chart selection, legends, tooltips and chart controls."],
    ["3", "Use filter arrows in Payroll Register and branch registers to drill into employees, departments, cost centres, components and statutory values."],
    ["4", "Click Open Payroll Register or Open Branch Sheet links to move directly to supporting detail."],
    [],
    ["Platform", "Powered by CHRiS"],
  );

  const dashboard = XLSX.utils.aoa_to_sheet(dashboardRows);
  dashboard["!cols"] = [
    { wch: 32 }, { wch: 28 }, { wch: 38 }, { wch: 20 },
    { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 20 }, { wch: 22 }, { wch: 22 }, { wch: 22 },
  ];

  if (branchStats.length) {
    dashboard["!autofilter"] = {
      ref: XLSX.utils.encode_range({
        s: { r: branchHeaderRowIndex, c: 0 },
        e: { r: branchHeaderRowIndex + branchStats.length, c: 10 },
      }),
    };
  }

  const selectorComments = [
    ["B9", branches, "branch"],
    ["B10", departments, "department"],
    ["B11", costCentres, "cost centre"],
  ];
  for (const [cell, values, label] of selectorComments) {
    if (!dashboard[cell]) continue;
    dashboard[cell].c = [{
      a: "CHRiS",
      t: values.length
        ? `Choose ALL or a listed ${label}: ${values.join(", ")}`
        : `Enter ALL. No ${label} values are available in this export.`,
    }];
  }

  for (const { rowIndex, kind } of selectedKpiRows) {
    const valueCell = XLSX.utils.encode_cell({ r: rowIndex, c: 1 });
    const linkCell = XLSX.utils.encode_cell({ r: rowIndex, c: 2 });
    if (dashboard[valueCell]) dashboard[valueCell].z = kind === "count" ? "0" : "#,##0.00";
    if (dashboard[linkCell]) {
      dashboard[linkCell].l = { Target: "#'Payroll Register'!A1", Tooltip: "Open the consolidated payroll register" };
    }
  }

  for (const rowIndex of selectedChartRowIndexes) {
    const amountCell = XLSX.utils.encode_cell({ r: rowIndex, c: 1 });
    if (dashboard[amountCell]) dashboard[amountCell].z = "#,##0.00";
  }

  for (const { rowIndex, branch } of branchDashboardLinks) {
    const branchCell = XLSX.utils.encode_cell({ r: rowIndex, c: 0 });
    const linkCell = XLSX.utils.encode_cell({ r: rowIndex, c: 8 });
    const branchSheet = branchSheetNames.get(branch);
    if (dashboard[branchCell] && branchSheet) {
      dashboard[branchCell].l = { Target: `#'${branchSheet}'!A1`, Tooltip: `Open ${branch} payroll register` };
    }
    if (dashboard[linkCell] && branchSheet) {
      dashboard[linkCell].l = { Target: `#'${branchSheet}'!A1`, Tooltip: `Open ${branch} payroll register` };
    }
    for (const column of [2,3,4,5,6,7,9,10]) {
      const amountCell = XLSX.utils.encode_cell({ r: rowIndex, c: column });
      if (dashboard[amountCell]) dashboard[amountCell].z = "#,##0.00";
    }
  }

  for (const { rowIndex } of departmentDashboardRows) {
    for (let column = 2; column <= 5; column += 1) {
      const amountCell = XLSX.utils.encode_cell({ r: rowIndex, c: column });
      if (dashboard[amountCell]) dashboard[amountCell].z = "#,##0.00";
    }
  }

  for (const { rowIndex } of costCentreDashboardRows) {
    for (let column = 3; column <= 6; column += 1) {
      const amountCell = XLSX.utils.encode_cell({ r: rowIndex, c: column });
      if (dashboard[amountCell]) dashboard[amountCell].z = "#,##0.00";
    }
  }

  for (const { rowIndex } of statutoryDashboardRows) {
    const amountCell = XLSX.utils.encode_cell({ r: rowIndex, c: 1 });
    if (dashboard[amountCell]) dashboard[amountCell].z = "#,##0.00";
  }

  XLSX.utils.book_append_sheet(workbook, dashboard, "Payroll Dashboard");

  const chartRange = (column, firstRowIndex, lastRowIndex) =>
    `'Payroll Dashboard'!$${column}$${firstRowIndex + 1}:$${column}$${lastRowIndex + 1}`;

  const selectedChartFirst = selectedChartRowIndexes[0];
  const selectedChartLast = selectedChartRowIndexes[selectedChartRowIndexes.length - 1];

  const departmentChartStats = departmentStats.slice(0, 12);
  const departmentChartRows = departmentDashboardRows.slice(0, 12);
  const costCentreChartRows = costCentreDashboardRows.slice(0, 8);

  const nativeCharts = [
    {
      type: "bar",
      title: "Selected View Payroll Metrics",
      compactMillions: true,
      position: { from: { col: 12, row: 1 }, to: { col: 23, row: 21 } },
      series: [{
        name: "Amount",
        categoriesRange: chartRange("A", selectedChartFirst, selectedChartLast),
        valuesRange: chartRange("B", selectedChartFirst, selectedChartLast),
        categories: selectedChartMetrics.map(([label]) => label),
        values: selectedChartMetrics.map(([, fallback]) => fallback),
        color: "2EE98B",
        pointColors: ["2EE98B", "60A5FA", "F2CF57", "FB7185", "A78BFA"],
      }],
    },
    ...(branchStats.length ? [{
      type: "column",
      title: "Payroll by Branch",
      compactMillions: true,
      position: { from: { col: 12, row: 23 }, to: { col: 23, row: 45 } },
      series: [
        {
          name: "Gross Payroll",
          categoriesRange: chartRange("A", branchHeaderRowIndex + 1, branchHeaderRowIndex + branchStats.length),
          valuesRange: chartRange("C", branchHeaderRowIndex + 1, branchHeaderRowIndex + branchStats.length),
          categories: branchStats.map((row) => row.branch),
          values: branchStats.map((row) => row.gross),
          color: "2EE98B",
        },
        {
          name: "Net Salary",
          categoriesRange: chartRange("A", branchHeaderRowIndex + 1, branchHeaderRowIndex + branchStats.length),
          valuesRange: chartRange("D", branchHeaderRowIndex + 1, branchHeaderRowIndex + branchStats.length),
          categories: branchStats.map((row) => row.branch),
          values: branchStats.map((row) => row.net-row.leaveAllowance),
          color: "F2CF57",
        },
      ],
    }] : []),
    ...(departmentChartRows.length ? [{
      type: "bar",
      title: "Gross Payroll by Department",
      compactMillions: true,
      position: { from: { col: 24, row: 1 }, to: { col: 38, row: 31 } },
      series: [{
        name: "Gross Payroll",
        categoriesRange: chartRange("A", departmentChartRows[0].rowIndex, departmentChartRows[departmentChartRows.length - 1].rowIndex),
        valuesRange: chartRange("C", departmentChartRows[0].rowIndex, departmentChartRows[departmentChartRows.length - 1].rowIndex),
        categories: departmentChartStats.map((row) => row.department),
        values: departmentChartStats.map((row) => row.gross),
        color: "60A5FA",
        pointColors: ["60A5FA", "2EE98B", "F2CF57", "A78BFA", "22D3EE", "34D399", "F59E0B", "FB7185"],
      }],
    }] : []),
    ...(costCentreChartRows.length ? [{
      type: "pie",
      title: "Gross Payroll by Cost Centre",
      position: { from: { col: 24, row: 33 }, to: { col: 38, row: 60 } },
      series: [{
        name: "Gross Payroll",
        categoriesRange: chartRange("B", costCentreChartRows[0].rowIndex, costCentreChartRows[costCentreChartRows.length - 1].rowIndex),
        valuesRange: chartRange("D", costCentreChartRows[0].rowIndex, costCentreChartRows[costCentreChartRows.length - 1].rowIndex),
        categories: costCentreChartRows.map(({ stat }) => stat.costCentre),
        values: costCentreChartRows.map(({ stat }) => stat.gross),
        pointColors: ["2EE98B", "F2CF57", "60A5FA", "FB7185", "A78BFA", "22D3EE", "34D399", "F59E0B"],
      }],
    }] : []),
  ];

  const control = XLSX.utils.aoa_to_sheet([
    [title],
    ["Organization", organization.legalName || organization.name || ""],
    ["Payroll Period", run.periodCode || ""],
    ["CHRiS Run Status", run.status || ""],
    ["Export Control", controlLabel],
    ["Exported At", new Date().toISOString()],
    [],
    ["Purpose"],
    [isAccountantReview
      ? `Read-only payroll report for ${run.reportScope || "the authorized payroll scope"}. This export does not approve, pay or lock payroll.`
      : isApproved
      ? "Final CHRiS-approved payroll export for external auditor/management approval evidence and Accounts & Finance payout processing outside CHRiS."
      : "Pre-approval payroll export for external HR Head investigation, verification, exception review and correction feedback before CHRiS approval, including employee bank/account and statutory details for verification."],
    [],
    ["Workbook Contents"],
    ["Payroll Dashboard with native Excel charts and Branch / Department / Cost Centre analysis, consolidated Payroll Register, separate branch payroll sheets, full statutory identifiers and contributions, all configured allowance/deduction components, Payroll Notes & Incidents, Worked Days Exceptions, and workflow-specific review/payout sheets."],
    [],
    ["Governance"],
    [isAccountantReview
      ? "Payroll preparation, approvals and the Chief Accountant payout export remain under the established workflow. This copy records the current payroll status only."
      : isApproved
      ? "This export does not create external approval events inside CHRiS. External auditor confirmation, GM approval and payout remain outside CHRiS."
      : "This workbook is not an approved payroll and must not be used for payout. Any findings must be corrected in CHRiS and the payroll recalculated before submission/approval."],
  ]);
  control["!cols"] = [{ wch: 28 }, { wch: 118 }];
  XLSX.utils.book_append_sheet(workbook, control, "Workflow Control");

  payrollIncidents.appendIncidentSheets(workbook, incidents);
  if (organization.slug === "zermatt-liquor-limited") supplementaryReports.appendSheets(workbook, { run, rows: model.rows, loans: incidentSources.loans || [], decisions: incidentSources.decisions || [] });
  payrollAppendRegisterSheet(workbook, "Payroll Register", model.headers, model.rows);

  for (const branch of branches) {
    const branchSheetName = branchSheetNames.get(branch);
    payrollAppendRegisterSheet(workbook, branchSheetName, model.headers, branchGroups.get(branch) || []);
  }

  const statutoryHeaders = [
    "Employee No", "Employee Name", "Department", "Cost Centre Code", "Cost Centre / Operating Unit", "Branch", "PFA", "Pension PIN", "TIN", "PAYE State",
    "Pensionable Base", "Employee Pension Rate", "Employee Pension",
    "Employer Pension Rate", "Employer Pension", "Total Pension", "PAYE",
    "NHF", "NSITF Employer", "ITF Employer"
  ];
  const statutoryRows = model.rows.map((row) => {
    const statutory = row.line.details?.statutory || {};
    return [
      row.line.employeeNumber,
      row.line.employeeName,
      row.department,
      row.costCentreCode,
      row.costCentre,
      row.branch,
      row.meta.pensionPfa || "",
      row.meta.pensionPin || "",
      row.meta.taxIdentificationNumber || "",
      row.meta.payeState || "",
      Number(statutory.pensionableBase || 0),
      Number(statutory.employeePensionRate || 0),
      Number(statutory.employeePension || 0),
      Number(statutory.employerPensionRate || 0),
      Number(statutory.employerPension || 0),
      Number(statutory.employeePension || 0) + Number(statutory.employerPension || 0),
      Number(statutory.payeTax || 0),
      Number(statutory.nhfEmployee || 0),
      Number(statutory.nsitfEmployer || 0),
      Number(statutory.itfEmployerAccrual || 0),
    ];
  });
  const statutorySheet = XLSX.utils.aoa_to_sheet([statutoryHeaders, ...statutoryRows]);
  statutorySheet["!cols"] = statutoryHeaders.map((header) => ({ wch: /Name|PFA/.test(header) ? 26 : 18 }));
  XLSX.utils.book_append_sheet(workbook, statutorySheet, "Statutory Register");

  if (!isApproved && !isAccountantReview) {
    const reviewRows = [
      ["Draft Payroll External HR Review / Investigation"],
      ["Control", "PRE-APPROVAL — NOT FOR PAYOUT"],
      ["Payroll Period", run.periodCode || ""],
      ["CHRiS Status", run.status || ""],
      [],
      ["Review Field", "External HR Head / Reviewer Entry"],
      ["Investigation / Verification Result", ""],
      ["Exceptions Identified", ""],
      ["Employees / Lines Requiring Correction", ""],
      ["Payroll / Bank / Statutory Details Requiring Correction", ""],
      ["Corrective Action Required", ""],
      ["Reviewer Name", ""],
      ["Review Date", ""],
      ["Review Reference", ""],
      [],
      ["Instruction", "Verify payroll figures, allowances/deductions, bank/account details, PAYE, employee/employer pension, PFA/PIN/TIN and other statutory details. Return findings to the CHRiS payroll owner. Corrections must be made in CHRiS, payroll recalculated, reviewed and approved before any payout workflow begins."],
    ];
    const reviewSheet = XLSX.utils.aoa_to_sheet(reviewRows);
    reviewSheet["!cols"] = [{ wch: 44 }, { wch: 110 }];
    XLSX.utils.book_append_sheet(workbook, reviewSheet, "External HR Review");
  } else if (isApproved) {
    const paymentRows = [[
      "Employee No", "Employee Name", "Branch", "Bank", "Account Name", "Account Number", "Net Pay", "Payout Status", "Payment Reference"
    ]];
    for (const row of model.rows) {
      paymentRows.push([
        row.line.employeeNumber,
        row.line.employeeName,
        row.branch,
        row.meta.bankName || "",
        row.meta.accountName || "",
        row.meta.accountNumber || "",
        Number(row.line.netPreview || 0),
        "",
        "",
      ]);
    }
    const paymentSheet = XLSX.utils.aoa_to_sheet(paymentRows);
    paymentSheet["!cols"] = [
      { wch: 16 }, { wch: 28 }, { wch: 18 }, { wch: 22 }, { wch: 28 },
      { wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 28 },
    ];
    XLSX.utils.book_append_sheet(workbook, paymentSheet, "Payment Register");

    const handoff = XLSX.utils.aoa_to_sheet([
      ["ZERMATT Payroll External Approval & Payout Handoff"],
      ["CHRiS Internal Payroll Authority", "Head of HR prepares, processes/executes and approves payroll inside CHRiS."],
      ["External Auditor", "Confirms the approved payroll and management reports outside CHRiS."],
      ["General Manager", "Provides final business approval outside CHRiS after auditor confirmation."],
      ["Accounts & Finance", "Processes payout using the Payment Register after required external approvals."],
      [],
      ["Evidence Field", "Reference / Date / Notes"],
      ["External Auditor Confirmation", ""],
      ["GM Approval", ""],
      ["Accounts & Finance Payout", ""],
      ["Bank / Payment Batch Reference", ""],
      [],
      ["Control", "This workbook is an export/handoff from an APPROVED CHRiS payroll. External confirmation, GM approval and payout remain outside CHRiS and do not create additional CHRiS payroll approval events."],
    ]);
    handoff["!cols"] = [{ wch: 36 }, { wch: 96 }];
    XLSX.utils.book_append_sheet(workbook, handoff, "External Handoff");
  }

  if (organization.slug === "zermatt-liquor-limited") appendAccountExceptions(workbook, model);

  appendWorkforceSheets(workbook, workforceComparison, workforceScopeRestricted);
  if (monthlyHr) require("../services/payrollMonthlyHrReports").appendMonthly(workbook, monthlyHr, lines, employeeMeta, previousPayroll);
  const selectorLists = [
    {cell:"B9",name:"CHRiS_Branches",values:branches},
    {cell:"B10",name:"CHRiS_Departments",values:departments},
    {cell:"B11",name:"CHRiS_CostCentres",values:costCentres}
  ];
  const selectorSheet = "Dashboard Lists";
  const selectorValues = selectorLists.map(x=>["ALL",...new Set(x.values.filter(v=>v && v!=="ALL"))]);
  const selectorRows = Array.from({length:Math.max(model.rows.length,...selectorValues.map(x=>x.length))},(_,i)=>[...selectorValues.map(x=>x[i] ?? null),model.rows[i]?.costCentre ?? null]);
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet(selectorRows),selectorSheet);
  workbook.Workbook.Names = [...(workbook.Workbook.Names || []),...selectorLists.map((x,i)=>({
    Name:x.name,Ref:"'Dashboard Lists'!$"+XLSX.utils.encode_col(i)+"$1:$"+XLSX.utils.encode_col(i)+"$"+selectorValues[i].length
  }))];
  workbook.Workbook.Sheets = workbook.SheetNames.map((name,i)=>({...workbook.Workbook.Sheets?.[i],name,Hidden:name===selectorSheet?1:(workbook.Workbook.Sheets?.[i]?.Hidden || 0)}));
  if (listSheets) return reportSheetCatalog(workbook);
  if (sheetSelection) {
    const selection = selectReportSheets(workbook, sheetSelection.sheets, sheetSelection.schema);
    sheetSelection.included = selection.included;
    if (!workbook.SheetNames.includes("Payroll Dashboard")) {
      return XLSX.write(workbook, { type: "buffer", bookType: "xlsx", cellFormula: true });
    }
  }
  const workbookBuffer = addDashboardListValidation(XLSX.write(workbook, {
    type: "buffer",
    bookType: "xlsx",
    cellFormula: true,
  }),selectorLists);

  // Validate the base workbook before chart injection so a missing dashboard fails closed.
  const baseWorkbook = XLSX.read(workbookBuffer, { type: "buffer" });
  const baseDashboard = baseWorkbook.Sheets["Payroll Dashboard"];
  if (!baseDashboard || !baseDashboard.A1 || !baseDashboard.A2 || !baseDashboard.A3 || !baseDashboard.A15) {
    throw payroll.operationalError(
      "PAYROLL_EXPORT_DASHBOARD_INTEGRITY_FAILED",
      "Approved payroll export failed its dashboard integrity check.",
      500
    );
  }

  // The chart service inserts its drawing before legacyDrawing to preserve SpreadsheetML order.
  try {
    const chartedBuffer = addNativeExcelCharts(workbookBuffer, nativeCharts);
    const validatedWorkbook = XLSX.read(chartedBuffer, { type: "buffer" });
    const dashboard = validatedWorkbook.Sheets["Payroll Dashboard"];
    if (!dashboard || !dashboard.A1 || !dashboard.A2 || !dashboard.A3 || !dashboard.A15) {
      throw new Error("Dashboard worksheet did not survive workbook chart injection.");
    }
    return chartedBuffer;
  } catch (chartError) {
    console.error("CHRiS native Excel chart generation/validation failed; returning workbook without chart objects.", chartError);
    return workbookBuffer;
  }
}

async function payrollExportContext(organizationId, runId, { includePaymentDetails = false, locationIds = null } = {}) {
  const runs = await payroll.listRuns({ organizationId });
  let run = runs.find((item) => item.id === runId);
  if (!run) throw payroll.operationalError("PAYROLL_RUN_NOT_FOUND", "Payroll run not found.", 404);

  let lines = await payroll.listRunLines({ organizationId, runId });
  const employeeSelect = {
    id: true,
    email: true,
    employmentType: true,
    department: { select: { name: true, code: true } },
    designation: { select: { name: true, code: true } },
    costCentre: { select: { name: true, code: true } },
    location: { select: { id: true, name: true, code: true } },
    onboardings: {
      orderBy: { updatedAt: "desc" },
      take: 1,
      select: { sectionData: true },
    },
  };

  const employees = await prisma.employee.findMany({
    where: { organizationId, id: { in: lines.map((line) => line.employeeId) }, ...(locationIds ? { locationId: { in: locationIds } } : {}) },
    select: employeeSelect,
  });

  if (locationIds) {
    const permitted = new Set(employees.map(e => e.id));
    lines = lines.filter(l => permitted.has(l.employeeId));
    if (!lines.length) throw payroll.operationalError("PAYROLL_RUN_NOT_FOUND", "No payroll lines exist in the selected scope.", 404);
    const sum = key => lines.reduce((total,l) => total + Number(l[key] || 0), 0);
    run = { ...run, employeeCount: lines.length, grossTotal: sum('grossPay'),
      deductionTotal: sum('deductions') + sum('advanceRecovery') + sum('loanRecovery'),
      netPreviewTotal: sum('netPreview'),
      leaveAllowanceTotal: lines.reduce((total,l) => total + Number(l.details?.leaveAllowance?.amount || 0),0) };
  }
  const employeeMeta = new Map(employees.map((employee) => {
    const sectionData = employee.onboardings?.[0]?.sectionData || {};
    const payment = includePaymentDetails
      ? payrollSection(sectionData, "payment-details", "paymentDetails")
      : {};
    const statutory = payrollSection(sectionData, "statutory-details", "statutoryDetails");
    return [employee.id, {
      designation: employee.designation?.name || "",
      designationCode: employee.designation?.code || "",
      employmentType: employee.employmentType || "",
      department: employee.department?.name || "Unassigned",
      departmentCode: employee.department?.code || "",
      costCentre: employee.costCentre?.name || "Unassigned",
      costCentreCode: employee.costCentre?.code || "",
      branch: employee.location?.name || employee.location?.code || "Unassigned",
      branchCode: employee.location?.code || "",
      locationId: employee.location?.id || null,
      email: employee.email || "",
      bankName: includePaymentDetails ? require("../services/payrollMonthlyHrReports").bankName(payment.bankName) : "",
      accountName: includePaymentDetails ? String(payment.accountName || "").trim() : "",
      accountNumber: includePaymentDetails ? String(payment.accountNumber || "").trim() : "",
      pensionPfa: String(statutory.pensionPfa || "").trim(),
      pensionPin: String(statutory.pensionPin || "").trim(),
      taxIdentificationNumber: String(statutory.taxIdentificationNumber || "").trim(),
      payeState: String(statutory.payeState || "").trim(),
    }];
  }));

  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { name: true, legalName: true, slug: true },
  });

  const incidentSources = await payrollIncidents.loadSources(prisma, organizationId, run, lines);
  if (organization?.slug === "zermatt-liquor-limited") incidentSources.loans = await supplementaryReports.loadLoans(prisma, organizationId, [...employeeMeta.values()].map(m => m.locationId).filter(Boolean));
  if (!locationIds && organization?.slug === "zermatt-liquor-limited") incidentSources.decisions = await supplementaryReports.loadDecisions(prisma, organizationId, run.id);
  let workforceComparison = null;
  let previousPayroll = null;
  const monthlyHr = organization?.slug === "zermatt-liquor-limited" ? await require("../services/payrollMonthlyHrReports").loadMonthly(prisma, organizationId, run, locationIds) : null;
  const periodMatch = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(run.periodStart || run.periodCode || "").slice(0,7));
  if (periodMatch) {
    const year = Number(periodMatch[1]), month = Number(periodMatch[2]);
    const prior = new Date(Date.UTC(year,month-2,1)).toISOString().slice(0,7);
    const candidates = runs.filter(x=>String(x.periodStart || x.periodCode || "").slice(0,7)===prior && x.status==="APPROVED");
    if (candidates.length===1) {
      const previous = await payroll.listRunLines({ organizationId, runId:candidates[0].id });
      // The previous run can contain employees no longer in the current payroll.
      // Fetch their directory dimensions by tenant and ID, including former employees.
      // In a branch report the directory lookup remains within that branch authorization.
      const missingIds = [...new Set(previous.map(l=>l.employeeId).filter(id=>id&&!employeeMeta.has(id)))];
      if (missingIds.length) {
        const previousEmployees = await prisma.employee.findMany({
          where: { organizationId, id: { in: missingIds }, ...(locationIds ? { locationId: { in: locationIds } } : {}) },
          select: { id: true, department: { select: { name: true, code: true } }, location: { select: { id: true, name: true, code: true } } },
        });
        for (const e of previousEmployees) employeeMeta.set(e.id,{
          department:e.department?.name || "", departmentCode:e.department?.code || "",
          branch:e.location?.name || "", branchCode:e.location?.code || "", locationId:e.location?.id || null,
        });
      }
      const {comparePayrollWorkforce,resolvePayrollDimensions}=require("../services/payrollWorkforceIntelligence");
      previousPayroll = locationIds ? previous.filter(l=>locationIds.includes(resolvePayrollDimensions(l,employeeMeta).locationId)) : previous;
      if (!locationIds) {
        workforceComparison = comparePayrollWorkforce(previous,lines,employeeMeta);
        const eventsByEmployee=new Map();
        if(monthlyHr) {
          const {from,asOf}=monthlyHr.period;
          const date=value=>value?new Date(value).toISOString().slice(0,10):"";
          for(const episode of monthlyHr.episodes) {
            const events=eventsByEmployee.get(episode.employeeId)||[];
            const start=date(episode.startDate),end=date(episode.endDate);
            if(start>=from&&start<=asOf)events.push((episode.sequenceNumber>1?"Recorded rehire: ":"Recorded new hire: ")+start);
            if(end>=from&&end<=asOf)events.push((episode.exitType?"Recorded "+episode.exitType+" exit: ":"Recorded employment episode end: ")+end);
            if(events.length)eventsByEmployee.set(episode.employeeId,events);
          }
        }
        for (const m of workforceComparison.movements) {
          m.verification=eventsByEmployee.get(m.employeeId)?.join("; ") || (monthlyHr?"No employment start/end event recorded in this report month; payroll movement only":"Payroll movement only; employment events unavailable");
        }
      }
    }
  }
  return { run, lines, employeeMeta, incidentSources, organization: organization || {}, workforceComparison, workforceScopeRestricted: Boolean(locationIds), monthlyHr, previousPayroll };
}

async function auditPayrollExport({ organizationId, actorUserId, run, action, stage }) {
  await prisma.organizationAudit.create({
    data: {
      organizationId,
      actorUserId: actorUserId || null,
      entityType: "PayrollRun",
      entityId: run.id,
      action,
      previousValue: { status: run.status, periodCode: run.periodCode },
      newValue: { exportStage: stage, exportedAt: new Date().toISOString() },
      reason: stage === "APPROVED_PAYOUT"
        ? "Approved payroll exported for external approval and payout workflow."
        : "Pre-approval payroll exported for external HR investigation and verification.",
    },
  });
}

router.get('/accountant/access', requirePermission('payroll.view'), (req,res) => {
  try {
    const scopes = accountantAccess.options(req);
    return res.json({ status:'success', data:{ scopes:scopes.map(({id,name})=>({id,name})), defaultScope:accountantAccess.resolve(req).id, canExport:(req.auth.permissions || []).includes('reports.export') } });
  } catch(error) { return sendError(res,error,'Unable to load accountant payroll access.'); }
});
router.get('/accountant/runs', requirePermission('payroll.view'), async (req,res) => {
  try {
    const scope=accountantAccess.resolve(req);
    const runs=await accountantAccess.listRuns(prisma,req.auth.organizationId,scope);
    return res.json({status:'success',data:runs,scope:{id:scope.id,name:scope.name}});
  } catch(error) { return sendError(res,error,'Unable to load accountant payrolls.'); }
});
router.get('/accountant/runs/:id', requirePermission('payroll.view'), async (req,res) => {
  try {
    const scope=accountantAccess.resolve(req);
    const context=await payrollExportContext(req.auth.organizationId,req.params.id,{locationIds:scope.locationIds});
    return res.json({status:'success',data:{run:context.run,lines:context.lines,scope:{id:scope.id,name:scope.name}}});
  } catch(error) { return sendError(res,error,'Unable to view accountant payroll.'); }
});
router.get('/accountant/runs/:id/export-sheets', requirePermission('payroll.view','reports.export'), async (req,res) => {
  try {
    const scope=accountantAccess.resolve(req);
    const context=await payrollExportContext(req.auth.organizationId,req.params.id,{includePaymentDetails:true,locationIds:scope.locationIds});
    context.run={...context.run,reportScope:scope.name};
    return res.json({status:'success',data:payrollExternalWorkbook({...context,stage:'ACCOUNTANT_REVIEW',listSheets:true})});
  } catch(error) { return sendError(res,error,'Unable to load available accountant report sheets.'); }
});
router.get('/accountant/runs/:id/export.xlsx', requirePermission('payroll.view','reports.export'), async (req,res) => {
  try {
    const scope=accountantAccess.resolve(req);
    const context=await payrollExportContext(req.auth.organizationId,req.params.id,{includePaymentDetails:true,locationIds:scope.locationIds});
    context.run={...context.run,reportScope:scope.name};
    const sheetSelection = req.query.sheets !== undefined || req.query.schema !== undefined
      ? { sheets: req.query.sheets, schema: req.query.schema } : null;
    const buffer=payrollExternalWorkbook({...context,stage:'ACCOUNTANT_REVIEW',sheetSelection});
    await prisma.organizationAudit.create({data:{organizationId:req.auth.organizationId,actorUserId:req.auth.userId,
      entityType:'PayrollRun',entityId:context.run.id,action:'ACCOUNTANT_PAYROLL_EXPORTED',
      newValue:{exportStage:'ACCOUNTANT_REVIEW',scope:scope.id,scopeName:scope.name,employeeCount:context.lines.length,status:context.run.status,...(sheetSelection ? {selectedSheets:sheetSelection.included} : {})},
      reason:'Read-only accountant payroll copy exported within authorized payroll scope; no approval, recovery or payout transition.'}});
    res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const period=String(context.run.periodCode || 'Payroll').replace(/[^A-Za-z0-9_-]/g,'_');
    const label=scope.name.replace(/[^A-Za-z0-9_-]/g,'_');
    res.setHeader('Content-Disposition',`attachment; filename="CHRiS_${period}_${label}_${sheetSelection ? "Selected_Reports" : "Accountant_Review"}.xlsx"`);
    return res.send(buffer);
  } catch(error) { return sendError(res,error,'Unable to export accountant payroll.'); }
});

router.get("/runs/:id/gm-review.xlsx", requirePermission("payroll.view"), async (req, res, next) => {
  if (isZermatt(req) && !isGeneralManager(req)) {
    return res.status(403).json({ status: "error", code: "ZERMATT_GM_REVIEW_ROLE_REQUIRED", message: "Only the assigned General Manager may export the auditor-approved payroll for private external review." });
  }
  try {
    const activeWorkflow = isZermatt(req) ? await payrollApprovalWorkflow.get({ organizationId: req.auth.organizationId, runId: req.params.id }) : null;
    if (isZermatt(req) && (!activeWorkflow || !["PENDING_GM", "GM_PROCESSING"].includes(activeWorkflow.stage))) {
      return res.status(409).json({ status: "error", code: "ZERMATT_GM_REVIEW_NOT_READY", message: "The Payroll Auditor must approve the payroll before the General Manager can export the GM review pack." });
    }
    const context = await payrollExportContext(req.auth.organizationId, req.params.id, { includePaymentDetails: true });
    if (context.run.status !== "PENDING_APPROVAL") throw payroll.operationalError("PAYROLL_GM_REVIEW_REQUIRES_PENDING_APPROVAL", "The GM review pack is available only while the payroll is awaiting final management approval.", 409);
    const buffer = payrollExternalWorkbook({ ...context, stage: "GM_REVIEW" });
    await auditPayrollExport({ organizationId: req.auth.organizationId, actorUserId: req.auth.userId, run: context.run, action: "PAYROLL_GM_REVIEW_EXPORTED", stage: "GM_REVIEW" });
    const safePeriod = String(context.run.periodCode || "Payroll").replace(/[^A-Za-z0-9_-]+/g, "_");
    res.setHeader("Content-Disposition", `attachment; filename="CHRiS_${safePeriod}_Auditor_Approved_GM_Private_Review.xlsx"`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return res.send(buffer);
  } catch (error) { return sendError(res, error, "Unable to export the auditor-approved GM review pack."); }
});
// Selected-column copies never approve, pay or lock a payroll. Full workflow packs remain available.
const registerExportPermission = [requirePermission("payroll.view", "reports.export"), (req,res,next)=>{
  if(!isZermatt(req)||isHeadHr(req)||isPayrollAuditor(req)||isGeneralManager(req)||isChiefAccountant(req))return next();
  return res.status(403).json({status:'error',message:'An assigned payroll workflow role is required to export this register.'});
}];
router.get('/runs/:id/report-sheets', ...registerExportPermission, async(req,res)=>{
  try {
    const context=await payrollExportContext(req.auth.organizationId,req.params.id,{includePaymentDetails:true});
    return res.json({status:'success',data:payrollExternalWorkbook({...context,stage:'CUSTOM_REPORT',listSheets:true})});
  } catch(error) { return sendError(res,error,'Unable to load available payroll report sheets.'); }
});
router.get('/runs/:id/report-export.xlsx', ...registerExportPermission, async(req,res)=>{
  try {
    const context=await payrollExportContext(req.auth.organizationId,req.params.id,{includePaymentDetails:true});
    const sheetSelection={sheets:req.query.sheets,schema:req.query.schema};
    const buffer=payrollExternalWorkbook({...context,stage:'CUSTOM_REPORT',sheetSelection});
    await prisma.organizationAudit.create({data:{organizationId:req.auth.organizationId,actorUserId:req.auth.userId,
      entityType:'PayrollRun',entityId:context.run.id,action:'PAYROLL_SELECTED_SHEETS_EXPORTED',
      newValue:{selectedSheets:sheetSelection.included,status:context.run.status},
      reason:'Read-only selected report worksheets; approval and payout state unchanged.'}});
    const period=String(context.run.periodCode || 'Payroll').replace(/[^A-Za-z0-9_-]/g,'_');
    res.setHeader('Content-Disposition',`attachment; filename="CHRiS_${period}_Selected_Reports.xlsx"`);
    return res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buffer);
  } catch(error) { return sendError(res,error,'Unable to export selected payroll report sheets.'); }
});
router.get('/runs/:id/export-columns', ...registerExportPermission, async(req,res)=>{
 try {
  const context=await payrollExportContext(req.auth.organizationId,req.params.id,{includePaymentDetails:true});
  const model=payrollWorkbookModel(context.lines,context.employeeMeta);
  return res.json({status:'success',data:{columns:model.headers.map((label,index)=>({index,label}))}});
 }catch(error){return sendError(res,error,'Unable to load payroll export columns.');}
});
router.get('/runs/:id/register-export.xlsx', ...registerExportPermission, async(req,res)=>{
 try {
  const context=await payrollExportContext(req.auth.organizationId,req.params.id,{includePaymentDetails:true});
  const model=payrollWorkbookModel(context.lines,context.employeeMeta);
  // Confirm the current schema too: a changed dynamic allowance cannot silently select another field.
  if(req.query.schema!==JSON.stringify(model.headers))throw payroll.operationalError('EXPORT_COLUMNS_CHANGED','Payroll columns changed. Refresh the column selection before downloading.',409);
  const workbook=XLSX.utils.book_new();
  const indexes=require('../services/payrollRegisterExport').appendRegisterSheets(workbook,{headers:model.headers,rows:model.rows.map(row=>row.cells),columns:req.query.columns,branchIndex:model.headers.indexOf('Branch'),employeeIndex:0,masterName:'Payroll Register'});
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([
   ['Payroll Period',context.run.periodCode],['Run Status',context.run.status],
   ['Copy Control','SELECTED-COLUMN REGISTER — NOT A PAYOUT INSTRUCTION. No approval or payout transition.'],
   ['Selected columns',indexes.map(i=>model.headers[i]).join(', ')],
  ]),'Workflow Control');
  if(context.organization?.slug==='zermatt-liquor-limited')appendAccountExceptions(workbook,model,indexes);
  // Selected-column exports must not reveal unselected employee or salary fields.
  const requiredAnalyticsColumns = ["Employee No","Employee Name","Branch","Department","Gross Pay"];
  if (indexes.length === model.headers.length && requiredAnalyticsColumns.every(label=>indexes.includes(model.headers.indexOf(label)))) {
    appendWorkforceSheets(workbook,context.workforceComparison,context.workforceScopeRestricted);
    if(context.monthlyHr)require("../services/payrollMonthlyHrReports").appendMonthly(workbook,context.monthlyHr,context.lines,context.employeeMeta,context.previousPayroll);
  } else {
    XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([["Workforce report not included"],["Select all columns to include the full workforce analytics (including historical gross and attendance notes), or download the full authorized review pack."]]),"Workforce Report Status");
  }
  await prisma.organizationAudit.create({data:{organizationId:req.auth.organizationId,actorUserId:req.auth.userId,entityType:'PayrollRun',entityId:req.params.id,action:'PAYROLL_SELECTED_COLUMNS_EXPORTED',newValue:{columns:indexes.map(i=>model.headers[i]),status:context.run.status},reason:'Read-only selected-column master and branch registers; approval and payout state unchanged.'}});
  res.setHeader('Content-Disposition','attachment; filename="CHRiS_Payroll_Selected_Columns.xlsx"');
  return res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(XLSX.write(workbook,{type:'buffer',bookType:'xlsx'}));
 }catch(error){return sendError(res,error,'Unable to export selected payroll columns.');}
});

router.get("/runs/:id/draft-review.xlsx", requirePermission("payroll.view"), (req, res, next) => {
  if (!isZermatt(req) || isHeadHr(req) || isPayrollAuditor(req) || isGeneralManager(req)) return next();
  return res.status(403).json({ status: "error", code: "ZERMATT_PAYROLL_REVIEW_ROLE_REQUIRED", message: "Only Head HR or the designated Payroll Auditor may export the payroll review workbook." });
}, async (req, res) => {
  try {
    const context = await payrollExportContext(req.auth.organizationId, req.params.id, { includePaymentDetails: true });
    if (!["DRAFT", "REJECTED", "SUBMITTED", "PENDING_APPROVAL"].includes(context.run.status)) {
      throw payroll.operationalError(
        "PAYROLL_DRAFT_REVIEW_REQUIRES_PREAPPROVAL_STATUS",
        "Draft review export is available only before CHRiS payroll approval.",
        409
      );
    }
    const buffer = payrollExternalWorkbook({
      ...context,
      stage: "DRAFT_REVIEW",
    });
    await auditPayrollExport({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      run: context.run,
      action: "PAYROLL_DRAFT_REVIEW_EXPORTED",
      stage: "DRAFT_REVIEW",
    });
    const safePeriod = String(context.run.periodCode || "Payroll").replace(/[^A-Za-z0-9_-]+/g, "_");
    res.setHeader("Content-Disposition", `attachment; filename="CHRiS_${safePeriod}_Draft_Payroll_External_HR_Review.xlsx"`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return res.send(buffer);
  } catch (error) {
    return sendError(res, error, "Unable to export draft payroll review pack.");
  }
});

router.get("/runs/:id/approved-payout.xlsx", requirePermission("payroll.view"), async (req, res, next) => {
  if (isZermatt(req) && !isChiefAccountant(req)) {
    return res.status(403).json({status:"error",code:"ZERMATT_PAYOUT_ACCOUNTANT_REQUIRED",message:"Only the assigned Chief Accountant may export and lock the approved Zermatt payroll payout."});
  }
  return next();
}, async (req, res) => {
  try {
    const activeWorkflow = isZermatt(req) ? await payrollApprovalWorkflow.get({
      organizationId: req.auth.organizationId, runId: req.params.id,
    }) : null;
    if (isZermatt(req) && (!activeWorkflow || activeWorkflow.stage !== "READY_FOR_PAYOUT")) {
      return res.status(409).json({
        status:"error",
        code:"ZERMATT_SEQUENTIAL_PAYOUT_EXPORT_NOT_READY",
        message:"The payroll must complete Head HR, Audit and GM approval before the Chief Accountant can export and lock payout."
      });
    }
    const context = await payrollExportContext(req.auth.organizationId, req.params.id, { includePaymentDetails: true });
    if (context.run.status !== "APPROVED") {
      throw payroll.operationalError(
        "PAYROLL_APPROVED_PAYOUT_REQUIRES_APPROVAL",
        "Only an APPROVED CHRiS payroll can be exported for external approval and payout.",
        409
      );
    }
    const buffer = payrollExternalWorkbook({
      ...context,
      stage: "APPROVED_PAYOUT",
    });
    await auditPayrollExport({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      run: context.run,
      action: "PAYROLL_APPROVED_PAYOUT_EXPORTED",
      stage: "APPROVED_PAYOUT",
    });
    if (isZermatt(req)) {
      await payrollApprovalWorkflow.transition({
        organizationId:req.auth.organizationId,
        runId:req.params.id,
        actorUserId:req.auth.userId,
        action:"PAYOUT_EXPORTED",
        notes:"Approved payout workbook generated successfully and exported by the assigned Chief Accountant."
      });
    }
    const safePeriod = String(context.run.periodCode || "Payroll").replace(/[^A-Za-z0-9_-]+/g, "_");
    res.setHeader("Content-Disposition", `attachment; filename="CHRiS_${safePeriod}_Approved_Payroll_External_Approval_Payout.xlsx"`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return res.send(buffer);
  } catch (error) {
    return sendError(res, error, "Unable to export approved payroll payout pack.");
  }
});

router.get("/runs/:id/audit-pack.xlsx", requirePermission("payroll.view"), requireZermattHeadHrPayrollAuthority, async (req, res) => {
  try {
    const context = await payrollExportContext(req.auth.organizationId, req.params.id, { includePaymentDetails: true });
    if (context.run.status !== "APPROVED") {
      throw payroll.operationalError("PAYROLL_AUDIT_PACK_REQUIRES_APPROVAL", "Only an approved payroll run can be exported for external audit and GM approval.", 409);
    }
    const buffer = payrollExternalWorkbook({
      ...context,
      stage: "APPROVED_PAYOUT",
    });
    await auditPayrollExport({
      organizationId: req.auth.organizationId,
      actorUserId: req.auth.userId,
      run: context.run,
      action: "PAYROLL_AUDIT_PACK_EXPORTED",
      stage: "APPROVED_PAYOUT",
    });
    const safePeriod = String(context.run.periodCode || "Payroll").replace(/[^A-Za-z0-9_-]+/g, "_");
    res.setHeader("Content-Disposition", `attachment; filename="CHRiS_${safePeriod}_Payroll_Audit_Pack.xlsx"`);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    return res.send(buffer);
  } catch (error) {
    return sendError(res, error, "Unable to export payroll audit pack.");
  }
});

router.get("/approvals", requirePermission("payroll.view"), async (req, res) => {
  try {
    return res.json({ status: "success", data: await payroll.listApprovals({ organizationId: req.auth.organizationId }) });
  } catch (error) {
    return sendError(res, error, "Unable to load payroll approvals.");
  }
});

router.get("/payslips", requirePermission("payroll.view"), async (req, res) => {
  try {
    return res.json({
      status: "success",
      data: await payroll.listRunLines({ organizationId: req.auth.organizationId, runId: req.query?.runId || null }),
      control: "Payslips reflect the payroll-run calculation and approval state. Bank/payment transmission remains a separate controlled process.",
    });
  } catch (error) {
    return sendError(res, error, "Unable to load payslips.");
  }
});

module.exports = router;

