const express = require("express");
const prisma = require("../config/prisma");
const { requireAuth, requireAnyPermission } = require("../middleware/authMiddleware");
const { getOverview, createRecord, updateRecord, createRequest, updateRequestStatus } = require("../services/documentControlService");

const fs = require("node:fs/promises");
const path = require("node:path");
const router = express.Router();
function employeeScope(auth) {
  const scope = { organizationId: auth.organizationId };
  if (auth.activeLocationId) scope.locationId = auth.activeLocationId;
  else if (auth.locationScope !== "ALL_LOCATIONS") scope.locationId = { in: (auth.availableLocations || []).map(l => l.id) };
  return scope;
}
function canReadUploads(auth) {
  return auth.organization?.slug === "zermatt-liquor-limited" &&
    auth.permissions.includes("employees.view") && auth.permissions.includes("employees.update");
}
async function localFile(file) {
  const folder = file.exitProcessId ? "exit-documents" : "onboarding-documents";
  const root = path.resolve("uploads", folder);
  try {
    if (!file.storagePath || path.dirname(file.storagePath) !== root) return null;
    const actual = await fs.realpath(file.storagePath);
    if (path.dirname(actual) !== root || path.basename(actual) !== file.storedName) return null;
    const stat = await fs.stat(actual);
    return stat.isFile() && stat.size === file.sizeBytes ? actual : null;
  } catch { return null; }
}
async function uploads(auth) {
  if (!canReadUploads(auth)) return [];
  const files = await prisma.employeeDocument.findMany({
    where: { organizationId: auth.organizationId, employee: employeeScope(auth) },
    select: { id:true, originalName:true, category:true, storedName:true, storagePath:true, sizeBytes:true,
      exitProcessId:true, employee:{select:{employeeNumber:true,firstName:true,middleName:true,lastName:true}} },
    orderBy: {createdAt:"desc"},
  });
  return Promise.all(files.map(async file => ({
    id:file.id, kind:"EMPLOYEE_DOCUMENT", title:file.originalName, employeeNumber:file.employee.employeeNumber,
    employeeName:[file.employee.firstName,file.employee.middleName,file.employee.lastName].filter(Boolean).join(" "),
    reference:file.exitProcessId?"Exit":"Onboarding", category:file.category, upload:true,
    status:await localFile(file)?"AVAILABLE":"FILE_UNAVAILABLE",
  })));
}

router.use(requireAuth);

const canView = requireAnyPermission("employees.view", "settings.view", "recruitment.view");
const canManage = requireAnyPermission("employees.manage", "settings.manage", "recruitment.manage", "payroll.manage");

router.get("/uploads/:id/download", canView, async (req,res) => {
  if (!canReadUploads(req.auth)) return res.status(403).json({message:"HR access required."});
  try {
    const file = await prisma.employeeDocument.findFirst({where:{
      id:req.params.id, organizationId:req.auth.organizationId, employee:employeeScope(req.auth),
    }});
    const actual = file && await localFile(file);
    if (!actual) return res.status(404).json({message:"File unavailable. Check the original upload with HR."});
    res.set({"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Type":"application/octet-stream"});
    return res.download(actual, path.basename(file.originalName).replace(/[\\/\r\n]/g,"_"));
  } catch { return res.status(500).json({message:"Unable to retrieve document."}); }
});

router.get("/overview", canView, async (req, res) => {
  try {
    const auth = req.auth;
    const zermatt = auth.organization?.slug === "zermatt-liquor-limited";
    const scoped = zermatt && (auth.activeLocationId || auth.locationScope !== "ALL_LOCATIONS");
    const employees = scoped ? await prisma.employee.findMany({where:employeeScope(auth),select:{employeeNumber:true}}) : [];
    const numbers = new Set(employees.map(e=>e.employeeNumber));
    const visible = row => !scoped || (row.employeeNumber ? numbers.has(row.employeeNumber) :
      row.kind ? !["PRIVATE","CONFIDENTIAL","RESTRICTED"].includes(row.confidentiality) : row.requestedByUserId===auth.userId);
    const data = await getOverview(prisma, auth.organizationId, visible, await uploads(auth));
    data.canManage = ["employees.manage","settings.manage","recruitment.manage","payroll.manage"].some(p=>auth.permissions.includes(p));
    data.zermatt = zermatt;
    return res.json({ status: "success", data });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ status: "error", code: error.code || "DOCUMENT_OVERVIEW_FAILED", message: error.message || "Unable to load document workspace." });
  }
});

router.post("/records", canManage, async (req, res) => {
  try {
    const data = await createRecord(prisma, { organizationId: req.auth.organizationId, actorUserId: req.auth.userId, input: req.body || {} });
    return res.status(201).json({ status: "success", message: "Document record created.", data });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: "error", code: error.code || "DOCUMENT_CREATE_FAILED", message: error.message || "Unable to create document record." });
  }
});

router.put("/records/:recordId", canManage, async (req, res) => {
  try {
    const data = await updateRecord(prisma, { organizationId: req.auth.organizationId, actorUserId: req.auth.userId, recordId: req.params.recordId, input: req.body || {} });
    return res.json({ status: "success", message: "Document record updated.", data });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: "error", code: error.code || "DOCUMENT_UPDATE_FAILED", message: error.message || "Unable to update document record." });
  }
});

router.post("/requests", canView, async (req, res) => {
  try {
    const number=String(req.body?.employeeNumber || "").trim().toUpperCase();
    if (number && req.auth.organization?.slug === "zermatt-liquor-limited" && !await prisma.employee.findFirst({where:{...employeeScope(req.auth),employeeNumber:number},select:{id:true}})) return res.status(404).json({message:"Employee not found in this workspace."});
    const data = await createRequest(prisma, { organizationId: req.auth.organizationId, actorUserId: req.auth.userId, input: req.body || {} });
    return res.status(201).json({ status: "success", message: "Document request created.", data });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: "error", code: error.code || "DOCUMENT_REQUEST_CREATE_FAILED", message: error.message || "Unable to create document request." });
  }
});

router.put("/requests/:requestId/status", canManage, async (req, res) => {
  try {
    const data = await updateRequestStatus(prisma, { organizationId: req.auth.organizationId, actorUserId: req.auth.userId, requestId: req.params.requestId, status: req.body?.status, note: req.body?.note });
    return res.json({ status: "success", message: "Document request updated.", data });
  } catch (error) {
    return res.status(error.statusCode || 400).json({ status: "error", code: error.code || "DOCUMENT_REQUEST_UPDATE_FAILED", message: error.message || "Unable to update document request." });
  }
});

module.exports = router;
