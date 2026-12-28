const { employeeNotice, isPartTimeExitNoticeExempt } = require("../services/zermattNotice");
const { separationAuthorities } = require("../services/separationAuthorities");
const express = require("express");
const fs = require("fs");
const path = require("path");
const multer = require("multer");

const prisma = require("../config/prisma");
const {
  requireAuth,
  requirePermission,
} = require("../middleware/authMiddleware");
const {
  closeLineManagerAssignmentsForExit,
} = require("../services/lineManagerService");

const { getExitRegister } = require("../services/exitRegisterService");
const { assertTerminationReady, REASON_CLASSES } = require("../services/terminationGovernanceService");
const settlements = require("../services/exitSettlementService");
const separationLetters = require("../services/separationLetterApprovalService");
const additionalExitLetters = require("../services/additionalExitLetterService");
const { ZERMATT_SLUG } = require("../services/zermattLeaveAllowanceService");
const usesSeparateExitWorkflow = (req) => req.auth.organization?.slug === ZERMATT_SLUG;

const router = express.Router();
router.use(requireAuth);
const EXIT_DOCUMENT_TYPES = {
  RESIGNATION_LETTER: "Resignation Letter",
  TERMINATION_LETTER: "Termination Letter",
  RETIREMENT_NOTICE: "Retirement Notice",
  END_OF_CONTRACT_NOTICE: "End of Contract Notice",
  REDUNDANCY_NOTICE: "Redundancy Notice",
  EXIT_ACCEPTANCE_LETTER: "Exit / Resignation Acceptance Letter",
  CLEARANCE_DOCUMENT: "Exit Clearance Document",
  HANDOVER_DOCUMENT: "Handover Document",
  EXIT_SETTLEMENT_PAYMENT_PROOF: "Exit Settlement Payment Proof",
  OTHER_EXIT_DOCUMENT: "Other Exit Document",
};

const MAX_EXIT_DOCUMENTS = 10;

const exitUploadRoot = path.join(process.cwd(), "uploads", "exit-documents");
fs.mkdirSync(exitUploadRoot, { recursive: true });

const exitDocumentUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, callback) => callback(null, exitUploadRoot),
    filename: (req, file, callback) => {
      const safeOriginal = String(file.originalname || "exit-document")
        .replace(/[^A-Za-z0-9._-]+/g, "_")
        .slice(-120);
      callback(
        null,
        `${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${safeOriginal}`
      );
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
});

function mapExitDocument(document) {
  return {
    ...document,
    categoryLabel: EXIT_DOCUMENT_TYPES[document.category] || document.category,
  };
}


router.get(
  "/:id/documents",
  requirePermission("employees.view"),
  async (req, res) => {
    try {
      const exitProcess = await prisma.employeeExitProcess.findFirst({
        where: {
          id: req.params.id,
          organizationId: req.auth.organizationId,
        },
        select: { id: true },
      });
      if (!exitProcess) {
        return res.status(404).json({ status: "error", message: "Exit process not found." });
      }

      const documents = await prisma.employeeDocument.findMany({
        where: {
          organizationId: req.auth.organizationId,
          exitProcessId: exitProcess.id,
        },
        orderBy: { createdAt: "desc" },
      });

      return res.json({
        status: "success",
        data: documents.map(mapExitDocument),
        documentTypes: EXIT_DOCUMENT_TYPES,
        limit: MAX_EXIT_DOCUMENTS,
        count: documents.length,
      });
    } catch (error) {
      console.error("Load exit documents error:", error);
      return res.status(500).json({ status: "error", message: "Unable to load exit documents." });
    }
  }
);

router.post(
  "/:id/documents",
  requirePermission("employees.update"),
  exitDocumentUpload.array("documents", MAX_EXIT_DOCUMENTS),
  async (req, res) => {
    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    try {
      const exitProcess = await prisma.employeeExitProcess.findFirst({
        where: {
          id: req.params.id,
          organizationId: req.auth.organizationId,
        },
        select: {
          id: true,
          employeeId: true,
          exitType: true,
          status: true,
        },
      });

      if (!exitProcess) {
        uploadedFiles.forEach((file) => file?.path && fs.unlink(file.path, () => {}));
        return res.status(404).json({ status: "error", message: "Exit process not found." });
      }

      if (!uploadedFiles.length) {
        return res.status(400).json({ status: "error", message: "Choose at least one exit document to upload." });
      }

      const currentCount = await prisma.employeeDocument.count({
        where: {
          organizationId: req.auth.organizationId,
          exitProcessId: exitProcess.id,
        },
      });

      if (currentCount + uploadedFiles.length > MAX_EXIT_DOCUMENTS) {
        uploadedFiles.forEach((file) => file?.path && fs.unlink(file.path, () => {}));
        return res.status(409).json({
          status: "error",
          code: "EXIT_DOCUMENT_LIMIT_EXCEEDED",
          message: `A maximum of ${MAX_EXIT_DOCUMENTS} documents can be attached to one employee exit. ${currentCount} already exist.`,
          limit: MAX_EXIT_DOCUMENTS,
          existingCount: currentCount,
          attemptedCount: uploadedFiles.length,
        });
      }

      let metadata = [];
      try {
        metadata = JSON.parse(String(req.body?.metadata || "[]"));
      } catch {
        metadata = [];
      }
      if (!Array.isArray(metadata)) metadata = [];

      const createdDocuments = await prisma.$transaction(async (tx) => {
        const created = [];
        for (let index = 0; index < uploadedFiles.length; index += 1) {
          const file = uploadedFiles[index];
          const meta = metadata[index] || {};
          const category = String(meta.category || req.body?.category || "OTHER_EXIT_DOCUMENT")
            .trim()
            .toUpperCase();

          if (!EXIT_DOCUMENT_TYPES[category]) {
            throw Object.assign(new Error("Select a valid exit document type."), {
              statusCode: 400,
              code: "INVALID_EXIT_DOCUMENT_TYPE",
            });
          }

          const document = await tx.employeeDocument.create({
            data: {
              organizationId: req.auth.organizationId,
              employeeId: exitProcess.employeeId,
              exitProcessId: exitProcess.id,
              category,
              originalName: file.originalname,
              storedName: file.filename,
              mimeType: file.mimetype,
              sizeBytes: file.size,
              storagePath: file.path,
              notes: meta.notes ? String(meta.notes).trim() : null,
              uploadedByUserId: req.auth.userId || null,
            },
          });
          created.push(document);
        }

        await tx.organizationAudit.create({
          data: {
            organizationId: req.auth.organizationId,
            actorUserId: req.auth.userId || null,
            entityType: "EmployeeExitProcess",
            entityId: exitProcess.id,
            action: "EXIT_DOCUMENTS_UPLOADED",
            newValue: {
              documentIds: created.map((document) => document.id),
              documents: created.map((document) => ({
                id: document.id,
                category: document.category,
                originalName: document.originalName,
              })),
              employeeId: exitProcess.employeeId,
              totalDocumentsAfterUpload: currentCount + created.length,
            },
            reason: "Exit supporting documents uploaded",
          },
        });

        return created;
      });

      return res.status(201).json({
        status: "success",
        message: `${createdDocuments.length} exit document${createdDocuments.length === 1 ? "" : "s"} uploaded successfully.`,
        data: createdDocuments.map(mapExitDocument),
        limit: MAX_EXIT_DOCUMENTS,
        totalCount: currentCount + createdDocuments.length,
      });
    } catch (error) {
      uploadedFiles.forEach((file) => file?.path && fs.unlink(file.path, () => {}));
      console.error("Upload exit document error:", error);
      return res.status(error.statusCode || 500).json({
        status: "error",
        code: error.code,
        message: error.message || "Unable to upload exit documents.",
      });
    }
  }
);

router.delete(
  "/:id/documents/:documentId",
  requirePermission("employees.update"),
  async (req, res) => {
    try {
      const document = await prisma.employeeDocument.findFirst({
        where: {
          id: req.params.documentId,
          organizationId: req.auth.organizationId,
          exitProcessId: req.params.id,
        },
      });
      if (!document) {
        return res.status(404).json({ status: "error", message: "Exit document not found." });
      }

      await prisma.$transaction(async (tx) => {
        await tx.employeeDocument.delete({ where: { id: document.id } });
        await tx.organizationAudit.create({
          data: {
            organizationId: req.auth.organizationId,
            actorUserId: req.auth.userId || null,
            entityType: "EmployeeExitProcess",
            entityId: req.params.id,
            action: "EXIT_DOCUMENT_DELETED",
            previousValue: {
              documentId: document.id,
              category: document.category,
              originalName: document.originalName,
            },
            reason: "Exit supporting document deleted",
          },
        });
      });

      if (document.storagePath && fs.existsSync(document.storagePath)) {
        fs.unlink(document.storagePath, () => {});
      }

      return res.json({ status: "success", message: "Exit document deleted." });
    } catch (error) {
      console.error("Delete exit document error:", error);
      return res.status(500).json({ status: "error", message: "Unable to delete exit document." });
    }
  }
);

router.get("/register", requirePermission("employees.view"), async (req, res) => {
  try {
    const data = await getExitRegister(prisma, req.auth.organizationId);
    return res.json({ status: "success", data });
  } catch (error) {
    console.error("Load exit register error:", error);
    return res.status(500).json({ status: "error", message: "Unable to load the exit register." });
  }
});

const EXIT_TYPES = {
  RESIGNATION: "RESIGNED",
  TERMINATION: "TERMINATED",
  RETIREMENT: "RETIRED",
  END_OF_CONTRACT: "INACTIVE",
  REDUNDANCY: "TERMINATED",
  JOB_ABANDONMENT: "INACTIVE",
  OTHER: "INACTIVE",
};

const DEFAULT_CLEARANCE = {
  assetsReturned: false,
  accessDisabled: false,
  handoverCompleted: false,
  financeCleared: false,
  payrollCleared: false,
  hrCleared: false,
};

function text(value) {
  const result = String(value || "").trim();
  return result || null;
}

function date(value) {
  if (!value) return null;
  const result = new Date(value);
  return Number.isNaN(result.getTime()) ? null : result;
}

function clearance(value) {
  return {
    ...DEFAULT_CLEARANCE,
    ...(value && typeof value === "object" ? value : {}),
  };
}

function isClear(value) {
  return Object.values(clearance(value)).every(Boolean);
}

function serialize(record) {
  return {
    ...record,
    clearance: clearance(record.clearance),
    clearanceComplete: isClear(record.clearance),
  };
}

router.get(
  "/",
  requirePermission("employees.view"),
  async (req, res) => {
    try {
      const data = await prisma.employeeExitProcess.findMany({
        where: { organizationId: req.auth.organizationId },
        include: {
          employee: {
            include: {
              department: true,
              designation: true,
              location: true,
            },
          },
          initiatedBy: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
          completedBy: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
        orderBy: [{ status: "asc" }, { lastWorkingDay: "asc" }],
      });

      return res.json({
        status: "success",
        data: data.map(serialize),
      });
    } catch (error) {
      console.error("Load exit processes error:", error);
      return res.status(500).json({
        status: "error",
        message: "Unable to load employee exits.",
      });
    }
  }
);

router.get("/notice-entitlement/:employeeId", requirePermission("employees.update"), async (req, res, next) => {
  if (!usesSeparateExitWorkflow(req)) return res.sendStatus(404);
  try {
    const data = await employeeNotice(prisma, req.auth, req.params.employeeId, req.query);
    if (data.error) return res.status(400).json({ status: "error", message: data.error });
    return res.json({ status: "success", data });
  } catch (error) { return next(error); }
});

router.get("/termination-options/:employeeId", requirePermission("employees.update"), async (req, res) => {
  const { organizationId, activeLocationId, locationScope, availableLocations = [] } = req.auth;
  const locationFilter = activeLocationId
    ? { locationId: activeLocationId }
    : locationScope === "ALL_LOCATIONS" ? {} : { locationId: { in: availableLocations.map(({ id }) => id) } };
  try {
    const employee = await prisma.employee.findFirst({
      where: { id: req.params.employeeId, organizationId, ...locationFilter }, select: { id: true, locationId: true },
    });
    if (!employee) return res.status(404).json({ status: "error", message: "Employee not found." });

    const [authorities, cases] = await Promise.all([
      usesSeparateExitWorkflow(req) ? separationAuthorities(prisma, organizationId, employee.locationId) : prisma.user.findMany({
        where: { organizationId, isActive: true, accessSuspendedAt: null },
        select: { id: true, firstName: true, lastName: true, email: true },
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      }),
      prisma.disciplinaryCase.findMany({
        where: { organizationId, employeeId: employee.id, ...(usesSeparateExitWorkflow(req) ? {} : { status: "CLOSED" }) },
        select: { id: true, caseNumber: true, decidedAt: true },
        orderBy: { decidedAt: "desc" },
      }),
    ]);
    return res.json({ status: "success", data: { reasonClasses: REASON_CLASSES, authorities, cases } });
  } catch (error) {
    console.error("Load termination options error:", error);
    return res.status(500).json({ status: "error", message: "Unable to load termination approval options." });
  }
});

router.post(
  "/",
  requirePermission("employees.update"),
  async (req, res) => {
    try {
      const organizationId = req.auth.organizationId;
      const employeeId = text(req.body?.employeeId);
      const exitType = String(req.body?.exitType || "").trim().toUpperCase();
      const lastWorkingDay = date(req.body?.lastWorkingDay);
      let noticeStatus = text(req.body?.noticeStatus) || "IN_PROGRESS";
      const entitledNoticeDaysRaw = req.body?.entitledNoticeDays;
      let entitledNoticeDays =
        entitledNoticeDaysRaw === "" || entitledNoticeDaysRaw == null
          ? null
          : Number(entitledNoticeDaysRaw);
      const reason = text(req.body?.reason);
      const isTermination = EXIT_TYPES[exitType] === "TERMINATED";
      const terminationReasonClass = isTermination ? text(req.body?.terminationReasonClass)?.toUpperCase() || null : null;
      let terminationAuthorityUserId = isTermination ? text(req.body?.terminationAuthorityUserId) : null;
      const disciplinaryCaseId = ["MISCONDUCT", "PERFORMANCE"].includes(terminationReasonClass) ? text(req.body?.disciplinaryCaseId) : null;

      if (!employeeId) {
        return res.status(400).json({ status: "error", message: "Select an employee." });
      }

      if (!Object.prototype.hasOwnProperty.call(EXIT_TYPES, exitType)) {
        return res.status(400).json({ status: "error", message: "Select a valid exit type." });
      }

      if (!lastWorkingDay) {
        return res.status(400).json({ status: "error", message: "Enter the last working day." });
      }

      const employee = await prisma.employee.findFirst({
        where: { id: employeeId, organizationId },
      });

      if (!employee) {
        return res.status(404).json({ status: "error", message: "Employee not found." });
      }

      if (usesSeparateExitWorkflow(req) && (["RESIGNATION", "TERMINATION"].includes(exitType) || isPartTimeExitNoticeExempt(employee.employmentType, exitType))) {
        const terms = await employeeNotice(prisma, req.auth, employeeId, { ...req.body, exitType });
        if (terms.error) return res.status(400).json({ status: "error", message: terms.error });
        if (terms.exempt) {
          entitledNoticeDays = 0;
          noticeStatus = "NOT_REQUIRED";
        } else {
          if (entitledNoticeDays != null && entitledNoticeDays !== terms.days) {
            return res.status(409).json({ status: "error", message: "Notice entitlement changed. Refresh and review before submitting." });
          }
          entitledNoticeDays = terms.days;
        }
      }

      if (
        entitledNoticeDays != null &&
        (!Number.isInteger(entitledNoticeDays) || entitledNoticeDays < 0)
      ) {
        return res.status(400).json({
          status: "error",
          message: "Entitled notice period must be a whole number of days.",
        });
      }

      if (
        !["WAIVED", "NOT_REQUIRED"].includes(String(noticeStatus).toUpperCase()) &&
        (!Number.isInteger(entitledNoticeDays) || entitledNoticeDays <= 0)
      ) {
        return res.status(400).json({
          status: "error",
          message: "Enter the employee's entitled notice period in days.",
        });
      }

      if (!reason) {
        return res.status(400).json({ status: "error", message: "Enter the reason for exit." });
      }
      if (EXIT_TYPES[exitType] === "TERMINATED" && (!terminationReasonClass || !terminationAuthorityUserId)) {
        return res.status(400).json({ status: "error", code: "TERMINATION_GOVERNANCE_INPUT_REQUIRED", message: "Termination reason class and approving authority are required." });
      }

      let authorityEmployeeId = null;
      if (EXIT_TYPES[exitType] === "TERMINATED") {
        if (!REASON_CLASSES.includes(terminationReasonClass)) {
          return res.status(400).json({ status: "error", message: "Select a supported termination reason class." });
        }
        const authority = usesSeparateExitWorkflow(req)
          ? (await separationAuthorities(prisma, organizationId, employee.locationId)).find(a => a.id === terminationAuthorityUserId)
          : await prisma.user.findFirst({
          where: { id: terminationAuthorityUserId, organizationId, isActive: true, accessSuspendedAt: null }, select: { id: true },
        });
        if (!authority) return res.status(400).json({ status: "error", message: "Select an eligible approving authority for this location." });
        if (usesSeparateExitWorkflow(req)) {
          authorityEmployeeId = authority.employeeId;
          terminationAuthorityUserId = authority.userId;
        }
        if (["MISCONDUCT", "PERFORMANCE"].includes(terminationReasonClass) && (!usesSeparateExitWorkflow(req) || disciplinaryCaseId)) {
          const linkedCase = disciplinaryCaseId && await prisma.disciplinaryCase.findFirst({
            where: { id: disciplinaryCaseId, organizationId, employeeId, ...(usesSeparateExitWorkflow(req) ? {} : { status: "CLOSED" }) }, select: { id: true },
          });
          if (!linkedCase) return res.status(400).json({ status: "error", message: usesSeparateExitWorkflow(req) ? "Select a case belonging to this employee or clear the optional link." : "Select a closed disciplinary or performance case for this employee." });
        }
      }

      if (["RESIGNED","TERMINATED","RETIRED","INACTIVE"].includes(employee.status)) {
        return res.status(409).json({
          status: "error",
          message: "This employee is already in an exited or inactive status.",
        });
      }

      const existing = await prisma.employeeExitProcess.findFirst({
        where: {
          organizationId,
          employeeId,
          status: { notIn: ["COMPLETED", "CANCELLED"] },
        },
      });

      if (existing) {
        return res.status(409).json({
          status: "error",
          message: "This employee already has an active exit process.",
        });
      }

      const data = await prisma.employeeExitProcess.create({
        data: {
          organizationId,
          employeeId,
          exitType,
          targetStatus: EXIT_TYPES[exitType],
          noticeDate: date(req.body?.noticeDate),
          noticeStatus,
          entitledNoticeDays,
          lastWorkingDay,
          reason,
          notes: text(req.body?.notes),
          clearance: DEFAULT_CLEARANCE,
          status: "IN_PROGRESS",
          initiatedByUserId: req.auth.userId || null,
          terminationReasonClass,
          terminationAuthorityUserId,
          terminationAuthorityEmployeeId: authorityEmployeeId,
          disciplinaryCaseId,
        },
        include: {
          employee: {
            include: {
              department: true,
              designation: true,
              location: true,
            },
          },
        },
      });

      return res.status(201).json({
        status: "success",
        message: "Employee exit process initiated successfully.",
        data: serialize(data),
      });
    } catch (error) {
      console.error("Create exit process error:", error);
      return res.status(500).json({
        status: "error",
        message: "Unable to initiate employee exit.",
      });
    }
  }
);

router.patch(
  "/:id",
  requirePermission("employees.update"),
  async (req, res) => {
    try {
      const organizationId = req.auth.organizationId;
      const existing = await prisma.employeeExitProcess.findFirst({
        where: { id: req.params.id, organizationId },
      });

      if (!existing) {
        return res.status(404).json({ status: "error", message: "Exit process not found." });
      }

      if (["COMPLETED", "CANCELLED"].includes(existing.status)) {
        return res.status(409).json({
          status: "error",
          message: "Completed or cancelled exit processes cannot be edited.",
        });
      }

      const nextClearance = clearance({
        ...clearance(existing.clearance),
        ...(req.body?.clearance || {}),
      });

      const data = await prisma.employeeExitProcess.update({
        where: { id: existing.id },
        data: {
          clearance: nextClearance,
          status: isClear(nextClearance) ? "READY_TO_COMPLETE" : "IN_PROGRESS",
        },
        include: {
          employee: {
            include: {
              department: true,
              designation: true,
              location: true,
            },
          },
        },
      });

      return res.json({
        status: "success",
        message: "Exit clearance updated successfully.",
        data: serialize(data),
      });
    } catch (error) {
      console.error("Update exit process error:", error);
      return res.status(500).json({
        status: "error",
        message: "Unable to update exit process.",
      });
    }
  }
);

router.post(
  "/:id/cancel",
  requirePermission("employees.update"),
  async (req, res) => {
    try {
      const organizationId =
        req.auth.organizationId;

      const cancellationReason =
        String(
          req.body?.cancellationReason ||
            ""
        ).trim();

      if (!cancellationReason) {
        return res.status(400).json({
          status: "error",
          message:
            "A cancellation reason is required.",
        });
      }

      const exitProcess =
        await prisma.employeeExitProcess.findFirst({
          where: {
            id: req.params.id,
            organizationId,
          },
        });

      if (!exitProcess) {
        return res.status(404).json({
          status: "error",
          message:
            "Exit process not found.",
        });
      }

      if (
        exitProcess.status ===
        "COMPLETED"
      ) {
        return res.status(409).json({
          status: "error",
          message:
            "A completed exit cannot be cancelled.",
        });
      }

      if (
        exitProcess.status ===
        "CANCELLED"
      ) {
        return res.status(409).json({
          status: "error",
          message:
            "This exit process is already cancelled.",
        });
      }

      const cancelled =
        await prisma.employeeExitProcess.update({
          where: {
            id:
              exitProcess.id,
          },
          data: {
            status:
              "CANCELLED",
            cancellationReason,
            cancelledAt:
              new Date(),
            cancelledByUserId:
              req.auth.userId ||
              null,
          },
          include: {
            employee: {
              include: {
                department: true,
                designation: true,
                location: true,
              },
            },
          },
        });

      return res.json({
        status: "success",
        message:
          "Exit processing cancelled successfully.",
        data:
          serialize(cancelled),
      });
    } catch (error) {
      console.error(
        "Cancel exit process error:",
        error
      );

      return res.status(500).json({
        status: "error",
        message:
          "Unable to cancel exit processing.",
      });
    }
  }
);
router.post("/:id/restore", requirePermission("employees.update"), requirePermission("payroll.manage"), async (req,res) => {
  const {organizationId,userId,roles,organization,locationScope,availableLocations,activeLocationId}=req.auth;
  const headHr=(roles||[]).some(role=>["head hr","head of hr","head hr/admin","head of hr/admin","head hr & admin","head of hr & admin","head hr and admin","head of hr and admin","head of human resources","head of human resources & administration"].includes(String(role).trim().toLowerCase().replace(/\s+/g," ")));
  if(organization?.slug!=="zermatt-liquor-limited" || !headHr || !userId) return res.status(403).json({status:"error",message:"Only Zermatt Head HR may restore a completed exit."});
  const reason=String(req.body?.reason||"").trim();
  if(!reason || reason.length>2000) return res.status(400).json({status:"error",message:"A restoration reason of up to 2000 characters is required."});
  const reject=(message)=>{const error=new Error(message);error.statusCode=409;throw error;};
  try{
    const restored=await prisma.$transaction(async tx=>{
      const exit=await tx.employeeExitProcess.findFirst({where:{id:req.params.id,organizationId},include:{employee:true,settlement:true}});
      if(!exit || exit.status!=="COMPLETED") reject("A completed exit is required.");
      const employee=exit.employee;
      if((activeLocationId && employee.locationId!==activeLocationId) || (locationScope!=="ALL_LOCATIONS" && !(availableLocations||[]).some(x=>x.id===employee.locationId))) reject("Employee is outside your authorized branch.");
      if(employee.status!==exit.targetStatus || !employee.exitDate || +new Date(employee.exitDate)!==+new Date(exit.lastWorkingDay)) reject("Employee status or exit date has changed. Review employment history.");
      if(exit.settlement || !["NOT_STARTED","PENDING"].includes(exit.financialStatus) || exit.finalClosureAt) reject("Financial settlement reconciliation is required before restoration.");
      if(await tx.employeeExitProcess.count({where:{organizationId,employeeId:employee.id,id:{not:exit.id},status:{not:"CANCELLED"},createdAt:{gte:exit.createdAt}}})) reject("A newer exit exists.");
      const event=await tx.employeeLifecycleEvent.findFirst({where:{organizationId,employeeId:employee.id},orderBy:[{createdAt:"desc"},{id:"desc"}]});
      if(!event || event.eventType!=="EXITED" || +new Date(event.effectiveDate)!==+new Date(exit.lastWorkingDay) || !["ACTIVE","PROBATION"].includes(event.previousStatus)) reject("The original employment status cannot safely be restored automatically.");
      const episode=await tx.employeeEmploymentEpisode.findFirst({where:{organizationId,employeeId:employee.id},orderBy:{sequenceNumber:"desc"}});
      if(!episode?.endDate || +new Date(episode.endDate)!==+new Date(exit.lastWorkingDay) || episode.endStatus!==exit.targetStatus) reject("The original employment episode requires review.");
      const changed=await tx.employeeExitProcess.updateMany({where:{id:exit.id,organizationId,status:"COMPLETED"},data:{status:"CANCELLED",cancellationReason:reason,cancelledAt:new Date(),cancelledByUserId:userId,financialStatus:"NOT_STARTED"}});
      if(changed.count!==1) reject("Exit changed concurrently.");
      await tx.employee.update({where:{id:employee.id},data:{status:event.previousStatus,exitDate:null}});
      await tx.employeeEmploymentEpisode.update({where:{id:episode.id},data:{endDate:null,endStatus:null,endReason:null,endDepartmentId:null,endDesignationId:null,endLocationId:null}});
      await tx.employeeLifecycleEvent.create({data:{organizationId,employeeId:employee.id,eventType:"REINSTATED",effectiveDate:new Date(),previousStatus:employee.status,newStatus:event.previousStatus,reason,notes:"Cancelled completed exit "+exit.id,performedByUserId:userId}});
      await tx.organizationAudit.create({data:{organizationId,actorUserId:userId,entityType:"EmployeeExitProcess",entityId:exit.id,action:"COMPLETED_EXIT_RESTORED",previousValue:{status:exit.status,employeeStatus:employee.status,exitDate:employee.exitDate.toISOString(),episodeId:episode.id,endReason:episode.endReason},newValue:{status:"CANCELLED",employeeStatus:event.previousStatus,employeeId:employee.id,episodeId:episode.id,accessAndReportingReviewRequired:true},reason}});
      return {employeeNumber:employee.employeeNumber,status:event.previousStatus};
    },{isolationLevel:"Serializable"});
    return res.json({status:"success",message:"Employee restored. Review ESS access, reporting assignments and draft payroll before approval.",data:restored});
  }catch(error){if(error.statusCode===409 || error.code==="P2034")return res.status(409).json({status:"error",message:error.statusCode===409?error.message:"Concurrent update; retry after reviewing the record."});console.error("Restore exit failed",error);return res.status(500).json({status:"error",message:"Unable to restore employee."});}
});

router.post(
  "/:id/complete",
  requirePermission("employees.update"),
  async (req, res) => {
    try {
      const organizationId = req.auth.organizationId;

      const exitProcess = await prisma.employeeExitProcess.findFirst({
        where: { id: req.params.id, organizationId },
        include: {
          employee: { include: { user: true } },
        },
      });

      if (!exitProcess) {
        return res.status(404).json({ status: "error", message: "Exit process not found." });
      }

      if (exitProcess.status === "CANCELLED") {
        return res.status(409).json({
          status: "error",
          message: "A cancelled exit process cannot be completed.",
        });
      }

      if (exitProcess.status === "COMPLETED") {
        return res.status(409).json({
          status: "error",
          message: "This exit process is already completed.",
        });
      }

      if (!isClear(exitProcess.clearance)) {
        return res.status(409).json({
          status: "error",
          message: "Complete all exit clearance items before finalizing the exit.",
        });
      }

      if (exitProcess.lastWorkingDay > new Date()) {
        return res.status(409).json({
          status: "error",
          message: "The exit cannot be finalized before the employee's last working day.",
        });
      }

      const completed = await prisma.$transaction(async (tx) => {
        const employee = await tx.employee.findFirst({
          where: { id: exitProcess.employeeId, organizationId },
        });
        if (exitProcess.targetStatus === "TERMINATED") {
          await assertTerminationReady(tx, {
            organizationId,
            employeeId: employee.id,
            reasonClass: exitProcess.terminationReasonClass,
            authorityUserId: exitProcess.terminationAuthorityUserId,
            authorityEmployeeId: exitProcess.terminationAuthorityEmployeeId,
            disciplinaryCaseId: exitProcess.disciplinaryCaseId,
            requireCompletedCase: !usesSeparateExitWorkflow(req),
            effectiveDate: exitProcess.lastWorkingDay,
          });
        }

        const episode = await tx.employeeEmploymentEpisode.findFirst({
          where: {
            organizationId,
            employeeId: employee.id,
            endDate: null,
          },
          orderBy: { sequenceNumber: "desc" },
        });

        await tx.employee.update({
          where: { id: employee.id },
          data: {
            status: exitProcess.targetStatus,
            exitDate: exitProcess.lastWorkingDay,
          },
        });

        if (episode) {
          await tx.employeeEmploymentEpisode.update({
            where: { id: episode.id },
            data: {
              endDate: exitProcess.lastWorkingDay,
              endStatus: exitProcess.targetStatus,
              endReason: exitProcess.reason,
              endDepartmentId: employee.departmentId,
              endDesignationId: employee.designationId,
              endLocationId: employee.locationId,
              notes: exitProcess.notes,
            },
          });
        }

        await tx.employeeLifecycleEvent.create({
          data: {
            organizationId,
            employeeId: employee.id,
            eventType: "EXITED",
            effectiveDate: exitProcess.lastWorkingDay,
            previousStatus: employee.status,
            newStatus: exitProcess.targetStatus,
            previousDepartmentId: employee.departmentId,
            newDepartmentId: employee.departmentId,
            previousDesignationId: employee.designationId,
            newDesignationId: employee.designationId,
            fromLocationId: employee.locationId,
            toLocationId: employee.locationId,
            reason: exitProcess.reason,
            notes: exitProcess.notes,
            performedByUserId: req.auth.userId || null,
          },
        });

        if (exitProcess.employee?.user?.id) {
          await tx.user.update({
            where: { id: exitProcess.employee.user.id },
            data: { isActive: false },
          });
        }

        await closeLineManagerAssignmentsForExit(tx, {
          organizationId,
          employeeId: employee.id,
          effectiveTo: exitProcess.lastWorkingDay,
          performedByUserId: req.auth.userId || null,
        });

        return tx.employeeExitProcess.update({
          where: { id: exitProcess.id },
          data: {
            status: "COMPLETED",
            financialStatus: "PENDING",
            completedAt: new Date(),
            completedByUserId: req.auth.userId || null,
          },
          include: {
            employee: {
              include: {
                department: true,
                designation: true,
                location: true,
              },
            },
          },
        });
      });

      return res.json({
        status: "success",
        message: "Employee exit completed successfully.",
        data: serialize(completed),
      });
    } catch (error) {
      if (error?.code) return res.status(error.statusCode || 409).json({ status: "error", code: error.code, message: error.message, details: error.details });
      console.error("Complete exit process error:", error);
      return res.status(500).json({
        status: "error",
        message: error?.message || "Unable to complete employee exit.",
      });
    }
  }
);


function settlementWorkflowError(res, error) {
  const expected = Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode < 500;
  if (!expected) console.error("Exit settlement operation failed:", error);
  return res.status(expected ? error.statusCode : 500).json({
    status: "error",
    code: expected ? error.code : "EXIT_SETTLEMENT_OPERATION_FAILED",
    message: expected ? error.message : "Unable to complete the exit settlement operation. Please retry or contact support.",
    ...(expected && error.details ? { details: error.details } : {}),
  });
}

function separationLetterError(res, error) {
  const expected = Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode < 500;
  if (!expected) console.error("Separation letter operation failed:", error);
  return res.status(expected ? error.statusCode : 500).json({
    status: "error",
    code: expected ? error.code : "SEPARATION_LETTER_OPERATION_FAILED",
    message: expected ? error.message : "Unable to complete the separation letter operation. Please try again.",
  });
}

router.get("/separation-letters/pending", requirePermission("employees.view"), async (req, res) => {
  try { return res.json({ status: "success", data: await separationLetters.pendingSeparationLetters(prisma, req) }); }
  catch (error) { return separationLetterError(res, error); }
});

router.get("/:id/separation-letter", requirePermission("employees.update"), async (req, res) => {
  try { return res.json({ status: "success", data: await separationLetters.getSeparationLetter(prisma, req, req.params.id) }); }
  catch (error) { return separationLetterError(res, error); }
});

const separationEvidenceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 2, fields: 1, fieldSize: 65536 },
}).fields([{ name: "evidenceFile", maxCount: 1 }, { name: "signatureFile", maxCount: 1 }]);

router.get("/:id/separation-letter/evidence", requirePermission("employees.update"), async (req, res) => {
  try {
    const evidence = await separationLetters.getSeparationLetterEvidence(prisma, req, req.params.id, req.query.revision);
    res.set("Cache-Control", "private, no-store");
    res.set("X-Content-Type-Options", "nosniff");
    return res.attachment(evidence.fileName).type(evidence.contentType).send(Buffer.from(evidence.content));
  } catch (error) { return separationLetterError(res, error); }
});

router.post("/:id/separation-letter/submit", requirePermission("employees.update"), (req, res, next) => {
  separationEvidenceUpload(req, res, error => {
    if (error) return res.status(400).json({ status: "error", message: "Upload one PDF, PNG or JPEG evidence file, no larger than 5 MB." });
    return next();
  });
}, async (req, res) => {
  try {
    let input = req.body;
    if (req.is("multipart/form-data")) {
      try { input = JSON.parse(req.body?.letterData || ""); }
      catch { return res.status(400).json({ status: "error", message: "The separation letter submission is invalid." }); }
    }
    return res.json({ status: "success", data: await separationLetters.changeSeparationLetter(prisma, req, req.params.id, input, false, req.files?.evidenceFile?.[0], req.files?.signatureFile?.[0]) });
  } catch (error) { return separationLetterError(res, error); }
});

router.post("/:id/separation-letter/approve", requirePermission("employees.update"), (req, res, next) => {
  separationEvidenceUpload(req, res, error => {
    if (error || req.files?.evidenceFile?.length) return res.status(400).json({ status: "error", message: "Upload only a PNG or JPEG signature image for approval." });
    return next();
  });
}, async (req, res) => {
  try {
    let input = req.body;
    if (req.is("multipart/form-data")) {
      try { input = JSON.parse(req.body?.letterData || ""); }
      catch { return res.status(400).json({ status: "error", message: "The separation letter approval is invalid." }); }
    }
    return res.json({ status: "success", data: await separationLetters.changeSeparationLetter(prisma, req, req.params.id, input, true, null, req.files?.signatureFile?.[0]) });
  }
  catch (error) { return separationLetterError(res, error); }
});

router.get("/additional-letters/pending", requirePermission("employees.view"), async (req,res) => {
  try { res.set("Cache-Control", "private, no-store"); return res.json({status:"success",data:await additionalExitLetters.pendingLetters(prisma,req)}); }
  catch (error) { return separationLetterError(res,error); }
});
router.get("/:id/additional-letter/:kind", requirePermission("employees.update"), async (req, res) => {
  try {
    res.set("Cache-Control", "private, no-store");
    return res.json({ status: "success", data: await additionalExitLetters.getLetter(prisma, req, req.params.id, req.params.kind) });
  } catch (error) { return separationLetterError(res, error); }
});
router.post("/:id/additional-letter/:kind/:action", requirePermission("employees.update"), (req, res, next) => {
  separationEvidenceUpload(req, res, error => {
    if (error || req.files?.evidenceFile?.length) return res.status(400).json({ status: "error", message: "Upload only a PNG or JPEG signature image." });
    return next();
  });
}, async (req, res) => {
  try {
    if (!["submit", "approve"].includes(req.params.action)) return res.status(404).json({ status: "error", message: "Unknown letter action." });
    let input = req.body;
    if (req.is("multipart/form-data")) {
      try { input = JSON.parse(req.body?.letterData || ""); }
      catch { return res.status(400).json({ status: "error", message: "Invalid letter submission." }); }
    }
    res.set("Cache-Control", "private, no-store");
    return res.json({ status: "success", data: await additionalExitLetters.changeLetter(prisma, req, req.params.id, req.params.kind, input, req.params.action === "approve", req.files?.signatureFile?.[0]) });
  } catch (error) { return separationLetterError(res, error); }
});

router.get("/:id/settlement/preview", requirePermission("employees.view"), async (req, res) => {
  try {
    return res.json({
      status: "success",
      data: await settlements.getSettlementPreview({
        organizationId: req.auth.organizationId,
        exitProcessId: req.params.id,
        input: {
          unusedAnnualLeaveDays: req.query?.unusedAnnualLeaveDays,
          bonusGift: req.query?.bonusGift,
          noticePayDays: req.query?.noticePayDays,
          previousSalaryShortPaid: req.query?.previousSalaryShortPaid,
          entitledNoticeDays: req.query?.entitledNoticeDays,
          unreturnedUniform: req.query?.unreturnedUniform,
          previousSalaryOverpaid: req.query?.previousSalaryOverpaid,
          componentDeductions: req.query?.componentDeductions,
        },
      }),
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      status: "error",
      code: error.code,
      message: error.message,
      details: error.details,
    });
  }
});

router.get("/:id/settlement", requirePermission("employees.view"), async (req, res) => {
  try { return res.json({ status: "success", data: await settlements.getSettlement({ organizationId: req.auth.organizationId, exitProcessId: req.params.id }) }); }
  catch (error) { return settlementWorkflowError(res, error); }
});
router.post("/:id/settlement/calculate", requirePermission("employees.update"), async (req, res) => {
  try { return res.json({ status: "success", data: await settlements.calculateSettlement({ organizationId: req.auth.organizationId, actorUserId: req.auth.userId, exitProcessId: req.params.id, input: req.body || {} }) }); }
  catch (error) { return settlementWorkflowError(res, error); }
});
router.patch("/:id/settlement/notice-period", requirePermission("employees.update"), async (req, res) => {
  try { return res.json({ status: "success", data: await settlements.updateNoticePeriod({
    organizationId: req.auth.organizationId, actorUserId: req.auth.userId,
    exitProcessId: req.params.id, entitledNoticeDays: req.body?.entitledNoticeDays, noticeDate: req.body?.noticeDate, noticeStatus: req.body?.noticeStatus, reason: req.body?.reason,
  }) }); }
  catch (error) { return settlementWorkflowError(res, error); }
});
router.post("/:id/settlement/reopen", requirePermission("employees.update"), requirePermission("payroll.manage"), async (req, res) => {
  try {
    return res.json({ status: "success", data: await settlements.reopenSettlement({
      organizationId: req.auth.organizationId, actorUserId: req.auth.userId,
      exitProcessId: req.params.id, reason: req.body?.reason, confirmedUnpaid: req.body?.confirmedUnpaid,
    }) });
  } catch (error) { return settlementWorkflowError(res, error); }
});

router.post("/:id/settlement/submit", requirePermission("employees.update"), async (req, res) => {
  try { return res.json({ status: "success", data: await settlements.submitSettlement({ organizationId: req.auth.organizationId, actorUserId: req.auth.userId, exitProcessId: req.params.id }) }); }
  catch (error) { return settlementWorkflowError(res, error); }
});
router.post("/:id/settlement/approve", requirePermission("payroll.manage"), async (req, res) => {
  try { return res.json({ status: "success", data: await settlements.approveSettlement({ organizationId: req.auth.organizationId, actorUserId: req.auth.userId, exitProcessId: req.params.id, notes: req.body?.notes }) }); }
  catch (error) { return settlementWorkflowError(res, error); }
});
router.post("/:id/settlement/payment", requirePermission("payroll.manage"), async (req, res) => {
  try { return res.json({ status: "success", data: await settlements.recordSettlementPayment({ organizationId: req.auth.organizationId, actorUserId: req.auth.userId, exitProcessId: req.params.id, amount: req.body?.amount, notes: req.body?.notes }) }); }
  catch (error) { return settlementWorkflowError(res, error); }
});
router.post("/:id/settlement/waive", requirePermission("payroll.manage"), async (req, res) => {
  try { return res.json({ status: "success", data: await settlements.waiveSettlement({ organizationId: req.auth.organizationId, actorUserId: req.auth.userId, exitProcessId: req.params.id, reason: req.body?.reason }) }); }
  catch (error) { return settlementWorkflowError(res, error); }
});

module.exports = router;

