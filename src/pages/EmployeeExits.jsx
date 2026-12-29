import EmployeeStatusBadge from "../components/common/StatusBadge";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FaArrowLeft, FaCheckCircle, FaChevronUp, FaEllipsisH, FaPrint, FaRedo, FaSearch, FaSignOutAlt } from "react-icons/fa";
import { apiRequest } from "../services/api";
import SearchableRegistrySelect from "../components/common/SearchableRegistrySelect";
import useAuthorization from "../hooks/useAuthorization";
import { PrintableReportHeader, PrintableReportFooter } from "../components/reporting/PrintableReportBranding";
import SummaryDismissalLetter from "../components/employees/SummaryDismissalLetter";
import AdditionalExitLetter from "../components/employees/AdditionalExitLetter";
import "./EmployeeExits.css";

const EXIT_TYPES = [
  ["RESIGNATION", "Resignation"],
  ["TERMINATION", "Termination"],
  ["RETIREMENT", "Retirement"],
  ["END_OF_CONTRACT", "End of Contract"],
  ["REDUNDANCY", "Redundancy"],
  ["JOB_ABANDONMENT", "Job Abandonment"],
  ["OTHER", "Other"],
];

const NOTICE_STATUSES = [
  ["IN_PROGRESS", "In Progress"],
  ["SERVED", "Served"],
  ["WAIVED", "Waived"],
  ["NOT_REQUIRED", "Not Required"],
];

const EXIT_DOCUMENT_TYPES = [
  ["RESIGNATION_LETTER", "Resignation Letter"],
  ["TERMINATION_LETTER", "Termination Letter"],
  ["RETIREMENT_NOTICE", "Retirement Notice"],
  ["END_OF_CONTRACT_NOTICE", "End of Contract Notice"],
  ["REDUNDANCY_NOTICE", "Redundancy Notice"],
  ["EXIT_ACCEPTANCE_LETTER", "Exit / Resignation Acceptance Letter"],
  ["CLEARANCE_DOCUMENT", "Exit Clearance Document"],
  ["HANDOVER_DOCUMENT", "Handover Document"],
  ["EXIT_SETTLEMENT_PAYMENT_PROOF", "Exit Settlement Payment Proof"],
  ["OTHER_EXIT_DOCUMENT", "Other Exit Document"],
];

function defaultExitDocumentType(exitType) {
  const map = {
    RESIGNATION: "RESIGNATION_LETTER",
    TERMINATION: "TERMINATION_LETTER",
    JOB_ABANDONMENT: "TERMINATION_LETTER",
    RETIREMENT: "RETIREMENT_NOTICE",
    END_OF_CONTRACT: "END_OF_CONTRACT_NOTICE",
    REDUNDANCY: "REDUNDANCY_NOTICE",
  };
  return map[String(exitType || "").toUpperCase()] || "OTHER_EXIT_DOCUMENT";
}

const CLEARANCE_ITEMS = [
  ["assetsReturned", "Company Assets Returned"],
  ["accessDisabled", "System / Access Disabled"],
  ["handoverCompleted", "Handover Completed"],
  ["financeCleared", "Finance Clearance"],
  ["payrollCleared", "Payroll Clearance"],
  ["hrCleared", "HR Clearance"],
];

const EMPTY_EXIT = {
  exitType: "RESIGNATION",
  terminationReasonClass: "",
  terminationAuthorityUserId: "",
  disciplinaryCaseId: "",
  noticeDate: "",
  noticeStatus: "IN_PROGRESS",
  entitledNoticeDays: "",
  lastWorkingDay: "",
  reason: "",
  notes: "",
};

const EMPTY_REHIRE = {
  status: "ACTIVE",
  effectiveDate: new Date().toISOString().slice(0, 10),
  departmentId: "",
  designationId: "",
  locationId: "",
  reason: "",
  notes: "",
};

const EMPTY_SETTLEMENT = {
  bonusGift: "",
  unusedAnnualLeaveDays: "",
  noticePayDays: "",
  previousSalaryShortPaid: "",
  unreturnedUniform: "",
  previousSalaryOverpaid: "",
  componentDeductions: [],
  currency: "NGN",
  notes: "",
};

function settlementFormFromRecord(record) {
  if (!record) return EMPTY_SETTLEMENT;
  const hrInputs = record.calculationSnapshot?.hrInputs || {};
  return {
    bonusGift: String(hrInputs.bonusGift || ""),
    unusedAnnualLeaveDays: String(hrInputs.unusedAnnualLeaveDays || ""),
    noticePayDays: String(hrInputs.noticePayDays || ""),
    previousSalaryShortPaid: String(hrInputs.previousSalaryShortPaid || ""),
    unreturnedUniform: String(hrInputs.unreturnedUniform || ""),
    previousSalaryOverpaid: String(hrInputs.previousSalaryOverpaid || ""),
    componentDeductions: (hrInputs.componentDeductions || []).map(({ componentCode, amount, reference, confirmed }) => ({ componentCode, amount: String(amount), reference, confirmed })),
    currency: record.currency || "NGN",
    notes: record.calculationSnapshot?.hrSupplementaryNote || "",
  };
}

function previewComponentDeductions(rows = []) {
  return JSON.stringify(rows.filter((row) => row.componentCode && Number(row.amount) > 0 && row.reference.trim() && row.confirmed));
}

function nameOf(employee) {
  return [employee?.firstName, employee?.middleName, employee?.lastName]
    .filter(Boolean)
    .join(" ");
}

function titleCase(value) {
  return String(value || "")
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function dateText(value) {
  if (!value) return "-";
  return new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
  });
}

function employmentDays(hireDate, lastWorkingDay) {
  const start = String(hireDate || "").slice(0, 10);
  const end = String(lastWorkingDay || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return "—";
  const from = Date.parse(`${start}T00:00:00Z`);
  const to = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return "—";
  return `${Math.round((to - from) / 86400000)} days`;
}

function moneyText(value, currency = "NGN") {
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: currency || "NGN",
      maximumFractionDigits: 2,
    }).format(Number(value || 0));
  } catch {
    return `${currency || "NGN"} ${Number(value || 0).toLocaleString()}`;
  }
}

function partTimeEmployeeNoticeExempt(employmentType, exitType) {
  return String(employmentType || "").toLowerCase().replace(/[^a-z]/g, "") === "parttime" && String(exitType || "").toUpperCase() !== "TERMINATION";
}

function calculateNoticePreview({ noticeDate, lastWorkingDay, entitledNoticeDays, noticeStatus, employeeNoticeExempt = false }) {
  const required = employeeNoticeExempt ? 0 : Number(entitledNoticeDays || 0);
  const normalizedStatus = employeeNoticeExempt ? "NOT_REQUIRED" : String(noticeStatus || "").toUpperCase();
  const waived = ["WAIVED", "NOT_REQUIRED"].includes(normalizedStatus);

  if (!lastWorkingDay) {
    return {
      requiredDays: required,
      daysGiven: null,
      deficiencyDays: null,
      excessDays: null,
      waived,
    };
  }

  const start = new Date(noticeDate + "T00:00:00Z");
  const end = new Date(lastWorkingDay + "T00:00:00Z");
  const valid = Boolean(noticeDate) && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime());
  const daysGiven = valid && end > start
    ? Math.floor((end.getTime() - start.getTime()) / 86400000)
    : 0;

  return {
    requiredDays: required,
    daysGiven,
    deficiencyDays: waived ? 0 : Math.max(0, required - daysGiven),
    excessDays: employeeNoticeExempt ? 0 : Math.max(0, daysGiven - required),
    waived,
  };
}


async function printExitSettlementDocument() {
  try {
    const module = await import("../utils/exitSettlementPrint.js");
    await module.default();
  } catch (error) {
    console.error("Unable to open Employee Exit Settlement print view.", error);
    window.alert("Unable to open the Employee Exit Settlement print preview. Please refresh and try again.");
  }
}

export default function EmployeeExits() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const employeeNumber = searchParams.get("employeeNumber");
  const rehireNumber = searchParams.get("rehire");
  const settlementExitId = searchParams.get("settlement");
  const requestedSection = searchParams.get("section");
  const exitSection = ["letters", "settlements"].includes(requestedSection) ? requestedSection : "register";

  const { hasPermission, profile } = useAuthorization();
  const canUpdate = hasPermission("employees.update");
  const canManagePayroll = hasPermission("payroll.manage");

  const [selectedEmployeeRecord,setSelectedEmployeeRecord] = useState(null);
  const [rehireEmployeeRecord,setRehireEmployeeRecord] = useState(null);
  const [exits, setExits] = useState([]);
  const [exitRegister, setExitRegister] = useState([]);
  const [exitRegisterQuery, setExitRegisterQuery] = useState("");
  const [expandedExitAction, setExpandedExitAction] = useState(null);
  const [dismissalLetterExitId, setDismissalLetterExitId] = useState(searchParams.get("letter"));
  const [additionalExitLetter, setAdditionalExitLetter] = useState(null);
  const [additionalPending, setAdditionalPending] = useState({visible:false,rows:[]});
  const [departments, setDepartments] = useState([]);
  const [designations, setDesignations] = useState([]);
  const [locations, setLocations] = useState([]);
  const [exitForm, setExitForm] = useState(EMPTY_EXIT);
  const [terminationOptions, setTerminationOptions] = useState(null);
  const [terminationOptionsReload, setTerminationOptionsReload] = useState(0);
  const partTimeInitiation = profile?.organization?.slug === "zermatt-liquor-limited" && partTimeEmployeeNoticeExempt(selectedEmployeeRecord?.employmentType, exitForm.exitType);
  // Every Zermatt exit type uses the authoritative service-length calculation.
  const autoNotice = profile?.organization?.slug === "zermatt-liquor-limited";
  const [noticeResult, setNoticeResult] = useState(null);
  const noticeUrl = autoNotice && canUpdate && selectedEmployeeRecord?.id && (exitForm.noticeDate || exitForm.lastWorkingDay)
    ? "/api/exits/notice-entitlement/" + encodeURIComponent(selectedEmployeeRecord.id) + "?" +
      new URLSearchParams({ noticeDate: exitForm.noticeDate, lastWorkingDay: exitForm.lastWorkingDay, exitType: exitForm.exitType })
    : null;
  useEffect(() => {
    if (!noticeUrl) { setNoticeResult(null); return; }
    let current = true;
    apiRequest(noticeUrl).then(({ data }) => {
      if (current) setNoticeResult({ url: noticeUrl, ...data });
    }).catch(error => {
      if (current) setNoticeResult({ url: noticeUrl, error: error.message || "Unable to load notice entitlement." });
    });
    return () => { current = false; };
  }, [noticeUrl]);
  const terms = noticeResult?.url === noticeUrl ? noticeResult : null;
  const employeeNoticeExempt = partTimeInitiation || terms?.exempt === true;
  const requiredNotice = employeeNoticeExempt ? 0 : autoNotice ? terms?.days ?? "" : exitForm.entitledNoticeDays;
  const waitingForNotice = autoNotice && requiredNotice === "";
  const noticePreview = calculateNoticePreview({ ...exitForm, entitledNoticeDays: requiredNotice, employeeNoticeExempt });
  const [rehireForm, setRehireForm] = useState(EMPTY_REHIRE);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [cancellationReason, setCancellationReason] = useState("");
  const [exitDocuments, setExitDocuments] = useState([]);
  const [exitDocumentDraft, setExitDocumentDraft] = useState({
    category: defaultExitDocumentType(EMPTY_EXIT.exitType),
    file: null,
    notes: "",
    queue: [],
  });
  const [documentBusy, setDocumentBusy] = useState(false);
  const [settlement, setSettlement] = useState(null);
  const [settlementPreview, setSettlementPreview] = useState(null);
  const [settlementPreviewError, setSettlementPreviewError] = useState("");
  const settlementPreviewRequestId = useRef(0);
  const [settlementForm, setSettlementForm] = useState(EMPTY_SETTLEMENT);
  const [settlementDecisionNotes, setSettlementDecisionNotes] = useState("");
  const [settlementCorrectionReason, setSettlementCorrectionReason] = useState("");
  const [settlementConfirmedUnpaid, setSettlementConfirmedUnpaid] = useState(false);
  const [noticePeriodEditing, setNoticePeriodEditing] = useState(false);
  const [correctedDate, setCorrectedDate] = useState("");
  const [correctedStatus, setCorrectedStatus] = useState("");
  const [noticePeriodDays, setNoticePeriodDays] = useState("");
  const [noticePeriodReason, setNoticePeriodReason] = useState("");
  const [noticeSaveMessage, setNoticeSaveMessage] = useState(null);

  const loadPendingAdditionalLetters = useCallback(async () => {
    try { const result = await apiRequest("/api/exits/additional-letters/pending"); setAdditionalPending(result.data || {visible:false,rows:[]}); }
    catch (error) { setAdditionalPending({visible:false,rows:[],error:error?.message || "Unable to load pending exit letters."}); }
  }, []);
  useEffect(() => {
    if (exitSection === "letters" && profile?.organization?.slug === "zermatt-liquor-limited") loadPendingAdditionalLetters();
  }, [exitSection, profile?.organization?.slug, loadPendingAdditionalLetters]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [exitResult, registerResult, departmentResult, designationResult, locationResult] =
        await Promise.all([
          apiRequest("/api/exits"),
          apiRequest("/api/exits/register"),
          apiRequest("/api/employees/career/departments"),
          apiRequest("/api/employees/career/catalog"),
          apiRequest("/api/location-catalog"),
        ]);

      setExits(exitResult?.data || []);
      setExitRegister(registerResult?.data || []);
      setDepartments((departmentResult?.data || []).filter((item) => item.isActive !== false));
      setDesignations((designationResult?.data || []).filter((item) => item.isActive !== false));
      setLocations((locationResult?.data || []).filter((item) => item.isActive !== false));
    } catch (error) {
      setFeedback(error?.message || "Unable to load exit records.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(loadData, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  useEffect(() => {
    let active = true;
    if (!settlementExitId) {
      return undefined;
    }
    setSettlement(null);
    setSettlementForm(EMPTY_SETTLEMENT);
    setSettlementPreview(null);
    setSettlementCorrectionReason("");
    setSettlementConfirmedUnpaid(false);
    setNoticePeriodEditing(false);
    setNoticePeriodReason("");
    setNoticeSaveMessage(null);
    apiRequest(`/api/exits/${encodeURIComponent(settlementExitId)}/settlement`)
      .then((result) => {
        if (!active) return;
        const record = result?.data || null;
        setSettlement(record);
        if (record) setSettlementForm(settlementFormFromRecord(record));
      })
      .catch((error) => {
        if (active) setFeedback(error?.message || "Unable to load the exit settlement.");
      });
    const requestId = ++settlementPreviewRequestId.current;
    apiRequest(`/api/exits/${encodeURIComponent(settlementExitId)}/settlement/preview`)
      .then((result) => {
        if (!active || requestId !== settlementPreviewRequestId.current) return;
        setSettlementPreview(result?.data || null);
        setSettlementPreviewError(result?.data ? "" : "The settlement preview returned no data.");
      })
      .catch((error) => {
        if (active && requestId === settlementPreviewRequestId.current) {
          setSettlementPreviewError(error?.message || "Unable to load the settlement preview.");
        }
      });
    return () => { active = false; };
  }, [settlementExitId]);

  useEffect(() => {
    if (!settlementExitId) return undefined;
    if (busy || (settlement && !["DRAFT", "CALCULATED", "DISPUTED", "PENDING_APPROVAL"].includes(settlement.status))) return undefined;

    let active = true;
    let pending = false;
    const refreshPreview = () => {
      if (!active || pending || document.visibilityState === "hidden") return;
      pending = true;
      const requestId = ++settlementPreviewRequestId.current;
      const params = new URLSearchParams({
        unusedAnnualLeaveDays: String(settlementForm.unusedAnnualLeaveDays || 0),
        bonusGift: String(settlementForm.bonusGift || 0),
        noticePayDays: String(settlementForm.noticePayDays || 0),
        previousSalaryShortPaid: String(settlementForm.previousSalaryShortPaid || 0),
        unreturnedUniform: String(settlementForm.unreturnedUniform || 0),
        previousSalaryOverpaid: String(settlementForm.previousSalaryOverpaid || 0),
        componentDeductions: previewComponentDeductions(settlementForm.componentDeductions),
      });
      apiRequest(`/api/exits/${encodeURIComponent(settlementExitId)}/settlement/preview?${params.toString()}`)
        .then((result) => {
          if (!active || requestId !== settlementPreviewRequestId.current) return;
          setSettlementPreview(result?.data || null);
          setSettlementPreviewError(result?.data ? "" : "The settlement preview returned no data.");
        })
        .catch((error) => {
          if (active && requestId === settlementPreviewRequestId.current) {
            setSettlementPreview(null);
            setSettlementPreviewError(error?.message || "Unable to refresh the exit settlement preview.");
          }
        })
        .finally(() => { pending = false; });
    };
    const timer = window.setTimeout(refreshPreview, 250);
    // Payroll can be recalculated in another tab or by another HR officer.
    // Refresh the authoritative preview while this editable account remains open.
    const interval = window.setInterval(refreshPreview, 30000);
    window.addEventListener("focus", refreshPreview);
    document.addEventListener("visibilitychange", refreshPreview);

    return () => {
      active = false;
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshPreview);
      document.removeEventListener("visibilitychange", refreshPreview);
    };
  }, [
    settlementExitId,
    settlement?.status,
    busy,
    settlementForm.unusedAnnualLeaveDays,
    settlementForm.bonusGift,
    settlementForm.noticePayDays,
    settlementForm.previousSalaryShortPaid,
    settlementForm.unreturnedUniform,
    settlementForm.previousSalaryOverpaid,
    settlementForm.componentDeductions,
  ]);
  useEffect(() => {
    let active = true;
    if (!employeeNumber) {
      return undefined;
    }

    apiRequest(`/api/employees/${encodeURIComponent(employeeNumber)}`)
      .then((result) => {
        if (active) setSelectedEmployeeRecord(result?.data || null);
      })
      .catch((error) => {
        if (active) {
          setSelectedEmployeeRecord(null);
          setFeedback(error?.message || "Unable to load the selected employee.");
        }
      });

    return () => { active = false; };
  }, [employeeNumber]);

  useEffect(() => {
    let active = true;
    if (!rehireNumber) {
      return undefined;
    }

    apiRequest(`/api/employees/${encodeURIComponent(rehireNumber)}`)
      .then((result) => {
        if (active) setRehireEmployeeRecord(result?.data || null);
      })
      .catch((error) => {
        if (active) {
          setRehireEmployeeRecord(null);
          setFeedback(error?.message || "Unable to load the exited employee.");
        }
      });

    return () => { active = false; };
  }, [rehireNumber]);

  useEffect(() => {
    if (!feedback) return undefined;
    const timer = window.setTimeout(() => setFeedback(""), 4000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const selectedEmployee = selectedEmployeeRecord;

  const terminationEmployeeId = exitForm.exitType === "TERMINATION" ? selectedEmployee?.id : null;
  useEffect(() => {
    if (!canUpdate || !terminationEmployeeId) return;
    let current = true;
    apiRequest("/api/exits/termination-options/" + encodeURIComponent(terminationEmployeeId))
      .then((result) => {
        if (current) setTerminationOptions({ employeeId: terminationEmployeeId, ...result.data });
      })
      .catch((error) => {
        if (current) setTerminationOptions({ employeeId: terminationEmployeeId, error: error.message });
      });
    return () => { current = false; };
  }, [canUpdate, terminationEmployeeId, terminationOptionsReload]);
  const currentTerminationOptions = terminationOptions?.employeeId === terminationEmployeeId ? terminationOptions : null;
  const separateExitWorkflow = profile?.organization?.slug === "zermatt-liquor-limited";
  const linkedCases = currentTerminationOptions?.cases ?? [];
  const linkedCaseUnavailable = currentTerminationOptions?.error
    ? "CHRiS could not load closed cases. Retry loading cases."
    : !currentTerminationOptions
      ? "Loading closed cases for this employee..."
      : !linkedCases.length
        ? "No closed cases are recorded for this employee. Close the relevant case in Disciplinary Procedures before continuing."
        : "";
  const companyNotice = profile?.organization?.slug === "zermatt-liquor-limited" && exitForm.exitType === "TERMINATION";

  const rehireEmployee = rehireEmployeeRecord;

  const activeExit = useMemo(
    () =>
      selectedEmployee
        ? exits.find(
            (item) =>
              item.employeeId === selectedEmployee.id &&
              !["COMPLETED", "CANCELLED"].includes(item.status)
          ) || null
        : null,
    [selectedEmployee, exits]
  );

  const loadExitDocuments = useCallback(async (exitProcessId) => {
    if (!exitProcessId) {
      setExitDocuments([]);
      return;
    }
    const result = await apiRequest(
      `/api/exits/${encodeURIComponent(exitProcessId)}/documents`
    );
    setExitDocuments(result?.data || []);
  }, []);

  async function uploadExitDocument(exitProcessId, draft = exitDocumentDraft) {
    if (!exitProcessId) return null;

    const queuedItems = Array.isArray(draft?.queue) && draft.queue.length
      ? draft.queue
      : draft?.file
        ? [{ file: draft.file, category: draft.category, notes: draft.notes }]
        : [];

    if (!queuedItems.length) return null;

    const body = new FormData();
    queuedItems.forEach((item) => body.append("documents", item.file));
    body.append(
      "metadata",
      JSON.stringify(
        queuedItems.map((item) => ({
          category: item.category || draft.category || "OTHER_EXIT_DOCUMENT",
          notes: item.notes || "",
        }))
      )
    );

    const result = await apiRequest(
      `/api/exits/${encodeURIComponent(exitProcessId)}/documents`,
      { method: "POST", body }
    );
    return result?.data || null;
  }

  async function saveExitDocument() {
    if (!activeExit?.id) {
      setFeedback("Initiate the exit process before uploading additional exit documents.");
      return;
    }
    const queuedCount = exitDocumentDraft.queue?.length || (exitDocumentDraft.file ? 1 : 0);
    if (!queuedCount) {
      setFeedback("Choose one or more exit documents to upload.");
      return;
    }
    if (exitDocuments.length + queuedCount > 10) {
      setFeedback(`Zermatt exit policy allows a maximum of 10 documents. ${10 - exitDocuments.length} upload slot(s) remain.`);
      return;
    }

    setDocumentBusy(true);
    setFeedback("");
    try {
      await uploadExitDocument(activeExit.id);
      setExitDocumentDraft({
        category: defaultExitDocumentType(activeExit.exitType),
        file: null,
        notes: "",
        queue: [],
      });
      await loadExitDocuments(activeExit.id);
      setFeedback(`${queuedCount} exit document${queuedCount === 1 ? "" : "s"} uploaded successfully.`);
    } catch (error) {
      setFeedback(error?.message || "Unable to upload exit document.");
    } finally {
      setDocumentBusy(false);
    }
  }

  async function deleteExitDocument(documentId, exitProcessId = activeExit?.id) {
    if (!exitProcessId || !documentId) return;
    if (!window.confirm("Delete this exit document? This cannot be undone.")) return;

    setDocumentBusy(true);
    setFeedback("");
    try {
      await apiRequest(
        `/api/exits/${encodeURIComponent(exitProcessId)}/documents/${encodeURIComponent(documentId)}`,
        { method: "DELETE" }
      );
      await loadExitDocuments(exitProcessId);
      setFeedback("Exit document deleted.");
    } catch (error) {
      setFeedback(error?.message || "Unable to delete exit document.");
    } finally {
      setDocumentBusy(false);
    }
  }


  useEffect(() => {
    if (!activeExit?.id) {
      setExitDocuments([]);
      return;
    }
    loadExitDocuments(activeExit.id).catch((error) => {
      setFeedback(error?.message || "Unable to load exit documents.");
    });
  }, [activeExit?.id, loadExitDocuments]);

  useEffect(() => {
    if (!settlementExitId) return;
    loadExitDocuments(settlementExitId).catch((error) => {
      setFeedback(error?.message || "Unable to load settlement payment proof.");
    });
  }, [settlementExitId, loadExitDocuments]);

  const exitedEmployees = exitRegister;
  const filteredExitedEmployees = useMemo(() => filterExitedEmployees(exitedEmployees, exitRegisterQuery), [exitedEmployees, exitRegisterQuery]);

  const settlementExit = useMemo(
    () => exitedEmployees.find((employee) => employee.exitProcess?.id === settlementExitId) || null,
    [exitedEmployees, settlementExitId]
  );

  const rehireDesignationOptions = useMemo(
    () =>
      designations.filter(
        (item) => String(item.departmentId || "") === String(rehireForm.departmentId || "")
      ),
    [designations, rehireForm.departmentId]
  );

  useEffect(() => {
    if (!rehireEmployee) return;

    const departmentId =
      departments.some((item) => item.id === rehireEmployee.department?.id)
        ? rehireEmployee.department.id
        : "";

    const designationId =
      designations.some(
        (item) =>
          item.id === rehireEmployee.designation?.id &&
          item.departmentId === departmentId
      )
        ? rehireEmployee.designation.id
        : "";

    const locationId =
      locations.some((item) => item.id === rehireEmployee.location?.id)
        ? rehireEmployee.location.id
        : "";

    const timer = window.setTimeout(() => {
      setRehireForm((current) => ({
        ...current,
        departmentId,
        designationId,
        locationId,
      }));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [rehireEmployee, departments, designations, locations]);

  function setExitField(name, value) {
    setExitForm((current) => ({
      ...current,
      [name]: value,
      ...(name === "exitType" ? { terminationReasonClass: "", terminationAuthorityUserId: "", disciplinaryCaseId: "" } : {}),
    }));
    if (name === "exitType") {
      setExitDocumentDraft((current) => ({
        ...current,
        category: defaultExitDocumentType(value),
      }));
    }
  }

  function setRehireField(name, value) {
    setRehireForm((current) => ({
      ...current,
      [name]: value,
      ...(name === "departmentId" ? { designationId: "" } : {}),
    }));
  }

  async function initiateExit(event) {
    event.preventDefault();
    if (!selectedEmployee) return;
    if (waitingForNotice) { setFeedback(terms?.error || "Wait for CHRiS to calculate the entitled notice period."); return; }
    if (exitForm.exitType === "TERMINATION" && !currentTerminationOptions?.authorities?.some((user) => user.id === exitForm.terminationAuthorityUserId)) {
      setFeedback("Search for and select the approving authority before submitting the termination.");
      return;
    }
    if (!separateExitWorkflow && exitForm.exitType === "TERMINATION" && ["MISCONDUCT", "PERFORMANCE"].includes(exitForm.terminationReasonClass) &&
        !currentTerminationOptions?.cases?.some((item) => item.id === exitForm.disciplinaryCaseId)) {
      setFeedback(linkedCaseUnavailable || "Select a closed disciplinary or performance case for this employee before submitting.");
      return;
    }

    setBusy(true);
    setFeedback("");

    try {
      const result = await apiRequest("/api/exits", {
        method: "POST",
        body: {
          ...exitForm,
          entitledNoticeDays: requiredNotice,
          ...(employeeNoticeExempt ? { noticeStatus: "NOT_REQUIRED" } : {}),
          employeeId: selectedEmployee.id,
        },
      });

      const createdExit = result?.data || null;
      const queuedDocumentCount = exitDocumentDraft.queue?.length || (exitDocumentDraft.file ? 1 : 0);
      const hadDocument = queuedDocumentCount > 0;

      if (createdExit?.id && hadDocument) {
        await uploadExitDocument(createdExit.id);
        setExitDocumentDraft({
          category: defaultExitDocumentType(createdExit.exitType),
          file: null,
          notes: "",
          queue: [],
        });
      }

      setFeedback(
        hadDocument
          ? `Exit process initiated and ${queuedDocumentCount} exit document${queuedDocumentCount === 1 ? "" : "s"} uploaded successfully.`
          : (result?.message || "Exit process initiated.")
      );
      await loadData();
      if (createdExit?.id) {
        await loadExitDocuments(createdExit.id);
      }
    } catch (error) {
      setFeedback(error?.message || "Unable to initiate exit.");
    } finally {
      setBusy(false);
    }
  }

  const clearanceQueues = useRef(new Map());
  const [clearanceEdits, setClearanceEdits] = useState({});
  const edit = clearanceEdits[activeExit?.id];
  const clearanceSaving = Boolean(edit?.saving);
  const visibleClearance = { ...activeExit?.clearance, ...edit?.patch };
  const checkedCount = CLEARANCE_ITEMS.filter(([key]) => visibleClearance[key]).length;
  const allChecked = checkedCount === CLEARANCE_ITEMS.length;

  async function changeClearance(patch) {
    if (!activeExit || busy || !canUpdate) return;
    const id = activeExit.id;
    const queues = clearanceQueues.current;
    const queue = queues.get(id) || { pending: {}, running: false };
    queues.set(id, queue);
    Object.assign(queue.pending, patch);
    setClearanceEdits(prev => ({
      ...prev, [id]: { saving: true, patch: { ...prev[id]?.patch, ...patch } },
    }));
    if (queue.running) return;
    queue.running = true;
    try {
      // Only one write at a time per exit. Keep later clicks visible during each save.
      while (Object.keys(queue.pending).length) {
        const clearance = queue.pending;
        queue.pending = {};
        const { data } = await apiRequest(`/api/exits/${encodeURIComponent(id)}`, {
          method: "PATCH", body: { clearance },
        });
        if (data?.id !== id) throw new Error("Unable to verify clearance.");
        setExits(prev => prev.map(item => item.id === id ? data : item));
      }
      setClearanceEdits(prev => ({ ...prev, [id]: { saved: true } }));
    } catch (error) {
      setClearanceEdits(prev => ({ ...prev, [id]: {
        error: error?.message || "Unable to save clearance.",
      } }));
    } finally {
      queues.delete(id);
    }
  }

  async function restoreCompletedExit(employee) {
    const reason=window.prompt("Reason for cancelling this completed exit and restoring the original employee record:");
    if(!reason?.trim()) return;
    if(!window.confirm("Restore original employment? ESS access, reporting assignments and payroll require review.")) return;
    setBusy(true);setFeedback("");
    try {const result=await apiRequest(`/api/exits/${encodeURIComponent(employee.exitProcess.id)}/restore`,{method:"POST",body:{reason:reason.trim()}});await loadData();setFeedback(result.message);}
    catch(error){setFeedback(error?.message||"Unable to restore employee.");}
    finally{setBusy(false);}
  }

  async function cancelExit() {
    if (!activeExit) return;

    const reason = String(cancellationReason || "").trim();

    if (!reason) {
      setFeedback("A cancellation reason is required.");
      return;
    }

    if (
      !window.confirm(
        `Cancel exit processing for ${nameOf(
          activeExit.employee
        )}?`
      )
    ) {
      return;
    }

    setBusy(true);
    setFeedback("");

    try {
      const result = await apiRequest(
        `/api/exits/${encodeURIComponent(activeExit.id)}/cancel`,
        {
          method: "POST",
          body: {
            cancellationReason: reason,
          },
        }
      );

      setCancellationReason("");
      setFeedback(
        result?.message ||
          "Exit processing cancelled successfully."
      );

      await loadData();
      navigate("/employees/directory");
    } catch (error) {
      setFeedback(
        error?.message ||
          "Unable to cancel exit processing."
      );
    } finally {
      setBusy(false);
    }
  }

  async function completeExit() {
    if (!activeExit || clearanceQueues.current.has(activeExit.id) || edit?.error || !activeExit.clearanceComplete) return;

    if (
      !window.confirm(
        `Complete the exit for ${nameOf(activeExit.employee)}? The employee will move to Exits.`
      )
    ) {
      return;
    }

    setBusy(true);
    try {
      const result = await apiRequest(
        `/api/exits/${encodeURIComponent(activeExit.id)}/complete`,
        { method: "POST" }
      );

      setFeedback(result?.message || "Employee exit completed.");
      await loadData();
      navigate("/employees/exits");
    } catch (error) {
      setFeedback(error?.message || "Unable to complete employee exit.");
    } finally {
      setBusy(false);
    }
  }

  async function processRehire(event) {
    event.preventDefault();
    if (!rehireEmployee) return;

    setBusy(true);
    setFeedback("");

    try {
      const result = await apiRequest(
        `/api/employees/${encodeURIComponent(rehireEmployee.employeeNumber)}/rehire`,
        {
          method: "PATCH",
          body: rehireForm,
        }
      );

      setFeedback(result?.message || "Employee rehired successfully.");
      setRehireForm(EMPTY_REHIRE);
      await loadData();
      navigate("/employees/exits");
    } catch (error) {
      setFeedback(error?.message || "Unable to rehire employee.");
    } finally {
      setBusy(false);
    }
  }

  async function saveSettlementPaymentProof() {
    if (!settlementExitId) return;

    const queue = exitDocumentDraft.queue || [];
    if (!queue.length) {
      setFeedback("Choose one or more settlement payment proof files.");
      return;
    }
    if (exitDocuments.length + queue.length > 10) {
      setFeedback(`Zermatt exit policy allows a maximum of 10 documents. ${10 - exitDocuments.length} upload slot(s) remain.`);
      return;
    }

    setDocumentBusy(true);
    setFeedback("");
    try {
      await uploadExitDocument(settlementExitId, {
        ...exitDocumentDraft,
        queue: queue.map((item) => ({
          ...item,
          category: "EXIT_SETTLEMENT_PAYMENT_PROOF",
        })),
      });
      setExitDocumentDraft({
        category: "EXIT_SETTLEMENT_PAYMENT_PROOF",
        file: null,
        notes: "",
        queue: [],
      });
      await loadExitDocuments(settlementExitId);
      setFeedback("Exit settlement payment proof uploaded successfully.");
    } catch (error) {
      setFeedback(error?.message || "Unable to upload settlement payment proof.");
    } finally {
      setDocumentBusy(false);
    }
  }

  function setSettlementField(name, value) {
    setSettlementForm((current) => ({ ...current, [name]: value }));
  }

  async function approveHeadHrSettlement() {
    if (!settlementExitId) return;
    setBusy(true);
    setFeedback("");
    try {
      let current = settlement;
      if (current?.status === "CALCULATED") {
        const submitted = await apiRequest(
          `/api/exits/${encodeURIComponent(settlementExitId)}/settlement/submit`,
          { method: "POST" }
        );
        current = submitted?.data || current;
      }
      if (current?.status !== "PENDING_APPROVAL") {
        throw new Error("Calculate the settlement before Head HR approval.");
      }
      const approved = await apiRequest(
        `/api/exits/${encodeURIComponent(settlementExitId)}/settlement/approve`,
        { method: "POST", body: { notes: settlementDecisionNotes } }
      );
      setSettlement(approved?.data || null);
      setSettlementDecisionNotes("");
      setFeedback("Employee Exit Settlement Account approved by Head HR and ready for printing.");
      await loadData();
    } catch (error) {
      setFeedback(error?.message || "Unable to approve the exit settlement.");
    } finally {
      setBusy(false);
    }
  }

  async function runSettlementAction(action, body) {
    if (!settlementExitId) return;
    setBusy(true);
    setFeedback("");
    try {
      const result = await apiRequest(
        `/api/exits/${encodeURIComponent(settlementExitId)}/settlement/${action}`,
        { method: "POST", ...(body === undefined ? {} : { body }) }
      );
      setSettlement(result?.data || null);
      if (["calculate", "reopen"].includes(action)) setSettlementForm(settlementFormFromRecord(result?.data));
      if (action === "reopen") {
        setSettlementCorrectionReason("");
        setSettlementConfirmedUnpaid(false);
        setSettlementDecisionNotes("");
      }
      const actionLabel = action === "calculate" ? "calculated" : action === "submit" ? "submitted" : action === "approve" ? "approved" : "waived";
      setFeedback(action === "reopen" ? "Exit Settlement Account reopened for correction. Save the recalculated account and obtain fresh approval before using a replacement printout." : `Exit settlement ${actionLabel} successfully.`);
      if (["approve", "payment", "waive", "reopen"].includes(action)) await loadData();
      if (["approve", "waive"].includes(action)) setSettlementDecisionNotes("");
    } catch (error) {
      setFeedback(error?.message || "Unable to update the exit settlement.");
    } finally {
      setBusy(false);
    }
  }


  function settlementCalculationBody() {
    const body = { ...settlementForm };
    for (const key of ["unusedAnnualLeaveDays", "bonusGift", "noticePayDays", "previousSalaryShortPaid", "unreturnedUniform", "previousSalaryOverpaid"]) body[key] = Number(body[key] || 0);
    return body;
  }

  async function saveNoticePeriod(event) {
    event.preventDefault();
    if (!settlementExitId || busy) return;
    const requestedDays = Number(noticePeriodDays);
    if (!noticePeriodReason.trim() || noticePeriodDays === "" || !Number.isSafeInteger(requestedDays) || requestedDays < 0) {
      setNoticeSaveMessage({ error: true, text: "Enter a whole notice period of zero or more days and a correction reason." });
      return;
    }
    setBusy(true);
    ++settlementPreviewRequestId.current;
    setNoticeSaveMessage(null);
    setFeedback("");
    let saved = false;
    try {
      const result = await apiRequest(
        `/api/exits/${encodeURIComponent(settlementExitId)}/settlement/notice-period`,
        { method: "PATCH", body: { entitledNoticeDays: requestedDays, noticeDate: correctedDate || null, noticeStatus: correctedStatus, reason: noticePeriodReason } }
      );
      if (result?.data?.exitProcess?.entitledNoticeDays !== requestedDays) throw new Error("The server did not confirm the corrected notice period. Please retry.");
      saved = true;
      setSettlement(result.data.settlement || null);
      setSettlementPreview(null);
      setNoticePeriodEditing(false);
      setNoticePeriodReason("");
      setNoticeSaveMessage({ error: false, text: `Notice period saved as ${requestedDays} day(s). Recalculating settlement…` });
      const calculated = await apiRequest(
        `/api/exits/${encodeURIComponent(settlementExitId)}/settlement/calculate`,
        { method: "POST", body: settlementCalculationBody() }
      );
      const record = calculated?.data;
      if (!record || record.calculationSnapshot?.hrInputs?.entitledNoticeDays !== requestedDays) throw new Error("The saved calculation did not use the corrected notice period. Recalculate again before approval.");
      setSettlement(record);
      setSettlementForm(settlementFormFromRecord(record));
      setNoticeSaveMessage({ error: false, text: `Notice period corrected to ${requestedDays} day(s). Settlement recalculated and saved. Fresh approval is required before payout.` });
      setFeedback("Notice correction and settlement recalculation saved successfully.");
      await loadData();
    } catch (error) {
      const message = error?.message || "Unable to save the notice correction.";
      setNoticeSaveMessage({ error: true, text: saved ? `Notice period saved as ${requestedDays} day(s), but recalculation needs attention: ${message}` : `Notice correction not saved: ${message}` });
      if (saved) setSettlementPreview(null);
    } finally {
      setBusy(false);
    }
  }

  function calculateExitSettlement(event) {
    event.preventDefault();
    if (noticePeriodEditing) {
      setNoticeSaveMessage({ error: true, text: "Save the notice period correction before recalculating the settlement." });
      return;
    }
    runSettlementAction("calculate", settlementCalculationBody());
  }

  function supportsSeparationLetter(exit) {
    return separateExitWorkflow && ["TERMINATION", "JOB_ABANDONMENT"].includes(exit?.exitType);
  }

  function separationLetterAction(exit, buttonStyle = secondaryButton) {
    if (!supportsSeparationLetter(exit)) return null;
    return <button type="button" style={buttonStyle} disabled={!canUpdate}
      title={canUpdate ? undefined : "Employee update permission is required"}
      onClick={() => { setAdditionalExitLetter(null); setDismissalLetterExitId(exit.id); }}>
      Separation Letter
    </button>;
  }

  function supportsAdditionalLetters(exit) {
    return separateExitWorkflow && exit?.status === "COMPLETED";
  }

  function additionalLetterActions(exit, buttonStyle = rehireButton) {
    if (!supportsAdditionalLetters(exit)) return null;
    const open = kind => { setDismissalLetterExitId(null); setAdditionalExitLetter({ exitId: exit.id, kind }); };
    return <>
      {exit.exitType === "RESIGNATION" && <button type="button" style={buttonStyle} disabled={!canUpdate}
        onClick={() => open("resignation-acceptance")}>Resignation Acceptance Letter</button>}
      <button type="button" style={buttonStyle} disabled={!canUpdate}
        onClick={() => open("pension-non-indebtedness")}>Letter of Non-Indebtedness</button>
    </>;
  }

  function renderSeparationLetter(employee, exit) {
    if (!canUpdate || !supportsSeparationLetter(exit) || dismissalLetterExitId !== exit.id || !employee) return null;
    return <section key={exit.id} style={panel}>
      <SummaryDismissalLetter
        useZermattProvisions={separateExitWorkflow}
        exitId={exit.id}
        employeeName={nameOf(employee)}
        employeeNumber={employee.employeeNumber}
        branchName={employee.location?.name}
        effectiveDate={exit.effectiveDate || exit.lastWorkingDay}
        exitType={exit.exitType}
        recordedCause={exit.reason}
        terminationReasonClass={exit.terminationReasonClass}
        onClose={() => setDismissalLetterExitId(null)}
      />
    </section>;
  }

  const registerLetterEmployee = exitedEmployees.find(employee => employee.exitProcess?.id === dismissalLetterExitId);

  if (settlementExitId) {
    const snapshot = settlement?.calculationSnapshot || {};
    const fallbackAccountEmployee = settlementExit ? {
      employeeNumber: settlementExit.employeeNumber,
      hireDate: settlementExit.hireDate,
      employeeName: nameOf(settlementExit),
      designation: settlementExit.designation?.name || "",
      department: settlementExit.department?.name || "",
      branch: settlementExit.location?.name || "",
      costCentre: "",
      costCentreCode: "",
      employmentType: "",
    } : null;
    const fallbackAccountExit = settlementExit?.exitProcess ? {
      exitType: settlementExit.exitProcess.exitType,
      noticeDate: null,
      lastWorkingDay: settlementExit.exitProcess.effectiveDate || settlementExit.exitDate || null,
      reason: settlementExit.exitProcess.reason || "",
    } : null;
    const settlementCanRecalculate = !settlement || ["DRAFT", "CALCULATED", "DISPUTED", "PENDING_APPROVAL"].includes(settlement.status);
    const settlementHasUnsavedChanges = Boolean(settlement && settlementCanRecalculate &&
      JSON.stringify(settlementForm) !== JSON.stringify(settlementFormFromRecord(settlement)));
    const settlementCanReopen = settlement && ["APPROVED", "PAYMENT_PENDING"].includes(settlement.status) &&
      Number(settlement.amountPaid || 0) === 0 && !settlement.paidAt && !settlement.paidByUserId;
    const snapshotReady = Boolean(settlement && snapshot.employee && snapshot.exit && snapshot.creditItems && snapshot.debitItems && snapshot.totals);
    const previewReady = Boolean(settlementPreview?.employee && settlementPreview?.exit && settlementPreview?.credits && settlementPreview?.debits && settlementPreview?.totals);
    const savedGratuity = snapshotReady ? Number(snapshot.creditItems.gratuityEosb?.amount || 0) : null;
    const currentGratuity = previewReady ? Number(settlementPreview.credits.gratuityEosb || 0) : null;
    const savedLeaveAllowance = snapshotReady ? Number(snapshot.creditItems.annualLeaveAllowance?.amount || 0) : null;
    const currentLeaveAllowance = previewReady ? Number(settlementPreview.credits.annualLeaveAllowance || 0) : null;
    const gratuityChanged = savedGratuity !== null && currentGratuity !== null && Math.abs(savedGratuity - currentGratuity) >= 0.005;
    const leaveAllowanceChanged = savedLeaveAllowance !== null && currentLeaveAllowance !== null && Math.abs(savedLeaveAllowance - currentLeaveAllowance) >= 0.005;
    const benefitEligibility = previewReady ? settlementPreview.systemItems?.benefitEligibility : snapshot.benefitEligibility;
    const serviceBenefitsBlocked = benefitEligibility?.eligible === false;
    const benefitsNeedRecalculation = gratuityChanged || leaveAllowanceChanged;
    const partTimeSettlementExempt = settlementPreview?.hrInputs?.employeeNoticeExempt ?? snapshot.hrInputs?.employeeNoticeExempt ?? false;
    const partTimeNoticeNeedsRecalculation = Boolean(snapshotReady && previewReady && partTimeSettlementExempt && (Number(snapshot.hrInputs?.entitledNoticeDays || 0) !== 0 || Number(snapshot.debitItems?.noticeDeduction?.amount || 0) !== 0 || Number(snapshot.creditItems?.noticePay?.amount || 0) !== 0));
    const partTimeNoticePrintBlocked = partTimeNoticeNeedsRecalculation && !["PAID","PARTIALLY_PAID","WAIVED"].includes(settlement?.status);
    const accountEmployee = snapshotReady ? snapshot.employee : settlementPreview?.employee || fallbackAccountEmployee;
    const accountExit = snapshotReady ? snapshot.exit : settlementPreview?.exit || fallbackAccountExit;
    const noticeExit = (settlementCanRecalculate && settlementPreview?.exit) || accountExit;
    const lastDay = String(noticeExit?.lastWorkingDay || "").slice(0,10);
    const savedNotice = String(noticeExit?.noticeDate || "").slice(0,10);
    const proposedNotice = calculateNoticePreview({noticeDate:correctedDate,lastWorkingDay:lastDay,entitledNoticeDays:noticePeriodDays,noticeStatus:correctedStatus,employeeNoticeExempt:partTimeSettlementExempt});
    const accountSalary = snapshotReady ? snapshot.salary : settlementPreview?.salary || null;
    const accountCredits = snapshotReady && (!settlementCanRecalculate || !previewReady) ? Object.fromEntries(
      Object.entries(snapshot.creditItems).map(([key, item]) => [key, Number(item?.amount || 0)])
    ) : settlementPreview?.credits || {};
    const accountDebits = snapshotReady && (!settlementCanRecalculate || !previewReady) ? Object.fromEntries(
      Object.entries(snapshot.debitItems).map(([key, item]) => [key, Number(item?.amount || 0)])
    ) : settlementPreview?.debits || {};
    const accountComponentDeductions = (snapshotReady && (!settlementCanRecalculate || !previewReady) ? snapshot.hrInputs?.componentDeductions : settlementPreview?.hrInputs?.componentDeductions) || [];
    const accountTotals = snapshotReady && (!settlementCanRecalculate || !previewReady) ? snapshot.totals : settlementPreview?.totals || {
      totalCredits: Number(settlement?.grossPayable || 0),
      totalDebits: Number(settlement?.totalRecovery || 0),
      netSettlement: Number(settlement?.netSettlement || 0),
    };
    const calculationNote = snapshotReady && (!settlementCanRecalculate || !previewReady)
      ? snapshot.calculationNote || ""
      : settlementPreview?.calculationNote || "";
    return (
      <div className="employee-exit-settlement-page">
        <PageHero
          eyebrow="EXIT FINANCIAL CLOSURE"
          title="Exit Settlement"
          subtitle="Calculate, independently approve and close the employee's financial settlement without delaying the HR-effective exit."
          action={<button type="button" onClick={() => navigate("/employees/exits")} style={secondaryButton}><FaArrowLeft /> Exit Register</button>}
        />

        {feedback ? <div style={feedbackStyle}>{feedback}</div> : null}
        {renderSeparationLetter(settlementExit, settlementExit?.exitProcess)}
        {loading ? <div style={panel}>Loading settlement workflow...</div> : !settlementExit ? <div style={warning}>The completed exit could not be found.</div> : (
          <div className="exit-settlement-workspace" style={twoColumn}>
            <EmployeeCard employee={settlementExit} />
            <section className="exit-settlement-panel" style={panel}>
              <div style={sectionHeader}>
                <div>
                  <div style={eyebrow}>FINANCIAL STATUS</div>
                  <h2 style={sectionTitle}>{titleCase(settlementExit.exitProcess?.financialStatus || "PENDING")}</h2>
                </div>
                <div style={settlementHeaderActions}>
                  {separationLetterAction(settlementExit?.exitProcess)}
                  {settlementExit ? (
                    <button
                      type="button"
                      className="exit-settlement-print-button"
                      style={secondaryButton}
                      onClick={printExitSettlementDocument}
                      disabled={(!snapshotReady && !previewReady) || (benefitsNeedRecalculation && settlementCanRecalculate) || settlementHasUnsavedChanges || partTimeNoticePrintBlocked || settlement?.status === "DRAFT"}
                      aria-label="Print or download Employee Exit Settlement Account as PDF"
                    >
                      <FaPrint /> Print / Download PDF
                    </button>
                  ) : null}
                  <button type="button" style={primaryButton} disabled={busy || !canUpdate}
                    onClick={() => document.getElementById(settlementCanRecalculate ? "exit-settlement-inputs" : "exit-settlement-correction")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                    Edit Settlement Account
                  </button>
                  {settlement ? <span style={countBadge}>{titleCase(settlement.status)}</span> : null}
                </div>
              </div>

              {settlement ? (
                <section id="exit-settlement-correction" style={{ ...warning, margin: "16px 0", scrollMarginTop: 100 }}>
                  <h3 style={sectionTitle}>Edit Exit Settlement Account</h3>
                  <p>Current account status: <strong>{titleCase(settlement.status)}</strong>.</p>
                  {settlementCanRecalculate ? (
                    <p>This account is already open for editing. Change the HR inputs below and select Recalculate Exit Settlement Account to save.</p>
                  ) : !canUpdate || !canManagePayroll ? (
                    <p>Your account needs employee update and payroll management access to reopen an approved settlement. Contact Head HR or your administrator.</p>
                  ) : !settlementCanReopen ? (
                    <p>This account cannot be reopened because it is paid, partly paid, waived or has a recorded payment/recovery. Head HR and Accounts must reconcile any correction separately.</p>
                  ) : (
                    <>
                      <p>Reopening withdraws the current approval. Confirm with Accounts that no payment or recovery has taken place, then enter the correction reason. Save the corrected calculation and approve it again. Replace any previously printed copy.</p>
                      <Field label="Correction Reason">
                        <textarea value={settlementCorrectionReason} onChange={(event) => setSettlementCorrectionReason(event.target.value)} style={textarea} />
                      </Field>
                      <label style={{ display: "flex", gap: 8, margin: "12px 0" }}>
                        <input type="checkbox" checked={settlementConfirmedUnpaid} onChange={(event) => setSettlementConfirmedUnpaid(event.target.checked)} />
                        I have confirmed with Accounts that no payment or recovery has taken place.
                      </label>
                    </>
                  )}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                    {settlementCanRecalculate ? <button type="button" style={primaryButton} disabled={!canUpdate || busy}
                      onClick={() => document.getElementById("exit-settlement-inputs")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                      Edit Saved Inputs
                    </button> : null}
                    <button type="button" style={settlementCanReopen ? primaryButton : secondaryButton}
                      disabled={!settlementCanReopen || !canUpdate || !canManagePayroll || busy || !settlementCorrectionReason.trim() || !settlementConfirmedUnpaid}
                      onClick={() => runSettlementAction("reopen", { reason: settlementCorrectionReason, confirmedUnpaid: settlementConfirmedUnpaid })}>
                      {busy && settlementCanReopen ? "Reopening..." : "Reopen for Correction"}
                    </button>
                  </div>
                  {settlementCanRecalculate && !canUpdate ? <p>You have view-only access. An authorized HR user can save corrections.</p> : null}
                </section>
              ) : null}

              {partTimeNoticeNeedsRecalculation && <div role="alert" style={warning}>The saved settlement contains a superseded part-time notice calculation. {settlementCanRecalculate ? "Recalculate before approval or printing." : "Reopen the unpaid settlement or reconcile any completed recovery with Accounts. Historical payment records are preserved."}</div>}
              {benefitsNeedRecalculation ? (
                <div role="alert" style={warning}>
                  {gratuityChanged ? <>Gratuity / EoSB changed: {moneyText(savedGratuity, accountSalary?.currency)} saved; {moneyText(currentGratuity, accountSalary?.currency)} current. </> : null}
                  {leaveAllowanceChanged ? <>Annual Leave Allowance changed: {moneyText(savedLeaveAllowance, accountSalary?.currency)} saved; {moneyText(currentLeaveAllowance, accountSalary?.currency)} current. </> : null}
                  {settlementCanRecalculate ? "Select Recalculate Exit Settlement Account to save the current benefit amounts before approval or printing." : "This settlement has progressed beyond recalculation. Refer the difference to Head HR and Accounts for a governed correction before payout."}
                </div>
              ) : null}

              {!snapshotReady && !previewReady ? (
                <div role={settlementPreviewError ? "alert" : "status"} style={settlementPreviewError ? warning : muted}>
                  {settlementPreviewError
                    ? `Settlement print preview unavailable: ${settlementPreviewError}`
                    : "Preparing settlement print preview..."}
                </div>
              ) : null}

              {accountEmployee && accountExit ? (
                <section style={exitAccountMeta}>
                  <div><span style={metaLabel}>Employee</span><strong>{accountEmployee.employeeNumber} · {accountEmployee.employeeName}</strong></div>
                  <div><span style={metaLabel}>Designation</span><strong>{accountEmployee.designation || "—"}</strong></div>
                  <div><span style={metaLabel}>Department</span><strong>{accountEmployee.department || "—"}</strong></div>
                  <div><span style={metaLabel}>Cost Centre</span><strong>{accountEmployee.costCentreCode ? `${accountEmployee.costCentreCode} · ${accountEmployee.costCentre || ""}` : (accountEmployee.costCentre || "—")}</strong></div>
                  <div><span style={metaLabel}>Branch</span><strong>{accountEmployee.branchCode || accountEmployee.branch || "—"}</strong></div>
                  <div><span style={metaLabel}>Employment Type</span><strong>{accountEmployee.employmentType || "—"}</strong></div>
                  <div><span style={metaLabel}>Exit Type</span><strong>{titleCase(accountExit.exitType)}</strong></div>
                  <div><span style={metaLabel}>Notice Date</span><strong>{dateText(accountExit.noticeDate)}</strong></div>
                  <div><span style={metaLabel}>Final Working Day</span><strong>{dateText(accountExit.lastWorkingDay)}</strong></div>
                  <div><span style={metaLabel}>Notice Days Given</span><strong>{settlementPreview?.hrInputs?.noticeDaysGiven ?? snapshot.hrInputs?.noticeDaysGiven ?? "—"} days</strong></div>
                  <div><span style={metaLabel}>Notice Deficiency</span><strong>{settlementPreview?.hrInputs?.noticeDeficiencyDays ?? snapshot.hrInputs?.noticeDeficiencyDays ?? "—"} days</strong></div>
                  <div style={full}><span style={metaLabel}>Exit Reason</span><strong>{accountExit.reason || "—"}</strong></div>
                  {accountSalary ? <div style={full}><span style={metaLabel}>Settlement Salary Basis</span><strong>{moneyText(accountSalary.monthlyGross, accountSalary.currency)} monthly gross · Daily rate {moneyText(accountSalary.dayRate, accountSalary.currency)} · Hourly rate {moneyText(accountSalary.hourRate, accountSalary.currency)}</strong></div> : null}
                </section>
              ) : null}



              <section id="exit-notice-period-editor" style={{ ...panel, margin: "16px 0" }}>
                <h3 style={sectionTitle}>Entitled Notice Period</h3>
                <p style={muted}>Required notice: <strong>{settlementPreview?.hrInputs?.entitledNoticeDays ?? snapshot.hrInputs?.entitledNoticeDays ?? "—"} days</strong>. {partTimeSettlementExempt ? "Part-time employment — employee exit notice is not required." : "CHRiS calculates notice given and any deficient days from the recorded dates."}</p>
                {noticeSaveMessage && <div role={noticeSaveMessage.error ? "alert" : "status"} style={noticeSaveMessage.error ? warning : feedbackStyle}>{noticeSaveMessage.text}</div>}
                <p>Notice date <strong>{dateText(savedNotice)}</strong> · Last working day <strong>{dateText(lastDay)}</strong> · {titleCase(noticeExit?.noticeStatus || "UNKNOWN")}</p>
                {lastDay && savedNotice > lastDay && <p role="alert" style={warning}>Notice was recorded after the last working day. Verify the original notice before relying on the deduction.</p>}
                {noticePeriodEditing ? (
                  <form onSubmit={saveNoticePeriod} style={formGrid}>
                    <Field label="Actual notice date">
                      <input type="date" max={lastDay} value={correctedDate} onChange={e=>setCorrectedDate(e.target.value)} style={input} disabled={busy} />
                      <small>Leave blank only when no notice was given or required.</small>
                    </Field>
                    <Field label="Notice status">
                      <select required value={correctedStatus} onChange={e=>setCorrectedStatus(e.target.value)} style={input} disabled={busy || partTimeSettlementExempt}>
                        <option value="">Select status</option>
                        {NOTICE_STATUSES.map(([key,label])=><option key={key} value={key}>{label}</option>)}
                      </select>
                    </Field>
                    <p role="status">Days given {proposedNotice.daysGiven} · Deficiency {proposedNotice.deficiencyDays} · Excess {proposedNotice.excessDays}</p>
                    <Field label="Entitled Notice Period (Days)">
                      <input type="number" min="0" step="1" required value={noticePeriodDays}
                        onChange={(event) => setNoticePeriodDays(event.target.value)} style={input} disabled={busy || partTimeSettlementExempt} />
                    </Field>
                    <Field label="Reason for Notice Period Correction">
                      <textarea required value={noticePeriodReason} onChange={(event) => setNoticePeriodReason(event.target.value)} style={textarea} disabled={busy} />
                    </Field>
                    <div style={footer}>
                      <button type="submit" style={primaryButton} disabled={busy || !canUpdate || !settlementCanRecalculate || !noticePeriodReason.trim() || noticePeriodDays === ""}>
                        {busy ? "Saving and recalculating..." : "Save Notice Period & Recalculate"}
                      </button>
                      <button type="button" style={secondaryButton} disabled={busy} onClick={() => setNoticePeriodEditing(false)}>Cancel</button>
                    </div>
                  </form>
                ) : <button type="button" style={primaryButton} disabled={busy || !canUpdate || !settlementCanRecalculate}
                  onClick={() => {
                    setCorrectedDate(savedNotice);
                    setCorrectedStatus(partTimeSettlementExempt ? "NOT_REQUIRED" : noticeExit?.noticeStatus || "");
                    setNoticePeriodDays(partTimeSettlementExempt ? "0" : String(settlementPreview?.hrInputs?.entitledNoticeDays ?? snapshot.hrInputs?.entitledNoticeDays ?? ""));
                    setNoticePeriodReason("");
                    setNoticeSaveMessage(null);
                    setNoticePeriodEditing(true);
                  }}>Edit Notice Period</button>}
                {!settlementCanRecalculate ? <p style={muted}>Reopen an approved, unpaid settlement above before editing its notice period. Paid records require reconciliation with Accounts.</p> : null}
                {!canUpdate ? <p style={muted}>Only an authorized HR user can save notice corrections.</p> : null}
              </section>

              {settlementHasUnsavedChanges ? <div role="status" style={warning}>You have unsaved settlement corrections. Select Recalculate Exit Settlement Account before approval or printing.</div> : null}
              {settlement?.status === "DRAFT" ? <div role="status" style={warning}>This account is a draft. Save the recalculated settlement and obtain fresh approval before payout.</div> : null}

              {settlementCanRecalculate ? (
                <form id="exit-settlement-inputs" style={{ scrollMarginTop: 100 }} onSubmit={calculateExitSettlement}>
                  <div className="exit-settlement-account-columns">
                    <div className="exit-settlement-credit-column">
                    <SettlementAccountSection title="Benefits" tone="credit">
                      {serviceBenefitsBlocked && (
                        <p style={muted}>{benefitEligibility.firstAnniversary
                          ? `Company gratuity and annual leave allowance are ineligible before the first service anniversary (${dateText(benefitEligibility.firstAnniversary)}).`
                          : "A verified employment start date is required to establish first-anniversary eligibility."}</p>
                      )}
                      <SettlementLine label="Gratuity / EoSB" value={accountCredits?.gratuityEosb} currency={accountSalary?.currency} source="System · EoSB Account" />
                      <SettlementLine label="Full / Prorated Annual Leave Allowance" value={accountCredits?.annualLeaveAllowance} currency={accountSalary?.currency} source="System · Leave Allowance formula" />
                      {separateExitWorkflow ? <SettlementInputLine label="Unused Annual Leave Pay" inputLabel="Balance days" value={settlementForm.unusedAnnualLeaveDays} onChange={(value) => setSettlementField("unusedAnnualLeaveDays", value)} amount={accountCredits?.unusedAnnualLeavePay} currency={accountSalary?.currency} step="0.0001" /> : null}
                      <SettlementLine label="Full / Prorated Outstanding Salary" value={accountCredits?.outstandingSalary} currency={accountSalary?.currency} source={settlementPreview?.payrollPeriod?.exitSalaryScheduledInPayroll && Number(accountCredits?.outstandingSalary) === 0 ? "System · Already scheduled in exit-month payroll" : "System · Payroll to exit date"} />
                      <SettlementLine label="Public Holiday Days" value={accountCredits?.publicHolidayDays} currency={accountSalary?.currency} source="System · Recorded payroll rule" />
                      <SettlementLine label="Extra Day Work Overtime" value={accountCredits?.extraDayOvertime} currency={accountSalary?.currency} source="System · Recorded payroll rule" />
                      <SettlementLine label="Extra Hours Work Overtime" value={accountCredits?.extraHoursOvertime} currency={accountSalary?.currency} source="System · Recorded payroll rule" />
                      <SettlementInputLine label="Bonus / Gift" value={settlementForm.bonusGift} onChange={(value) => setSettlementField("bonusGift", value)} amount={accountCredits?.bonusGift} currency={accountSalary?.currency} />
                      {partTimeSettlementExempt && (settlementCanRecalculate || !snapshotReady) ? <SettlementLine label="In Lieu of Notice Pay" value={0} currency={accountSalary?.currency} source="System · Notice not required" /> : (settlementPreview?.hrInputs?.noticeResponsibleParty ?? snapshot.hrInputs?.noticeResponsibleParty) === "COMPANY" ? (
                        <SettlementLine label="In Lieu of Notice Pay (Company Payable)" value={accountCredits?.noticePay} currency={accountSalary?.currency} source="System: company notice shortfall" />
                      ) : (
                      <SettlementInputLine label="In Lieu of Notice Pay" inputLabel="Days" value={settlementForm.noticePayDays} onChange={(value) => setSettlementField("noticePayDays", value)} amount={accountCredits?.noticePay} currency={accountSalary?.currency} />
                      )}
                      <SettlementInputLine label="Previous Salary Short Paid" value={settlementForm.previousSalaryShortPaid} onChange={(value) => setSettlementField("previousSalaryShortPaid", value)} amount={accountCredits?.previousSalaryShortPaid} currency={accountSalary?.currency} />
                    </SettlementAccountSection>
                    </div>

                    <div className="exit-settlement-debit-column">
                    <SettlementAccountSection title="Deductions" tone="debit">
                      <SettlementLine label="Loan Balance" value={accountDebits?.loanBalance} currency={accountSalary?.currency} source="System · Loan Account" />
                      <SettlementLine label="Salary Advance" value={accountDebits?.salaryAdvance} currency={accountSalary?.currency} source="System · Salary Advance Account" />
                      <SettlementNoticeSummary
                        noticeDate={noticeExit?.noticeDate}
                        lastWorkingDay={accountExit?.lastWorkingDay}
                        requiredDays={settlementPreview?.hrInputs?.entitledNoticeDays ?? snapshot.hrInputs?.entitledNoticeDays}
                        daysGiven={settlementPreview?.hrInputs?.noticeDaysGiven ?? snapshot.hrInputs?.noticeDaysGiven}
                        deficiencyDays={(settlementPreview?.hrInputs?.noticeResponsibleParty ?? snapshot.hrInputs?.noticeResponsibleParty) === "COMPANY" ? 0 : (settlementPreview?.hrInputs?.noticeDeficiencyDays ?? snapshot.hrInputs?.noticeDeficiencyDays)}
                        excessDays={settlementPreview?.hrInputs?.noticeExcessDays ?? snapshot.hrInputs?.noticeExcessDays}
                        notRequired={partTimeSettlementExempt && (settlementCanRecalculate || !snapshotReady || !partTimeNoticeNeedsRecalculation)}
                         waived={settlementPreview?.hrInputs?.noticeDeductionWaived ?? snapshot.hrInputs?.noticeDeductionWaived}
                        deduction={accountDebits?.noticeDeduction}
                        currency={accountSalary?.currency}
                      />
                      <SettlementInputLine label="Unreturned Uniform" value={settlementForm.unreturnedUniform} onChange={(value) => setSettlementField("unreturnedUniform", value)} amount={accountDebits?.unreturnedUniform} currency={accountSalary?.currency} />
                      <SettlementInputLine label="Previous Salary Overpaid" value={settlementForm.previousSalaryOverpaid} onChange={(value) => setSettlementField("previousSalaryOverpaid", value)} amount={accountDebits?.previousSalaryOverpaid} currency={accountSalary?.currency} />
                      <SettlementComponentDeductions rows={settlementForm.componentDeductions} catalogue={settlementPreview?.deductionComponents || []} onChange={(rows) => setSettlementField("componentDeductions", rows)} disabled={!canUpdate || busy} currency={accountSalary?.currency} />
                    </SettlementAccountSection>
                    </div>
                  </div>

                  <div style={settlementSummary}>
                    <Info label="Total Benefits" value={moneyText(accountTotals?.totalCredits, accountSalary?.currency || settlement?.currency)} />
                    <Info label="Total Deductions" value={moneyText(accountTotals?.totalDebits, accountSalary?.currency || settlement?.currency)} />
                    <Info label="Net Exit Settlement" value={moneyText(accountTotals?.netSettlement, accountSalary?.currency || settlement?.currency)} />
                  </div>

                  <div style={{ ...full, marginTop: 14 }}>
                    <Field label="Calculation Notes — Auto-filled by CHRiS">
                      <textarea
                        value={calculationNote}
                        readOnly
                        style={{ ...textarea, minHeight: 180, background: "rgba(255,255,255,.035)", color: "#DDE9E2" }}
                      />
                    </Field>
                  </div>
                  <div style={{ ...full, marginTop: 10 }}>
                    <Field label="HR Supplementary Note (Optional)">
                      <textarea
                        value={settlementForm.notes}
                        onChange={(event) => setSettlementField("notes", event.target.value)}
                        style={textarea}
                        placeholder="Add only any additional HR explanation not already covered by the CHRiS calculation basis."
                      />
                    </Field>
                  </div>
                  <div style={footer}><span style={muted}>System-derived items are locked and pulled from CHRiS source accounts/rules. Only HR-designated settlement inputs are editable.</span><button type="submit" style={primaryButton} disabled={!canUpdate || busy || !settlementPreview || noticePeriodEditing}>{busy ? "Calculating..." : settlement ? "Recalculate Exit Settlement Account" : "Calculate Exit Settlement Account"}</button></div>
                </form>
              ) : null}

              {!settlement && accountEmployee && accountExit ? (
                <section className="chris-print-document exit-settlement-print-document" data-settlement-print-state={settlementPreview?.employee && settlementPreview?.exit && settlementPreview?.credits && settlementPreview?.debits && settlementPreview?.totals ? "preview" : "loading"}>
                  <PrintableReportHeader
                    reportTitle="Employee Exit Settlement Account — Draft"
                    showOrganizationName={false}
                  />

                  <div className="exit-settlement-print-meta">
                    <div><span>Employee Name</span><strong>{accountEmployee.employeeName || "—"}</strong></div>
                    <div><span>Employee No.</span><strong>{accountEmployee.employeeNumber || "—"}</strong></div>
                    <div><span>Designation</span><strong>{accountEmployee.designation || "—"}</strong></div>
                    <div><span>Department</span><strong>{accountEmployee.department || "—"}</strong></div>
                    <div><span>Date Employed</span><strong>{dateText(accountEmployee.hireDate)}</strong></div>
                    <div><span>Final Working Day</span><strong>{dateText(accountExit.lastWorkingDay)}</strong></div>
                    <div><span>Total Days In Employment</span><strong>{employmentDays(accountEmployee.hireDate, accountExit.lastWorkingDay)}</strong></div>
                    <div><span>Exit Type</span><strong>{titleCase(accountExit.exitType)}</strong></div>
                    <div className="exit-settlement-print-meta-wide"><span>Branch</span><strong>{accountEmployee?.branch || accountEmployee?.branchCode || "Unavailable"}</strong></div>
                    <div className="exit-settlement-print-meta-wide"><span>Gross Monthly Salary (Calculation Basis)</span><strong>{accountSalary?.monthlyGross == null ? "—" : moneyText(accountSalary.monthlyGross, accountSalary.currency)}</strong></div>
                  </div>

                  <div className="exit-settlement-print-account">
                    <PrintableSettlementTable
                      title="Benefits"
                      items={[
                        ["Gratuity / EoSB", accountCredits?.gratuityEosb],
                        ["Full / Prorated Annual Leave Allowance", accountCredits?.annualLeaveAllowance],
                        ["Unused Annual Leave Pay", accountCredits?.unusedAnnualLeavePay],
                        ["Full / Prorated Outstanding Salary", accountCredits?.outstandingSalary],
                        ["Public Holiday Days", accountCredits?.publicHolidayDays],
                        ["Extra Day Work Overtime", accountCredits?.extraDayOvertime],
                        ["Extra Hours Work Overtime", accountCredits?.extraHoursOvertime],
                        ["Bonus / Gift", accountCredits?.bonusGift],
                        ["In Lieu of Notice Pay", accountCredits?.noticePay],
                        ["Previous Salary Short Paid", accountCredits?.previousSalaryShortPaid],
                      ]}
                      currency={accountSalary?.currency}
                    />
                    <PrintableSettlementTable
                      title="Deductions"
                      items={[
                        ["Loan Balance", accountDebits?.loanBalance],
                        ["Salary Advance", accountDebits?.salaryAdvance],
                        ["In Lieu of Notice Deduction", accountDebits?.noticeDeduction],
                        ["Unreturned Uniform", accountDebits?.unreturnedUniform],
                        ["Previous Salary Overpaid", accountDebits?.previousSalaryOverpaid],
                         ...accountComponentDeductions.map((item) => [item.name, item.amount]),
                      ]}
                      currency={accountSalary?.currency}
                    />
                  </div>

                  <div className="exit-settlement-print-totals">
                    <div><span>Total Benefits</span><strong>{moneyText(accountTotals?.totalCredits, accountSalary?.currency)}</strong></div>
                    <div><span>Total Deductions</span><strong>{moneyText(accountTotals?.totalDebits, accountSalary?.currency)}</strong></div>
                    <div className="net"><span>Net Exit Settlement</span><strong>{moneyText(accountTotals?.netSettlement, accountSalary?.currency)}</strong></div>
                  </div>

                  <section className="exit-settlement-print-calculation-note">
                    <h3>Calculation Basis</h3>
                    <pre>{calculationNote}</pre>
                  </section>

                  <section className="exit-settlement-headhr-approval">
                    <h3>Head of HR Approval & Signature</h3>
                    <div className="exit-settlement-headhr-signature-grid">
                      <div><span>Role</span><strong>Head of Human Resources</strong></div>
                      <div><span>Name</span><div className="exit-settlement-headhr-signature-line" /></div>
                      <div><span>Signature</span><div className="exit-settlement-headhr-signature-line" /></div>
                      <div><span>Date</span><strong>Pending</strong></div>
                    </div>
                  </section>

                  <section className="exit-settlement-external-workflow">
                    <div className="exit-settlement-external-title">
                      <h3>External Signatory Workflow</h3>
                      <p>For use after Head HR approval. Draft preview only.</p>
                    </div>
                    <div className="exit-settlement-signatory-grid">
                      <ExternalSignatoryBlock step="1" title="Auditor Review" fields={["Auditor Name", "Signature", "Date", "Review Remarks"]} />
                      <ExternalSignatoryBlock step="2" title="GM Payout Approval" fields={["General Manager Name", "Signature", "Date", "Approval / Remarks"]} />
                      <ExternalSignatoryBlock step="3" title="Accounts Team Payout Processing" fields={["Processed By", "Signature", "Processing Date", "Payment Reference / Voucher No."]} />
                    </div>
                  </section>

                  <PrintableReportFooter generatedAt={new Date().toISOString()} />
                </section>
              ) : null}

              {settlement ? (
                <div style={{ marginTop: 18 }}>
                  <div style={settlementSummary}>
                    <Info label="Gross Payable" value={moneyText(settlement.grossPayable, settlement.currency)} />
                    <Info label="Total Recovery" value={moneyText(settlement.totalRecovery, settlement.currency)} />
                    <Info label="Net Settlement" value={moneyText(settlement.netSettlement, settlement.currency)} />
                    <Info label="Amount Paid / Recovered" value={moneyText(settlement.amountPaid, settlement.currency)} />
                  </div>
                  {["CALCULATED", "PENDING_APPROVAL"].includes(settlement.status) ? (
                    <div style={settlementAction}>
                      <Field label="Head HR Approval Notes"><textarea value={settlementDecisionNotes} onChange={(event) => setSettlementDecisionNotes(event.target.value)} style={textarea} /></Field>
                      <button type="button" style={primaryButton} disabled={!canManagePayroll || busy || benefitsNeedRecalculation || partTimeNoticeNeedsRecalculation || settlementHasUnsavedChanges || noticePeriodEditing} onClick={approveHeadHrSettlement}>Approve & Prepare for Print</button>
                      {settlement.status === "PENDING_APPROVAL" ? <button type="button" style={dangerButton} disabled={!canManagePayroll || busy || !settlementDecisionNotes.trim()} onClick={() => runSettlementAction("waive", { reason: settlementDecisionNotes })}>Waive with Reason</button> : null}
                    </div>
                  ) : null}
                  {["PAYMENT_PENDING", "PARTIALLY_PAID"].includes(settlement.status) ? (
                    <div style={settlementAction}>
                      <div style={closureNotice}>Head HR approval is complete. Auditor review, GM payout approval and Accounts Team payout processing are completed externally on the printed settlement document. Use the Print / Download PDF button above for the settlement document.</div>
                    </div>
                  ) : null}
                  {["PAYMENT_PENDING", "PARTIALLY_PAID", "PAID"].includes(settlement.status) ? (
                    <div style={{ marginTop: 16 }}>
                      <ExitDocumentSection
                        draft={exitDocumentDraft}
                        setDraft={setExitDocumentDraft}
                        documents={exitDocuments.filter((document) => document.category === "EXIT_SETTLEMENT_PAYMENT_PROOF")}
                        busy={documentBusy}
                        canUpdate={canManagePayroll}
                        onUpload={saveSettlementPaymentProof}
                        onDelete={(documentId) => deleteExitDocument(documentId, settlementExitId)}
                        forcedCategory="EXIT_SETTLEMENT_PAYMENT_PROOF"
                        title="Exit Settlement Payment Proof"
                        description="Attach payment advice, transfer confirmation, voucher, receipt or other Accounts payout evidence after the external payout process. These files remain part of the employee's audited exit record."
                        totalDocumentCount={exitDocuments.length}
                      />
                    </div>
                  ) : null}
                  {["APPROVED", "PAYMENT_PENDING"].includes(settlement.status) ? <div style={settlementAction}><Field label="Waiver Reason"><textarea value={settlementDecisionNotes} onChange={(event) => setSettlementDecisionNotes(event.target.value)} style={textarea} /></Field><button type="button" style={dangerButton} disabled={!canManagePayroll || busy || !settlementDecisionNotes.trim()} onClick={() => runSettlementAction("waive", { reason: settlementDecisionNotes })}>Waive Settlement</button></div> : null}
                  {["PAID", "WAIVED"].includes(settlement.status) ? <div style={closureNotice}>Financial closure complete. The HR-effective exit date and employment history remain unchanged.</div> : null}

                  {settlement.status !== "WAIVED" ? (
                    <section className="chris-print-document exit-settlement-print-document" data-settlement-print-state={snapshotReady ? "record" : settlementPreview?.employee && settlementPreview?.exit && settlementPreview?.credits && settlementPreview?.debits && settlementPreview?.totals ? "preview" : "loading"}>
                      <PrintableReportHeader
                        reportTitle="Employee Exit Settlement Account"
                        showOrganizationName={false}
                      />

                      <div className="exit-settlement-print-meta">
                    <div><span>Employee Name</span><strong>{accountEmployee?.employeeName || "—"}</strong></div>
                    <div><span>Employee No.</span><strong>{accountEmployee?.employeeNumber || "—"}</strong></div>
                    <div><span>Designation</span><strong>{accountEmployee?.designation || "—"}</strong></div>
                    <div><span>Department</span><strong>{accountEmployee?.department || "—"}</strong></div>
                    <div><span>Date Employed</span><strong>{dateText(accountEmployee?.hireDate || settlementExit?.hireDate)}</strong></div>
                    <div><span>Final Working Day</span><strong>{dateText(accountExit?.lastWorkingDay)}</strong></div>
                    <div><span>Total Days In Employment</span><strong>{employmentDays(accountEmployee?.hireDate || settlementExit?.hireDate, accountExit?.lastWorkingDay)}</strong></div>
                    <div><span>Exit Type</span><strong>{titleCase(accountExit?.exitType)}</strong></div>
                    <div className="exit-settlement-print-meta-wide"><span>Branch</span><strong>{accountEmployee?.branch || accountEmployee?.branchCode || "Unavailable"}</strong></div>
                    <div className="exit-settlement-print-meta-wide"><span>Gross Monthly Salary (Calculation Basis)</span><strong>{accountSalary?.monthlyGross == null ? "—" : moneyText(accountSalary.monthlyGross, accountSalary.currency)}</strong></div>
                  </div>

                      <div className="exit-settlement-print-account">
                        <PrintableSettlementTable
                          title="Benefits"
                          items={[
                            ["Gratuity / EoSB", accountCredits?.gratuityEosb],
                            ["Full / Prorated Annual Leave Allowance", accountCredits?.annualLeaveAllowance],
                            ["Unused Annual Leave Pay", accountCredits?.unusedAnnualLeavePay],
                            ["Full / Prorated Outstanding Salary", accountCredits?.outstandingSalary],
                            ["Public Holiday Days", accountCredits?.publicHolidayDays],
                            ["Extra Day Work Overtime", accountCredits?.extraDayOvertime],
                            ["Extra Hours Work Overtime", accountCredits?.extraHoursOvertime],
                            ["Bonus / Gift", accountCredits?.bonusGift],
                            ["In Lieu of Notice Pay", accountCredits?.noticePay],
                            ["Previous Salary Short Paid", accountCredits?.previousSalaryShortPaid],
                          ]}
                          currency={accountSalary?.currency || settlement.currency}
                        />
                        <PrintableSettlementTable
                          title="Deductions"
                          items={[
                            ["Loan Balance", accountDebits?.loanBalance],
                            ["Salary Advance", accountDebits?.salaryAdvance],
                            ["In Lieu of Notice Deduction", accountDebits?.noticeDeduction],
                            ["Unreturned Uniform", accountDebits?.unreturnedUniform],
                            ["Previous Salary Overpaid", accountDebits?.previousSalaryOverpaid],
                         ...accountComponentDeductions.map((item) => [item.name, item.amount]),
                          ]}
                          currency={accountSalary?.currency || settlement.currency}
                        />
                      </div>

                      <div className="exit-settlement-print-totals">
                        <div><span>Total Benefits</span><strong>{moneyText(accountTotals?.totalCredits, accountSalary?.currency || settlement.currency)}</strong></div>
                        <div><span>Total Deductions</span><strong>{moneyText(accountTotals?.totalDebits, accountSalary?.currency || settlement.currency)}</strong></div>
                        <div className="net"><span>Net Exit Settlement</span><strong>{moneyText(accountTotals?.netSettlement, accountSalary?.currency || settlement.currency)}</strong></div>
                      </div>

                      <section className="exit-settlement-print-calculation-note">
                        <h3>Calculation Basis</h3>
                        <pre>{calculationNote}</pre>
                        {snapshot.hrSupplementaryNote ? (
                          <div className="exit-settlement-print-hr-note">
                            <strong>HR Supplementary Note:</strong> {snapshot.hrSupplementaryNote}
                          </div>
                        ) : null}
                      </section>

                      <section className="exit-settlement-headhr-approval">
                        <h3>Head of HR Approval & Signature</h3>
                        <div className="exit-settlement-headhr-signature-grid">
                          <div><span>Role</span><strong>Head of Human Resources</strong></div>
                          <div><span>Name</span><div className="exit-settlement-headhr-signature-line" /></div>
                          <div><span>Signature</span><div className="exit-settlement-headhr-signature-line" /></div>
                          <div><span>Date</span><strong>{dateText(settlement.approvedAt || settlement.calculatedAt)}</strong></div>
                        </div>
                      </section>

                      <section className="exit-settlement-external-workflow">
                        <div className="exit-settlement-external-title">
                          <h3>External Signatory Workflow</h3>
                          <p>To be completed outside CHRiS after Head HR approval and printing.</p>
                        </div>
                        <div className="exit-settlement-signatory-grid">
                          <ExternalSignatoryBlock
                            step="1"
                            title="Auditor Review"
                            fields={["Auditor Name", "Signature", "Date", "Review Remarks"]}
                          />
                          <ExternalSignatoryBlock
                            step="2"
                            title="GM Payout Approval"
                            fields={["General Manager Name", "Signature", "Date", "Approval / Remarks"]}
                          />
                          <ExternalSignatoryBlock
                            step="3"
                            title="Accounts Team Payout Processing"
                            fields={["Processed By", "Signature", "Processing Date", "Payment Reference / Voucher No."]}
                          />
                        </div>
                      </section>

                      <PrintableReportFooter generatedAt={settlement.approvedAt || settlement.calculatedAt} />
                    </section>
                  ) : null}
                </div>
              ) : null}
            </section>
          </div>
        )}
      </div>
    );
  }

  if (employeeNumber) {
    const completedExit = !activeExit ? exitedEmployees.find(employee => employee.employeeNumber === employeeNumber) : null;
    return (
      <div>
        <PageHero
          eyebrow="EMPLOYEE LIFECYCLE"
          title="Process Employee Exit"
          subtitle="Complete the exit workflow for the employee selected from Employee Directory."
          action={
            <button type="button" onClick={() => navigate("/employees/directory")} style={secondaryButton}>
              <FaArrowLeft /> Employee Directory
            </button>
          }
        />

        {feedback ? <div style={feedbackStyle}>{feedback}</div> : null}

        {loading ? (
          <div style={panel}>Loading employee exit workflow...</div>
        ) : !selectedEmployee ? (
          <div style={warning}>Selected employee could not be found.</div>
        ) : (
          <div style={twoColumn}>
            <EmployeeCard employee={selectedEmployee} />

            <section style={panel}>
              {completedExit && supportsSeparationLetter(completedExit.exitProcess) && (
                <div style={{ marginBottom: 16 }}>
                  {separationLetterAction(completedExit.exitProcess)}
                  {renderSeparationLetter(completedExit, completedExit.exitProcess)}
                </div>
              )}
              {!activeExit ? (
                <>
                  <div style={eyebrow}>EXIT INITIATION</div>
                  <h2 style={sectionTitle}>Separation Details</h2>

                  <form onSubmit={initiateExit} style={formGrid}>
                    <Field label="Exit Type">
                      <select value={exitForm.exitType} onChange={(e) => setExitField("exitType", e.target.value)} style={input}>
                        {EXIT_TYPES.map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </select>
                    </Field>

                    {exitForm.exitType === "TERMINATION" && (
                      <>
                        {currentTerminationOptions?.error && <div style={full} role="alert">{currentTerminationOptions.error}</div>}
                        <Field label="Termination Reason Class">
                          <select required style={input} value={exitForm.terminationReasonClass} onChange={(e) => {
                            setExitField("terminationReasonClass", e.target.value);
                            setExitField("disciplinaryCaseId", "");
                          }}>
                            <option value="">{currentTerminationOptions ? "Select reason class" : "Loading reason classes..."}</option>
                            {currentTerminationOptions?.reasonClasses?.map((reason) => (
                              <option key={reason} value={reason}>{reason.toLowerCase().replaceAll("_", " ")}</option>
                            ))}
                          </select>
                        </Field>
                        <Field label="Approving Authority">
                          <ApprovingAuthoritySelect
                            key={terminationEmployeeId}
                            authorities={currentTerminationOptions?.authorities}
                            selectedId={exitForm.terminationAuthorityUserId}
                            onSelect={(id) => setExitField("terminationAuthorityUserId", id)}
                          />
                        </Field>
                        {["MISCONDUCT", "PERFORMANCE"].includes(exitForm.terminationReasonClass) && (
                          <Field label={separateExitWorkflow ? "Related disciplinary or performance case (optional)" : "Closed Disciplinary or Performance Case"}>
                            <ExitSearchSelect
                              key={terminationEmployeeId + ":" + exitForm.terminationReasonClass}
                              label={separateExitWorkflow ? "Related disciplinary or performance case" : "Closed Disciplinary or Performance Case"}
                              placeholder={linkedCases.length ? "Search by case number or decision date" : "No case available to select"}
                              options={linkedCases.map((item) => ({
                                value: item.id,
                                label: item.decidedAt ? item.caseNumber + " - " + dateText(item.decidedAt) : item.caseNumber,
                              }))}
                              selectedId={exitForm.disciplinaryCaseId}
                              onSelect={(id) => setExitField("disciplinaryCaseId", id)}
                              disabled={!linkedCases.length}
                            />
                            {separateExitWorkflow ? (
                              <p style={muted}>You can process this exit while the related case remains open. Linking a case is optional.</p>
                            ) : linkedCaseUnavailable && <p style={muted} role="status">{linkedCaseUnavailable}</p>}
                            {currentTerminationOptions?.error && (
                              <button type="button" style={secondaryButton} onClick={() => {
                                setTerminationOptions(null);
                                setTerminationOptionsReload((count) => count + 1);
                              }}>Retry loading cases</button>
                            )}
                          </Field>
                        )}
                      </>
                    )}

                    <Field label={companyNotice ? "Date Company Gave Notice (blank if none)" : "Notice Date"}>
                      <input type="date" value={exitForm.noticeDate} onChange={(e) => setExitField("noticeDate", e.target.value)} style={input} />
                    </Field>

                    <Field label="Notice Status">
                      <select value={employeeNoticeExempt ? "NOT_REQUIRED" : exitForm.noticeStatus} onChange={(e) => setExitField("noticeStatus", e.target.value)} style={input} disabled={employeeNoticeExempt}>
                        {NOTICE_STATUSES.map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Last Working Day">
                      <input type="date" value={exitForm.lastWorkingDay} onChange={(e) => setExitField("lastWorkingDay", e.target.value)} style={input} required />
                    </Field>

                    <Field label="Entitled Notice Period (Days)">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={requiredNotice}
                        readOnly={autoNotice}
                        onChange={(e) => setExitField("entitledNoticeDays", e.target.value)}
                        style={input}
                        required={!employeeNoticeExempt && !["WAIVED", "NOT_REQUIRED"].includes(String(exitForm.noticeStatus || "").toUpperCase())}
                        placeholder={autoNotice ? "Calculated from service" : "e.g. 30"}
                      />
                      {autoNotice && <small style={muted} aria-live="polite">
                        {employeeNoticeExempt ? "Part-time employment · Employee notice not required" : terms?.error || (terms?.days != null
                          ? `Standard offer · ${terms.band} · Service from ${terms.start} to ${terms.asOf}`
                          : noticeUrl ? "Calculating…" : "Enter the notice date or last working day.")}
                      </small>}
                    </Field>

                    <div style={full}>
                      <section style={exitNoticePreviewCard}>
                        <div style={exitNoticePreviewHeader}>
                          <div>
                            <div style={eyebrow}>NOTICE PERIOD ANALYSIS</div>
                            <strong>Automatic Notice Position</strong>
                          </div>
                          {!waitingForNotice && <span style={noticePreview.waived ? noticeStateNeutral : (Number(noticePreview.deficiencyDays || 0) > 0 ? noticeStateWarning : noticeStateGood)}>
                            {employeeNoticeExempt ? "Notice Not Required" : noticePreview.waived
                              ? "Deduction Waived"
                              : noticePreview.daysGiven == null
                                ? "Enter dates"
                                : Number(noticePreview.deficiencyDays || 0) > 0
                                  ? (companyNotice ? "Company owes notice pay" : "Employee notice shortfall")
                                  : "Notice Satisfied"}
                          </span>}
                        </div>

                        {!waitingForNotice && <div style={exitNoticePreviewGrid}>
                          <div><span>Notice Responsibility</span><strong>{exitForm.exitType === "TERMINATION" ? "Company" : exitForm.exitType === "RESIGNATION" ? "Outgoing employee" : "Review notice terms"}</strong></div>
                          <div><span>Notice Date</span><strong>{exitForm.noticeDate ? dateText(exitForm.noticeDate) : "—"}</strong></div>
                          <div><span>Last Working Day</span><strong>{exitForm.lastWorkingDay ? dateText(exitForm.lastWorkingDay) : "—"}</strong></div>
                          <div><span>Entitled Notice</span><strong>{Number(requiredNotice || 0)} days</strong></div>
                          <div><span>Notice Days Given</span><strong>{noticePreview.daysGiven == null ? "—" : `${noticePreview.daysGiven} days`}</strong></div>
                          <div><span>{companyNotice ? "Days payable by company" : "Notice shortfall days"}</span><strong>{noticePreview.deficiencyDays == null ? "—" : `${noticePreview.deficiencyDays} days`}</strong></div>
                          <div><span>Excess</span><strong>{noticePreview.excessDays == null ? "—" : `${noticePreview.excessDays} days`}</strong></div>
                        </div>}

                        <div style={noticePreviewHelp}>
                          {employeeNoticeExempt ? "No employee notice period, deficiency or notice deduction applies to part-time employees." : companyNotice
                            ? "The saved deficiency flows automatically into the Exit Settlement Account as notice pay owed by the company. The employee notice deduction is zero."
                            : "For resignations, serving the full required notice results in zero notice deduction."}
                        </div>
                      </section>
                    </div>

                    <div style={full}>
                      <Field label="Exit Reason">
                        <textarea value={exitForm.reason} onChange={(e) => setExitField("reason", e.target.value)} style={textarea} required />
                      </Field>
                    </div>

                    <div style={full}>
                      <Field label="HR Notes">
                        <textarea value={exitForm.notes} onChange={(e) => setExitField("notes", e.target.value)} style={textarea} />
                      </Field>
                    </div>

                    <div style={full}>
                      <ExitDocumentSection
                        draft={exitDocumentDraft}
                        setDraft={setExitDocumentDraft}
                        documents={[]}
                        busy={documentBusy}
                        canUpdate={canUpdate}
                        beforeInitiation
                      />
                    </div>

                    <div style={footer}>
                      <span style={muted}>
                        Initiating the exit does not remove the employee. Complete clearance below before final exit.
                      </span>
                      <button type="submit" disabled={busy || !canUpdate || waitingForNotice} style={primaryButton}>
                        <FaSignOutAlt /> {busy ? "Saving..." : "Initiate Exit"}
                      </button>
                    </div>
                  </form>
                </>
              ) : (
                <>
                  <div style={eyebrow}>EXIT CLEARANCE</div>
                  <h2 style={sectionTitle}>Complete Separation Workflow</h2>

                  <div style={processMeta}>
                    <span>Exit Type: <strong>{titleCase(activeExit.exitType)}</strong></span>
                    <span>Last Working Day: <strong>{dateText(activeExit.lastWorkingDay)}</strong></span>
                    <span>Entitled Notice: <strong>{activeExit.entitledNoticeDays ?? 0} days</strong></span>
                    <span>Process: <strong>{titleCase(activeExit.status)}</strong></span>
                  </div>

                  {separationLetterAction(activeExit)}
                  {renderSeparationLetter(selectedEmployee, activeExit)}

                  <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 12, margin: "12px 0" }}>
                    <label style={{ ...clearanceItem, cursor: "pointer" }}>
                      <input type="checkbox" checked={allChecked}
                        ref={box => { if (box) box.indeterminate = checkedCount > 0 && !allChecked; }}
                        disabled={busy || !canUpdate}
                        onChange={event => changeClearance(Object.fromEntries(
                          CLEARANCE_ITEMS.map(([key]) => [key, event.target.checked])
                        ))}
                        style={{ accentColor: "#087A43" }} />
                      {allChecked ? "Clear All" : "Select All"}
                    </label>
                    <span role="status" style={muted}>
                      {checkedCount} of {CLEARANCE_ITEMS.length} selected
                      {clearanceSaving ? " · Saving…" : edit?.saved ? " · Saved" : ""}
                    </span>
                  </div>
                  {edit?.error && <p role="alert">{edit.error} Showing last confirmed selections. Refresh to verify before completing the exit.</p>}
                  <div style={clearanceGrid}>
                    {CLEARANCE_ITEMS.map(([key, label]) => (
                      <label key={key} style={clearanceItem}>
                        <input
                          type="checkbox"
                          checked={Boolean(visibleClearance[key])}
                          onChange={event => changeClearance({ [key]: event.target.checked })}
                          disabled={busy || !canUpdate}
                          style={{ accentColor: "#087A43" }}
                        />
                        {label}
                      </label>
                    ))}
                  </div>

                  <div style={{ marginTop: 18 }}>
                    <ExitDocumentSection
                      draft={exitDocumentDraft}
                      setDraft={setExitDocumentDraft}
                      documents={exitDocuments}
                      busy={documentBusy}
                      canUpdate={canUpdate}
                      onUpload={saveExitDocument}
                      onDelete={deleteExitDocument}
                    />
                  </div>

                  <div style={{ marginTop: 18 }}>
                    <Field label="Cancellation Reason">
                      <textarea
                        value={cancellationReason}
                        onChange={(event) =>
                          setCancellationReason(event.target.value)
                        }
                        placeholder="Enter the reason if this exit process is being cancelled."
                        style={textarea}
                        disabled={busy || !canUpdate}
                      />
                    </Field>
                    <div style={{ ...muted, marginTop: 7 }}>
                      Required only when cancelling the exit process. The reason is retained in the exit audit record.
                    </div>
                  </div>

<div style={footer}>
  <span style={muted}>
    All six clearance items must be complete before CHRIS closes the employment episode.
  </span>

  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 10,
      flexWrap: "wrap",
    }}
  >
    <button
      type="button"
      onClick={cancelExit}
      disabled={clearanceSaving ||
        busy ||
        !canUpdate ||
        !String(cancellationReason || "").trim()
      }
      style={{
        ...secondaryButton,
        opacity:
          String(cancellationReason || "").trim()
            ? 1
            : 0.45,
        minHeight: 42,
        borderColor: "rgba(239,68,68,.65)",
        background: "rgba(127,29,29,.20)",
        color: "#FCA5A5",
        fontWeight: 900,
      }}
    >
      Cancel Exit Processing
    </button>

    <button
      type="button"
      onClick={completeExit}
      disabled={
        busy ||
        clearanceSaving || Boolean(edit?.error) || !allChecked ||
        !activeExit.clearanceComplete ||
        !canUpdate
      }
      style={{
        ...primaryButton,
        opacity:
          activeExit.clearanceComplete
            ? 1
            : 0.42,
      }}
    >
      <FaCheckCircle /> Complete Exit
    </button>
  </div>
</div>
                </>
              )}
            </section>
          </div>
        )}
      </div>
    );
  }

  if (rehireNumber) {
    return (
      <div>
        <PageHero
          eyebrow="EMPLOYEE LIFECYCLE"
          title="Rehire Employee"
          subtitle="Start a new employment episode while preserving the employee's permanent CHRIS identity and history."
          action={
            <button type="button" onClick={() => navigate("/employees/exits")} style={secondaryButton}>
              <FaArrowLeft /> Exited Employees
            </button>
          }
        />

        {feedback ? <div style={feedbackStyle}>{feedback}</div> : null}

        {loading ? (
          <div style={panel}>Loading rehire workflow...</div>
        ) : !rehireEmployee ? (
          <div style={warning}>Selected exited employee could not be found.</div>
        ) : ["ACTIVE","PROBATION","LEAVE","SUSPENDED"].includes(rehireEmployee.status) ? (
          <div style={warning}>This employee already has current employment. Rehire is unavailable.</div>
        ) : (
          <div style={twoColumn}>
            <EmployeeCard employee={rehireEmployee} />

            <section style={panel}>
              <div style={eyebrow}>NEW EMPLOYMENT EPISODE</div>
              <h2 style={sectionTitle}>Rehire Details</h2>

              <form onSubmit={processRehire} style={formGrid}>
                <Field label="Employment Status">
                  <select value={rehireForm.status} onChange={(e) => setRehireField("status", e.target.value)} style={input}>
                    <option value="ACTIVE">Active</option>
                    <option value="PROBATION">Probation</option>
                  </select>
                </Field>

                <Field label="Effective Date">
                  <input type="date" value={rehireForm.effectiveDate} onChange={(e) => setRehireField("effectiveDate", e.target.value)} style={input} required />
                </Field>

                <Field label="Department">
                  <select value={rehireForm.departmentId} onChange={(e) => setRehireField("departmentId", e.target.value)} style={input} required>
                    <option value="">Select department</option>
                    {departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </Field>

                <Field label="Designation">
                  <select value={rehireForm.designationId} onChange={(e) => setRehireField("designationId", e.target.value)} style={input} required>
                    <option value="">Select designation</option>
                    {rehireDesignationOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </Field>

                <Field label="Work Location">
                  <select value={rehireForm.locationId} onChange={(e) => setRehireField("locationId", e.target.value)} style={input} required>
                    <option value="">Select location</option>
                    {locations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </Field>

                <div style={full}>
                  <Field label="Rehire Reason">
                    <textarea value={rehireForm.reason} onChange={(e) => setRehireField("reason", e.target.value)} style={textarea} required />
                  </Field>
                </div>

                <div style={full}>
                  <Field label="HR Notes">
                    <textarea value={rehireForm.notes} onChange={(e) => setRehireField("notes", e.target.value)} style={textarea} />
                  </Field>
                </div>

                <div style={footer}>
                  <span style={muted}>Rehire creates a new employment episode; previous exit history remains preserved.</span>
                  <button type="submit" disabled={busy || !canUpdate} style={primaryButton}>
                    <FaRedo /> {busy ? "Saving..." : "Rehire Employee"}
                  </button>
                </div>
              </form>
            </section>
          </div>
        )}
      </div>
    );
  }

  const settlementEmployees = exitedEmployees.filter((employee) => employee.exitProcess?.id);
  const letterEmployees = exitedEmployees.filter(employee => supportsSeparationLetter(employee.exitProcess) || supportsAdditionalLetters(employee.exitProcess));
  const toggleExitAction = (key) => setExpandedExitAction(current => current === key ? null : key);
  const closeExitAction = () => setExpandedExitAction(null);
  const updateExitRegisterQuery = (value) => { setExitRegisterQuery(value); closeExitAction(); };

  return (
    <div>
      <PageHero
        eyebrow="EMPLOYEE LIFECYCLE"
        title={exitSection === "letters" ? "Separation Letters" : exitSection === "settlements" ? "Employee Exit Settlement Account" : "Exited Employees"}
        subtitle={exitSection === "letters" ? "Prepare and review separation, resignation acceptance and pension letters." : exitSection === "settlements"
          ? "Prepare, approve and print employee exit settlement accounts from one dedicated workspace."
          : "Current-state exit register for employees whose employment relationship has concluded."}
      />

      <div style={exitWorkspaceTabs}>
        <button
          type="button"
          style={exitSection === "register" ? exitWorkspaceTabActive : exitWorkspaceTab}
          onClick={() => { closeExitAction(); navigate("/employees/exits"); }}
        >
          Exit Register
        </button>
        {separateExitWorkflow && (
          <button type="button" style={exitSection === "letters" ? exitWorkspaceTabActive : exitWorkspaceTab}
            onClick={() => { closeExitAction(); navigate("/employees/exits?section=letters"); }}>
            Separation Letters
            <span style={tabCountBadge}>{letterEmployees.length}</span>
          </button>
        )}
        <button
          type="button"
          style={exitSection === "settlements" ? exitWorkspaceTabActive : exitWorkspaceTab}
          onClick={() => { closeExitAction(); navigate("/employees/exits?section=settlements"); }}
        >
          Exit Settlement Account
          <span style={tabCountBadge}>{settlementEmployees.length}</span>
        </button>
      </div>

      {feedback ? <div style={feedbackStyle}>{feedback}</div> : null}

      {renderSeparationLetter(registerLetterEmployee, registerLetterEmployee?.exitProcess)}
      {additionalExitLetter && canUpdate && <section style={panel}><AdditionalExitLetter key={`${additionalExitLetter.exitId}:${additionalExitLetter.kind}`} {...additionalExitLetter} onClose={() => { setAdditionalExitLetter(null); if (exitSection === "letters") loadPendingAdditionalLetters(); }} /></section>}

      {exitSection === "letters" ? (
        <section style={panel}>
          <h2 style={sectionTitle}>Separation Letters</h2>
          {additionalPending.error && <p role="alert" style={muted}>{additionalPending.error}</p>}
          {additionalPending.visible && <section style={{...panel,marginTop:14,marginBottom:14}}><h3 style={sectionTitle}>Pending Head HR approval · {additionalPending.rows.length}</h3>{additionalPending.rows.length ? <ul>{additionalPending.rows.map(row => <li key={`${row.exitId}-${row.kind}`} style={{marginBottom:10}}><strong>{row.employeeName}</strong> · {row.employeeNumber} · {row.kind === "resignation-acceptance" ? "Resignation Acceptance" : "Pension Non-Indebtedness"}{" "}<button type="button" style={rehireButton} disabled={!canUpdate} onClick={() => {setDismissalLetterExitId(null);setAdditionalExitLetter({exitId:row.exitId,kind:row.kind});}}>Review letter</button></li>)}</ul> : <p style={muted}>No additional letters awaiting approval.</p>}</section>}
          {!canUpdate && <p style={muted}>Employee update permission is required to open letters.</p>}
          {loading ? <p>Loading eligible exits…</p> : letterEmployees.length ? (
            <ul>
              {letterEmployees.map(employee => <li key={employee.exitProcess.id} style={{ marginBottom: 12 }}>
                <strong>{nameOf(employee)}</strong> · {employee.employeeNumber} · {titleCase(employee.exitProcess.exitType)} · {dateText(employee.exitProcess.effectiveDate)}{" "}
                {separationLetterAction(employee.exitProcess, rehireButton)}{" "}{additionalLetterActions(employee.exitProcess)}
              </li>)}
            </ul>
          ) : <p>No eligible exit letters were found.</p>}
        </section>
      ) : exitSection === "settlements" ? (
        <section style={panel}>
          <div style={sectionHeader}>
            <div>
              <div style={eyebrow}>FINANCIAL CLOSURE</div>
              <h2 style={sectionTitle}>Employee Exit Settlement Accounts</h2>
              <div style={muted}>Head HR prepares and approves in CHRiS. Auditor review, GM payout approval and Accounts payout processing continue externally on the printed document.</div>
            </div>
            <span style={countBadge}>
              {loading ? "..." : settlementEmployees.length} account{settlementEmployees.length === 1 ? "" : "s"}
            </span>
          </div>

          {loading ? (
            <div style={empty}>Loading exit settlement accounts...</div>
          ) : settlementEmployees.length ? (
            <div style={tableWrap}>
              <table style={table}>
                <thead>
                  <tr>
                    <th style={th}>Employee</th>
                    <th style={th}>Department</th>
                    <th style={th}>Exit Type</th>
                    <th style={th}>Exit Date</th>
                    <th style={th}>Financial Status</th>
                    <th style={th}>Net Settlement</th>
                    <th style={th}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {settlementEmployees.map((employee) => {
                    const key = `settlements-${employee.exitProcess?.id || employee.employeeId}`;
                    return (
                    <ExpandableExitRow key={key} rowId={key} employeeName={nameOf(employee)} columnCount={7}
                      expanded={expandedExitAction === key} onToggle={() => toggleExitAction(key)} onClose={closeExitAction}
                      actions={<><button
                          type="button"
                          onClick={() => navigate(`/employees/exits?settlement=${encodeURIComponent(employee.exitProcess.id)}`)}
                          style={primaryButton}
                        >
                          Open Settlement Account
                        </button>
                        {separationLetterAction(employee.exitProcess, rehireButton)}{additionalLetterActions(employee.exitProcess)}</>}>
                      <td style={td}>
                        <strong style={{ color: "#F7FAF8" }}>{nameOf(employee)}</strong>
                        <div style={muted}>{employee.employeeNumber}</div>
                      </td>
                      <td style={td}>{employee.department?.name || "-"}</td>
                      <td style={td}>{titleCase(employee.exitProcess?.exitType)}</td>
                      <td style={td}>{dateText(employee.exitProcess?.effectiveDate || employee.exitDate)}</td>
                      <td style={td}><strong>{titleCase(employee.exitProcess?.financialStatus || "NOT_STARTED")}</strong></td>
                      <td style={td}>
                        {employee.exitProcess?.settlement
                          ? moneyText(employee.exitProcess.settlement.netSettlement, employee.exitProcess.settlement.currency)
                          : "Not calculated"}
                      </td>
                    </ExpandableExitRow>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={empty}>No exited employee currently has an exit process available for settlement.</div>
          )}
        </section>
      ) : (
      <section style={panel}>
        <div style={sectionHeader}>
          <div>
            <div style={eyebrow}>EXIT REGISTER</div>
            <h2 style={sectionTitle}>Exited Employee Records</h2>
            {separateExitWorkflow && <div style={muted}>Open an employee’s actions to prepare eligible separation, resignation acceptance and pension letters.</div>}
          </div>
          <span style={countBadge} role="status" aria-live="polite">
            {loading ? "Loading..." : exitRegisterQuery.trim()
              ? `${filteredExitedEmployees.length} of ${exitedEmployees.length} records`
              : `${exitedEmployees.length} record${exitedEmployees.length === 1 ? "" : "s"}`}
          </span>
        </div>
        <div style={exitRegisterSearchRow}>
          <label style={{ ...field, flex: "1 1 260px", maxWidth: 440 }}>
            <span style={fieldLabel}>Search employee</span>
            <span style={{ position: "relative", display: "block" }}>
              <FaSearch aria-hidden="true" style={exitRegisterSearchIcon} />
              <input type="search" value={exitRegisterQuery} onChange={event => updateExitRegisterQuery(event.target.value)}
                placeholder="Search by employee name or number" style={{ ...input, paddingLeft: 36 }} />
            </span>
          </label>
          {exitRegisterQuery && <button type="button" style={secondaryButton} onClick={() => updateExitRegisterQuery("")}>Clear search</button>}
        </div>

        {loading ? (
          <div style={empty}>Loading exited employees...</div>
        ) : filteredExitedEmployees.length ? (
          <div style={tableWrap}>
            <table style={table}>
              <thead>
                <tr>
                  <th style={th}>Employee</th>
                  <th style={th}>Department</th>
                  <th style={th}>Designation</th>
                  <th style={th}>Location</th>
                  <th style={th}>Status at exit</th>
                  <th style={th}>Exit Date</th>
                  <th style={th}>Exit Workflow</th>
                  <th style={th}>Financial Closure</th>
                  <th style={th}>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredExitedEmployees.map((employee) => {
                  const key = `register-${employee.exitProcess?.id || employee.employeeId}`;
                  return (
                  <ExpandableExitRow key={key} rowId={key} employeeName={nameOf(employee)} columnCount={9}
                    expanded={expandedExitAction === key} onToggle={() => toggleExitAction(key)} onClose={closeExitAction}
                    actions={<>{separationLetterAction(employee.exitProcess, rehireButton)}{additionalLetterActions(employee.exitProcess)}
                        {employee.exitProcess?.id ? <button type="button" onClick={() => navigate(`/employees/exits?settlement=${encodeURIComponent(employee.exitProcess.id)}`)} style={rehireButton}>Settlement</button> : null}
                        {canUpdate && canManagePayroll && employee.exitProcess?.status==="COMPLETED" && employee.canRehire && <button type="button" style={rehireButton} disabled={busy} onClick={()=>restoreCompletedExit(employee)}>Cancel Exit &amp; Restore</button>}
                        <button type="button" onClick={() => navigate(`/employees/exits?rehire=${encodeURIComponent(employee.employeeNumber)}`)} style={rehireButton} disabled={!canUpdate || !employee.canRehire}><FaRedo /> Rehire</button></>}>
                    <td style={td}>
                      <strong style={{ color: "#F7FAF8" }}>{nameOf(employee)}</strong>
                      <div style={muted}>{employee.employeeNumber}</div>
                    </td>
                    <td style={td}>{employee.department?.name || "-"}</td>
                    <td style={td}>{employee.designation?.name || "-"}</td>
                    <td style={td}>{employee.location?.name || "-"}</td>
                    <td style={td}>
                      {employee.exitStatus ? <EmployeeStatusBadge status={employee.exitStatus} /> : titleCase(employee.exitProcess?.exitType || "UNKNOWN")}
                      {employee.rehiredOn && <div style={muted}>Subsequently re-employed · {dateText(employee.rehiredOn)}</div>}
                    </td>
                    <td style={td}>{dateText(employee.exitProcess?.effectiveDate || employee.exitDate)}</td>
                    <td style={td}>{employee.exitProcess ? `${titleCase(employee.exitProcess.status)} · ${titleCase(employee.exitProcess.exitType)}` : "Not recorded"}</td>
                    <td style={td}>
                      <strong>{titleCase(employee.exitProcess?.financialStatus || "NOT_STARTED")}</strong>
                      {employee.exitProcess?.settlement ? <div style={muted}>{moneyText(employee.exitProcess.settlement.netSettlement, employee.exitProcess.settlement.currency)} net</div> : null}
                    </td>
                  </ExpandableExitRow>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={empty}>{exitRegisterQuery.trim() && exitedEmployees.length ? "No employees match your search." : "No exited employee records yet."}</div>
        )}
      </section>
      )}
    </div>
  );
}

function filterExitedEmployees(employees, query) {
  const terms = String(query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return employees;
  return employees.filter(employee => {
    const searchable = `${nameOf(employee)} ${employee.employeeNumber || ""}`.toLowerCase();
    return terms.every(term => searchable.includes(term));
  });
}

function ExpandableExitRow({ rowId, employeeName, columnCount, expanded, onToggle, onClose, actions, children }) {
  const triggerRef = useRef(null);
  const actionId = `exit-actions-${rowId}`;
  return <>
    <tr>
      {children}
      <td style={{ ...td, width: 52, textAlign: "center" }}>
        <button ref={triggerRef} type="button" style={expanded ? { ...exitActionIcon, background: "rgba(212,175,55,.20)" } : exitActionIcon}
          aria-label={`${expanded ? "Hide" : "Show"} actions for ${employeeName}`} aria-expanded={expanded}
          aria-controls={expanded ? actionId : undefined} title={expanded ? "Hide actions" : "Show actions"} onClick={onToggle}
          onKeyDown={event => { if (expanded && event.key === "Escape") { event.preventDefault(); onClose(); } }}>
          {expanded ? <FaChevronUp aria-hidden="true" /> : <FaEllipsisH aria-hidden="true" />}
        </button>
      </td>
    </tr>
    {expanded && <tr>
      <td colSpan={columnCount} style={exitExpandedActionCell}>
        <div id={actionId} role="group" aria-label={`Actions for ${employeeName}`} style={exitExpandedActionRow}
          onClick={event => { if (event.target.closest("button:not(:disabled)")) onClose(); }}
          onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); onClose(); triggerRef.current?.focus(); } }}>
          {actions}
        </div>
      </td>
    </tr>}
  </>;
}

function PageHero({ eyebrow: kicker, title, subtitle, action }) {
  return (
    <div style={hero}>
      <div>
        <div style={eyebrow}>{kicker}</div>
        <h1 style={pageTitle}>{title}</h1>
        <p style={subtitleStyle}>{subtitle}</p>
      </div>
      {action || null}
    </div>
  );
}

function EmployeeCard({ employee }) {
  return (
    <section style={employeeCard}>
      <div style={eyebrow}>SELECTED EMPLOYEE</div>
      <h2 style={employeeNameStyle}>{nameOf(employee)}</h2>
      <div style={employeeNumberStyle}>{employee.employeeNumber}</div>
      <div style={divider} />
      <Info label="Department" value={employee.department?.name || "-"} />
      <Info label="Designation" value={employee.designation?.name || "-"} />
      <Info label="Location" value={employee.location?.name || "-"} />
      <Info label="Current Status" value={titleCase(employee.status)} />
    </section>
  );
}

function Info({ label, value }) {
  return (
    <div style={infoRow}>
      <span style={muted}>{label}</span>
      <strong style={infoValue}>{value}</strong>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label style={field}>
      <span style={fieldLabel}>{label}</span>
      {children}
    </label>
  );
}

function ExitDocumentSection({
  draft,
  setDraft,
  documents,
  busy,
  canUpdate,
  onUpload,
  onDelete,
  beforeInitiation = false,
  forcedCategory = null,
  title = "Supporting Exit Documents",
  description = null,
  totalDocumentCount = null,
}) {
  const queue = Array.isArray(draft.queue) ? draft.queue : [];
  const persistedCount = totalDocumentCount == null ? Number(documents?.length || 0) : Number(totalDocumentCount || 0);
  const remainingSlots = Math.max(0, 10 - persistedCount);
  const availableToQueue = Math.max(0, remainingSlots - queue.length);

  function queueFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const accepted = files.slice(0, availableToQueue);
    setDraft((current) => ({
      ...current,
      file: null,
      queue: [
        ...(current.queue || []),
        ...accepted.map((file) => ({
          id: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2)}`,
          file,
          category: forcedCategory || current.category || "OTHER_EXIT_DOCUMENT",
          notes: "",
        })),
      ],
    }));
  }

  function updateQueueItem(id, patch) {
    setDraft((current) => ({
      ...current,
      queue: (current.queue || []).map((item) =>
        item.id === id ? { ...item, ...patch } : item
      ),
    }));
  }

  function removeQueueItem(id) {
    setDraft((current) => ({
      ...current,
      queue: (current.queue || []).filter((item) => item.id !== id),
    }));
  }

  return (
    <section style={exitDocumentPanel}>
      <div style={exitDocumentHeader}>
        <div>
          <div style={eyebrow}>EXIT DOCUMENTS</div>
          <h3 style={exitDocumentTitle}>{title}</h3>
          <div style={muted}>
            {description || (beforeInitiation
              ? "Select up to 10 supporting exit documents. CHRiS will link the complete queue to the exit process when you click Initiate Exit."
              : "Upload and retain up to 10 resignation, termination, retirement, clearance, handover, settlement-payment or other separation documents for this exit record.")}
          </div>
        </div>
        <span style={countBadge}>
          {beforeInitiation ? queue.length : persistedCount + queue.length}/10
        </span>
      </div>

      <div style={exitDocumentGrid}>
        {!forcedCategory ? (
          <Field label="Default Document Type">
            <select
              value={draft.category}
              onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value }))}
              style={input}
              disabled={!canUpdate || busy}
            >
              {EXIT_DOCUMENT_TYPES.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </Field>
        ) : null}

        <Field label={forcedCategory ? "Choose Payment Proof File(s)" : "Choose File(s)"}>
          <input
            key={queue.map((item) => item.id).join("|") || "empty-exit-documents"}
            type="file"
            multiple
            accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
            onChange={(event) => {
              queueFiles(event.target.files);
              event.target.value = "";
            }}
            style={fileInput}
            disabled={!canUpdate || busy || availableToQueue <= 0}
          />
        </Field>
      </div>

      <div style={{ ...muted, marginTop: 8 }}>
        Maximum 10 documents per exit process · Maximum 10 MB per file · {remainingSlots} slot{remainingSlots === 1 ? "" : "s"} remaining.
      </div>

      {queue.length ? (
        <div style={exitDocumentQueue}>
          {queue.map((item, index) => (
            <div key={item.id} style={exitDocumentQueueRow}>
              <div style={exitDocumentQueueIndex}>{index + 1}</div>
              <div style={exitDocumentQueueFields}>
                <div>
                  <strong style={{ color: "#F7FAF8" }}>{item.file.name}</strong>
                  <div style={muted}>{Math.max(1, Math.round(Number(item.file.size || 0) / 1024))} KB</div>
                </div>
                {!forcedCategory ? (
                  <select
                    value={item.category}
                    onChange={(event) => updateQueueItem(item.id, { category: event.target.value })}
                    style={compactInput}
                    disabled={!canUpdate || busy}
                  >
                    {EXIT_DOCUMENT_TYPES.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                ) : (
                  <strong style={{ color: "#F6D35D", fontSize: 10 }}>Exit Settlement Payment Proof</strong>
                )}
                <input
                  value={item.notes || ""}
                  onChange={(event) => updateQueueItem(item.id, { notes: event.target.value })}
                  style={compactInput}
                  placeholder="Optional reference / note"
                  disabled={!canUpdate || busy}
                />
              </div>
              <button
                type="button"
                style={dangerButton}
                onClick={() => removeQueueItem(item.id)}
                disabled={!canUpdate || busy}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {!beforeInitiation ? (
        <>
          <div style={exitDocumentActions}>
            <span style={muted}>{queue.length ? `${queue.length} document${queue.length === 1 ? "" : "s"} ready` : "Select files to add to the upload queue."}</span>
            <button
              type="button"
              style={secondaryButton}
              disabled={!canUpdate || busy || !queue.length}
              onClick={onUpload}
            >
              {busy ? "Uploading..." : `Upload ${queue.length || ""} Document${queue.length === 1 ? "" : "s"}`}
            </button>
          </div>

          {documents.length ? (
            <div style={exitDocumentList}>
              {documents.map((document) => (
                <div key={document.id} style={exitDocumentRow}>
                  <div>
                    <strong>{document.categoryLabel || titleCase(document.category)}</strong>
                    <div style={muted}>{document.originalName}</div>
                    {document.notes ? <div style={muted}>{document.notes}</div> : null}
                  </div>
                  <button
                    type="button"
                    style={dangerButton}
                    disabled={!canUpdate || busy}
                    onClick={() => onDelete?.(document.id)}
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ ...muted, marginTop: 10 }}>No exit documents uploaded yet.</div>
          )}
        </>
      ) : null}
    </section>
  );
}

function ApprovingAuthoritySelect({ authorities, selectedId, onSelect }) {
  const options = (authorities || []).map((user) => {
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
    return { value: user.id, label: name ? [name, user.email].filter(Boolean).join(" - ") : user.email };
  });
  return <ExitSearchSelect label="Approving Authority" placeholder="Search by name or email" options={options} selectedId={selectedId} onSelect={onSelect} />;
}

function ExitSearchSelect({ label, placeholder, options, selectedId, onSelect, disabled }) {
  const [query, setQuery] = useState("");
  const selected = options.find(({ value }) => value === selectedId);
  return (
    <SearchableRegistrySelect
      ariaLabel={label}
      placeholder={placeholder}
      disabled={disabled}
      value={selected?.label ?? query}
      options={options}
      inputStyle={input}
      onChange={(text, option) => {
        setQuery(option ? "" : text);
        onSelect(option?.value || "");
      }}
    />
  );
}

function SettlementNoticeSummary({
  noticeDate,
  lastWorkingDay,
  requiredDays,
  daysGiven,
  deficiencyDays,
  excessDays,
  waived,
  notRequired = false,
  deduction,
  currency = "NGN",
}) {
  const required = Number(requiredDays || 0);
  const given = Number(daysGiven || 0);
  const deficiency = Number(deficiencyDays || 0);
  const excess = Number(excessDays || 0);

  return (
    <section style={noticeSummaryCard}>
      <div style={noticeSummaryHeader}>
        <strong>Notice Period Analysis</strong>
        <span>{notRequired ? "Notice Not Required" : waived ? "Deduction Waived" : deficiency > 0 ? "Deficient Notice" : "Notice Satisfied"}</span>
      </div>
      <div style={noticeSummaryGrid}>
        <div><span>Notice Date</span><strong>{dateText(noticeDate)}</strong></div>
        <div><span>Last Working Day</span><strong>{dateText(lastWorkingDay)}</strong></div>
        <div><span>Entitled Notice</span><strong>{required} {required === 1 ? "day" : "days"}</strong></div>
        <div><span>Notice Days Given</span><strong>{given} {given === 1 ? "day" : "days"}</strong></div>
        <div><span>Deficiency</span><strong>{deficiency} {deficiency === 1 ? "day" : "days"}</strong></div>
        <div><span>Excess</span><strong>{excess} {excess === 1 ? "day" : "days"}</strong></div>
      </div>
      <div style={noticeDeductionRow}>
        <span>In Lieu of Notice Deduction</span>
        <strong>{moneyText(deduction, currency)}</strong>
      </div>
    </section>
  );
}

function PrintableSettlementTable({ title, items, currency = "NGN" }) {
  return (
    <section className="exit-settlement-print-table-section">
      <h3>{title}</h3>
      <table>
        <thead>
          <tr><th>Settlement Item</th><th>Amount</th></tr>
        </thead>
        <tbody>
          {items.map(([label, value]) => (
            <tr key={label}>
              <td>{label}</td>
              <td>{moneyText(value, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function ExternalSignatoryBlock({ step, title, fields }) {
  return (
    <section className="exit-settlement-signatory-block">
      <div className="exit-settlement-signatory-heading">
        <span>{step}</span>
        <strong>{title}</strong>
      </div>
      {fields.map((field) => (
        <div className="exit-settlement-sign-line" key={field}>
          <span>{field}</span>
          <div />
        </div>
      ))}
    </section>
  );
}

function SettlementComponentDeductions({ rows = [], catalogue, onChange, disabled, currency }) {
  function update(index, patch) {
    onChange(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  const unused = catalogue.filter((item) => !rows.some((row) => row.componentCode === item.code));
  return <div style={{ borderTop: "1px solid rgba(212,175,55,.25)", marginTop: 12, padding: 12, display: "grid", gap: 10 }}>
    <strong>Additional Deduction Components</strong>
    <small style={muted}>Select configured deductions and enter only the verified outstanding amount. Do not repeat recoveries in payroll, loan or advance accounts.</small>
    {rows.map((row, index) => <div key={index} style={{ display: "grid", gap: 8, padding: 10, border: "1px solid rgba(212,175,55,.25)", borderRadius: 8 }}>
      <Field label="Deduction Component">
        <select required style={input} value={row.componentCode} disabled={disabled} onChange={(e) => update(index, { componentCode: e.target.value, confirmed: false })}>
          <option value="">Select deduction component</option>
          {row.componentCode && !catalogue.some((item) => item.code === row.componentCode) ? <option value={row.componentCode}>{row.componentCode} (unavailable)</option> : null}
          {catalogue.filter((item) => item.code === row.componentCode || unused.some((option) => option.code === item.code)).map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
        </select>
      </Field>
      <Field label={`Outstanding Amount (${currency || "NGN"})`}>
        <input required type="number" min="0.01" max="9999999999.99" step="0.01" style={input} value={row.amount} disabled={disabled} onChange={(e) => update(index, { amount: e.target.value, confirmed: false })} />
      </Field>
      <Field label="Recovery Reference / Reason">
        <input required maxLength={100} style={input} value={row.reference} disabled={disabled} onChange={(e) => update(index, { reference: e.target.value, confirmed: false })} />
      </Field>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <input required type="checkbox" checked={row.confirmed} disabled={disabled} onChange={(e) => update(index, { confirmed: e.target.checked })} />
        I confirm this amount is outstanding and not being recovered elsewhere.
      </label>
      <button type="button" style={secondaryButton} disabled={disabled} onClick={() => onChange(rows.filter((_, i) => i !== index))}>Remove Deduction</button>
    </div>)}
    <button type="button" style={secondaryButton} disabled={disabled || !unused.length || rows.length >= 10 || rows.some((row) => !row.componentCode)} onClick={() => onChange([...rows, { componentCode: "", amount: "", reference: "", confirmed: false }])}>+ Add Deduction Component</button>
    {!catalogue.length ? <small style={muted}>No eligible active payroll deduction components are available.</small> : null}
  </div>;
}

function SettlementAccountSection({ title, tone, children }) {
  return (
    <section style={tone === "credit" ? settlementCreditCard : settlementDebitCard}>
      <div style={settlementAccountHeader}>
        <span>{title}</span>
        <span>{tone === "credit" ? "Employee Entitlements" : "Employee Recoveries"}</span>
      </div>
      <div>{children}</div>
    </section>
  );
}

function SettlementLine({ label, value, currency = "NGN", source }) {
  return (
    <div style={settlementLine}>
      <div>
        <strong style={settlementLineLabel}>{label}</strong>
        {source ? <span style={settlementLineSource}>{source}</span> : null}
      </div>
      <strong style={settlementLineAmount}>{moneyText(value, currency)}</strong>
    </div>
  );
}

function SettlementInputLine({
  label,
  inputLabel = "Amount",
  value,
  onChange,
  amount,
  currency = "NGN",
  hideAmount = false,
  step,
}) {
  return (
    <div style={settlementInputLine}>
      <div>
        <strong style={settlementLineLabel}>{label}</strong>
        <span style={settlementLineSource}>HR Entry · {inputLabel}</span>
      </div>
      <div style={settlementInputValue}>
        <input
          type="number"
          min="0"
          step={step ?? (inputLabel.toLowerCase().includes("day") ? "0.5" : "0.01")}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          style={settlementMiniInput}
          aria-label={`${label} ${inputLabel}`}
        />
        {!hideAmount ? <strong style={settlementLineAmount}>{moneyText(amount, currency)}</strong> : null}
      </div>
    </div>
  );
}

const noticeSummaryCard = {
  margin: "8px 10px 10px",
  padding: 10,
  border: "1px solid rgba(212,175,55,.24)",
  borderRadius: 10,
  background: "rgba(0,0,0,.14)",
};

const noticeSummaryHeader = {
  display: "flex",
  justifyContent: "space-between",
  gap: 10,
  alignItems: "center",
  marginBottom: 9,
  color: "#F7FAF8",
  fontSize: 10,
};

const noticeSummaryGrid = {
  display: "grid",
  gridTemplateColumns: "repeat(2,minmax(0,1fr))",
  gap: 7,
};

const noticeDeductionRow = {
  display: "flex",
  justifyContent: "space-between",
  gap: 10,
  alignItems: "center",
  marginTop: 9,
  paddingTop: 8,
  borderTop: "1px solid rgba(255,255,255,.07)",
  color: "#F6D35D",
  fontSize: 11,
  fontWeight: 900,
};

const exitNoticePreviewCard = {
  padding: 13,
  border: "1px solid rgba(212,175,55,.24)",
  borderRadius: 12,
  background: "linear-gradient(145deg,rgba(6,55,34,.58),rgba(2,23,15,.72))",
};

const exitNoticePreviewHeader = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 12,
  marginBottom: 10,
  color: "#F7FAF8",
};

const exitNoticePreviewGrid = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit,minmax(145px,1fr))",
  gap: 8,
};

const noticePreviewHelp = {
  marginTop: 10,
  paddingTop: 9,
  borderTop: "1px solid rgba(255,255,255,.07)",
  color: "#8EA89A",
  fontSize: 9.5,
  lineHeight: 1.45,
};

const noticeStateGood = {
  padding: "5px 8px",
  borderRadius: 999,
  background: "rgba(46,233,139,.10)",
  border: "1px solid rgba(46,233,139,.32)",
  color: "#2EE98B",
  fontSize: 9,
  fontWeight: 900,
};

const noticeStateWarning = {
  ...noticeStateGood,
  background: "rgba(246,211,93,.10)",
  border: "1px solid rgba(246,211,93,.34)",
  color: "#F6D35D",
};

const noticeStateNeutral = {
  ...noticeStateGood,
  background: "rgba(148,163,184,.10)",
  border: "1px solid rgba(148,163,184,.30)",
  color: "#CBD5E1",
};

const exitDocumentPanel = {
  padding: 14,
  border: "1px solid rgba(212,175,55,.24)",
  borderRadius: 13,
  background: "rgba(5,43,27,.50)",
};

const exitDocumentHeader = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: 12,
  marginBottom: 12,
};

const exitDocumentTitle = {
  margin: "3px 0 4px",
  color: "#F7FAF8",
  fontSize: 14,
};

const exitDocumentGrid = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))",
  gap: 10,
};

const fileInput = {
  width: "100%",
  minHeight: 43,
  boxSizing: "border-box",
  border: "1px solid rgba(212,175,55,.20)",
  borderRadius: 9,
  outline: "none",
  background: "#061A11",
  color: "#F5F7F6",
  padding: "8px 10px",
  fontSize: 13,
};

const exitDocumentQueue = {
  display: "grid",
  gap: 8,
  marginTop: 12,
};

const exitDocumentQueueRow = {
  display: "grid",
  gridTemplateColumns: "28px minmax(0,1fr) auto",
  gap: 9,
  alignItems: "center",
  padding: "9px 10px",
  border: "1px solid rgba(46,233,139,.18)",
  borderRadius: 9,
  background: "rgba(46,233,139,.045)",
};

const exitDocumentQueueIndex = {
  display: "grid",
  placeItems: "center",
  width: 24,
  height: 24,
  borderRadius: 999,
  background: "rgba(212,175,55,.14)",
  color: "#F6D35D",
  fontSize: 9,
  fontWeight: 900,
};

const exitDocumentQueueFields = {
  display: "grid",
  gridTemplateColumns: "minmax(160px,1.3fr) minmax(145px,1fr) minmax(160px,1fr)",
  gap: 8,
  alignItems: "center",
};

const compactInput = {
  width: "100%",
  minHeight: 34,
  boxSizing: "border-box",
  border: "1px solid rgba(212,175,55,.18)",
  borderRadius: 7,
  outline: "none",
  background: "#061A11",
  color: "#F5F7F6",
  padding: "6px 8px",
  fontSize: 10,
};

const selectedExitDocument = {
  display: "flex",
  justifyContent: "space-between",
  gap: 10,
  flexWrap: "wrap",
  marginTop: 10,
  padding: "9px 10px",
  border: "1px solid rgba(46,233,139,.24)",
  borderRadius: 9,
  background: "rgba(46,233,139,.06)",
  color: "#DCECE3",
  fontSize: 10,
};

const exitDocumentActions = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 10,
  flexWrap: "wrap",
  marginTop: 12,
};

const exitDocumentList = {
  display: "grid",
  gap: 7,
  marginTop: 12,
};

const exitDocumentRow = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 12,
  padding: "9px 10px",
  border: "1px solid rgba(255,255,255,.07)",
  borderRadius: 9,
  background: "rgba(255,255,255,.025)",
};

const exitAccountMeta = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit,minmax(185px,1fr))",
  gap: 10,
  padding: 14,
  marginBottom: 16,
  border: "1px solid rgba(212,175,55,.20)",
  borderRadius: 13,
  background: "rgba(255,255,255,.025)",
};

const metaLabel = {
  display: "block",
  marginBottom: 4,
  color: "#8EA89A",
  fontSize: 9,
  fontWeight: 900,
  letterSpacing: ".05em",
  textTransform: "uppercase",
};

const accountColumns = {
  display: "grid",
  gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)",
  gap: 14,
  alignItems: "start",
};

const settlementHeaderActions = {
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: 8,
  flexWrap: "wrap",
};

const settlementCreditCard = {
  border: "1px solid rgba(46,233,139,.28)",
  borderRadius: 14,
  overflow: "hidden",
  background: "rgba(5,48,30,.62)",
};

const settlementDebitCard = {
  border: "1px solid rgba(212,175,55,.32)",
  borderRadius: 14,
  overflow: "hidden",
  background: "rgba(38,31,8,.30)",
};

const settlementAccountHeader = {
  display: "flex",
  justifyContent: "space-between",
  gap: 10,
  padding: "11px 13px",
  background: "rgba(0,0,0,.20)",
  color: "#F7FAF8",
  fontSize: 10,
  fontWeight: 900,
  letterSpacing: ".06em",
};

const settlementLine = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 12,
  padding: "11px 13px",
  borderBottom: "1px solid rgba(255,255,255,.055)",
};

const settlementInputLine = {
  ...settlementLine,
  alignItems: "flex-end",
};

const settlementLineLabel = {
  display: "block",
  color: "#F1F8F4",
  fontSize: 11,
};

const settlementLineSource = {
  display: "block",
  marginTop: 3,
  color: "#8EA89A",
  fontSize: 8.5,
};

const settlementLineAmount = {
  color: "#F6D35D",
  fontSize: 12,
  whiteSpace: "nowrap",
};

const settlementInputValue = {
  display: "grid",
  justifyItems: "end",
  gap: 5,
};

const settlementMiniInput = {
  width: 120,
  padding: "7px 8px",
  borderRadius: 8,
  border: "1px solid rgba(212,175,55,.30)",
  background: "#061F15",
  color: "#F7FAF8",
  outline: "none",
  textAlign: "right",
};

const exitWorkspaceTabs = {
  display: "flex",
  gap: 8,
  flexWrap: "wrap",
  marginBottom: 16,
  padding: 7,
  border: "1px solid rgba(212,175,55,.20)",
  borderRadius: 12,
  background: "rgba(5,40,26,.58)",
};

const exitWorkspaceTab = {
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  padding: "9px 13px",
  borderRadius: 9,
  border: "1px solid rgba(212,175,55,.18)",
  background: "rgba(255,255,255,.025)",
  color: "#A9BDB2",
  fontWeight: 800,
  cursor: "pointer",
};

const exitWorkspaceTabActive = {
  ...exitWorkspaceTab,
  borderColor: "#D4AF37",
  background: "linear-gradient(145deg,rgba(8,122,67,.30),rgba(4,48,29,.82))",
  color: "#F6D35D",
};

const tabCountBadge = {
  display: "inline-grid",
  placeItems: "center",
  minWidth: 22,
  height: 22,
  padding: "0 6px",
  borderRadius: 999,
  background: "rgba(212,175,55,.14)",
  color: "#F6D35D",
  fontSize: 10,
  fontWeight: 900,
};

const hero = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: 18,
  padding: "24px 26px",
  marginBottom: 20,
  border: "1px solid rgba(212,175,55,.46)",
  borderRadius: 20,
  background:
    "radial-gradient(circle at 88% 10%,rgba(212,175,55,.12),transparent 28%),radial-gradient(circle at 8% 0%,rgba(46,233,139,.11),transparent 30%),linear-gradient(145deg,#063722,#02170f)",
  boxShadow: "0 20px 50px rgba(0,0,0,.28)",
};

const eyebrow = {
  color: "var(--chris-gold)",
  fontSize: 10,
  fontWeight: 900,
  letterSpacing: ".13em",
  marginBottom: 6,
};

const pageTitle = {
  margin: 0,
  color: "#F7FAF8",
  fontSize: 31,
  fontWeight: 900,
};

const subtitleStyle = {
  margin: "8px 0 0",
  color: "#C7D3CC",
  fontSize: 14,
  lineHeight: 1.6,
};

const twoColumn = {
  display: "grid",
  gridTemplateColumns: "minmax(260px,.72fr) minmax(0,1.6fr)",
  gap: 18,
};

const panel = {
  padding: 20,
  border: "var(--chris-ui-panel-border, 1px solid rgba(212,175,55,.30))",
  borderRadius: "var(--chris-ui-panel-radius, 18px)",
  background: "var(--chris-ui-panel-background, linear-gradient(145deg,rgba(4,36,23,.94),rgba(2,19,13,.96)))",
  boxShadow: "var(--chris-ui-panel-shadow, 0 18px 42px rgba(0,0,0,.22))",
};

const employeeCard = {
  ...panel,
  alignSelf: "start",
  background: "linear-gradient(160deg,rgba(6,55,34,.98),rgba(2,23,15,.98))",
};

const employeeNameStyle = { margin: "10px 0 0", color: "#F7FAF8", fontSize: 22, fontWeight: 900 };
const employeeNumberStyle = { marginTop: 4, color: "#AFC0B7", fontSize: 12, fontWeight: 700 };
const divider = { height: 1, margin: "18px 0", background: "rgba(212,175,55,.18)" };
const infoRow = { display: "flex", justifyContent: "space-between", gap: 12, padding: "9px 0", borderBottom: "1px solid rgba(255,255,255,.035)" };
const infoValue = { color: "#F4F7F5", fontSize: 12, textAlign: "right" };
const sectionTitle = { margin: 0, color: "#F7FAF8", fontSize: 20, fontWeight: 900 };
const sectionHeader = { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, marginBottom: 16 };
const countBadge = { padding: "7px 10px", border: "1px solid rgba(212,175,55,.25)", borderRadius: 999, color: "#C7D3CC", fontSize: 11, fontWeight: 800 };
const formGrid = { display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 14, marginTop: 18 };
const full = { gridColumn: "1 / -1" };
const field = { display: "grid", gap: 7 };
const fieldLabel = { color: "#B8C7BF", fontSize: 11, fontWeight: 850 };
const input = { width: "100%", minHeight: 43, boxSizing: "border-box", border: "1px solid rgba(212,175,55,.20)", borderRadius: 9, outline: "none", background: "#061A11", color: "#F5F7F6", padding: "0 12px", fontSize: 13 };
const textarea = { ...input, minHeight: 92, padding: 12, resize: "vertical", lineHeight: 1.5 };
const footer = { gridColumn: "1 / -1", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 15, marginTop: 16 };
const muted = { color: "#8FA298", fontSize: 11, lineHeight: 1.55 };
const primaryButton = { minHeight: 42, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "0 16px", border: "1px solid var(--chris-gold)", borderRadius: 9, background: "linear-gradient(135deg,#D4AF37,#C59A22)", color: "#08140E", fontSize: 12, fontWeight: 900, cursor: "pointer" };
const secondaryButton = { minHeight: 42, display: "inline-flex", alignItems: "center", gap: 8, padding: "0 15px", border: "1px solid rgba(212,175,55,.65)", borderRadius: 10, background: "rgba(212,175,55,.06)", color: "var(--chris-gold)", fontWeight: 850, cursor: "pointer" };
const feedbackStyle = { marginBottom: 16, padding: "12px 15px", border: "1px solid rgba(212,175,55,.35)", borderRadius: 10, background: "rgba(212,175,55,.07)", color: "#F5F7F6", fontSize: 13, fontWeight: 700 };
const warning = { padding: 16, border: "1px solid rgba(212,175,55,.30)", borderRadius: 12, background: "rgba(212,175,55,.07)", color: "#EDE5C8", fontSize: 13 };
const processMeta = { display: "flex", flexWrap: "wrap", gap: 14, margin: "16px 0", color: "#B8C7BF", fontSize: 12 };
const clearanceGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 10 };
const clearanceItem = { display: "flex", alignItems: "center", gap: 9, padding: 12, border: "1px solid rgba(212,175,55,.18)", borderRadius: 10, background: "rgba(255,255,255,.015)", color: "#E7EEEA", fontSize: 12, fontWeight: 700 };
const tableWrap = { overflowX: "auto", border: "1px solid rgba(255,255,255,.055)", borderRadius: 13 };
const table = { width: "100%", borderCollapse: "collapse", minWidth: 900 };
const th = { padding: "12px 14px", textAlign: "left", borderBottom: "1px solid rgba(212,175,55,.20)", background: "rgba(255,255,255,.025)", color: "#AFC0B7", fontSize: 10, fontWeight: 900, textTransform: "uppercase" };
const td = { padding: "13px 14px", borderBottom: "1px solid rgba(255,255,255,.045)", color: "#E5ECE8", fontSize: 12 };
const rehireButton = { minHeight: 34, display: "inline-flex", alignItems: "center", gap: 6, padding: "0 11px", border: "1px solid rgba(212,175,55,.45)", borderRadius: 8, background: "rgba(212,175,55,.07)", color: "var(--chris-gold)", fontWeight: 850, cursor: "pointer" };
const exitRegisterSearchRow = { display: "flex", alignItems: "flex-end", flexWrap: "wrap", gap: 9, marginBottom: 14 };
const exitRegisterSearchIcon = { position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "#AFC0B7", pointerEvents: "none", fontSize: 13 };
const exitActionIcon = { ...rehireButton, minHeight: 36, width: 36, padding: 0, justifyContent: "center", fontSize: 14 };
const exitExpandedActionCell = { ...td, padding: "9px 14px", background: "rgba(212,175,55,.045)" };
const exitExpandedActionRow = { display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, flexWrap: "wrap" };
const empty = { minHeight: 150, display: "grid", placeItems: "center", color: "#9FB0A7", fontSize: 13 };
const settlementSummary = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12, padding: 15, border: "1px solid rgba(212,175,55,.18)", borderRadius: 12, background: "rgba(255,255,255,.015)" };
const settlementAction = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", alignItems: "end", gap: 10, marginTop: 16 };
const dangerButton = { ...primaryButton, borderColor: "rgba(239,68,68,.7)", background: "rgba(127,29,29,.24)", color: "#FCA5A5" };
const closureNotice = { marginTop: 16, padding: 13, border: "1px solid rgba(46,233,139,.35)", borderRadius: 10, background: "rgba(46,233,139,.08)", color: "#BAF7D7", fontSize: 12, fontWeight: 800 };
