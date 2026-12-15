import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FaBalanceScale,
  FaChartLine,
  FaDownload,
  FaFileInvoiceDollar,
  FaHandHoldingUsd,
  FaHistory,
  FaMoneyCheckAlt,
  FaPlusCircle,
  FaUsers,
} from "react-icons/fa";

import {
  AnalyticsPanel,
  DashboardCard,
  ModuleDashboardShell,
  QuickActionCard,
  RecentActivityList,
} from "../components/dashboard";
import EmployeeSearchSelect from "../components/EmployeeSearchSelect";
import LoanProfile from "./LoanProfile";
import LoanBulkUpload from "./LoanBulkUpload";
import { apiDownload, apiRequest, saveDownloadedBlob } from "../services/api";
import { deriveLoanRepaymentTerms } from "../utils/loanRepaymentTerm";

const MAX_REPAYMENT_MONTHS = 600;
const today = () => new Date().toISOString().slice(0, 10);
const currentMonth = () => new Date().toISOString().slice(0, 7);
const money = (value) => new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  maximumFractionDigits: 2,
}).format(Number(value || 0));

const inputStyle = {
  width: "100%",
  boxSizing: "border-box",
  padding: "10px 12px",
  borderRadius: 9,
  border: "1px solid var(--chris-dashboard-border)",
  background: "var(--chris-dashboard-surface)",
  color: "var(--chris-dashboard-text)",
};
const buttonStyle = { border: 0, borderRadius: 9, padding: "9px 13px", fontWeight: 800, cursor: "pointer" };
const primaryButton = { ...buttonStyle, background: "var(--chris-dashboard-gold)", color: "#111" };
const secondaryButton = { ...buttonStyle, background: "var(--chris-dashboard-surface)", color: "var(--chris-dashboard-text)", border: "1px solid var(--chris-dashboard-border)" };
const dangerButton = { ...secondaryButton, color: "#ef4444", border: "1px solid rgba(239,68,68,.55)" };

const emptyForm = () => ({
  employeeNumber: "",
  approvedAmount: "",
  installmentAmount: "",
  repaymentMode: "AMOUNT",
  repaymentMonths: "",
  correctionReason: "",
  gmApprovalDate: today(),
  disbursedDate: today(),
  recoveryStartMonth: currentMonth(),
  purpose: "",
  notes: "",
  suretyEmployeeNumber: "",
});

function addMonths(month, offset) {
  if (!/^\d{4}-\d{2}$/.test(month || "")) return "";
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= MAX_REPAYMENT_MONTHS) return "";
  const [year, monthNumber] = month.split("-").map(Number);
  const timestamp = Date.UTC(year, monthNumber - 1 + offset, 1);
  if (!Number.isFinite(timestamp)) return "";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toISOString().slice(0, 7);
  } catch {
    return "";
  }
}

function repaymentPlan(balanceValue, installmentValue, startMonth) {
  const balance = Number(balanceValue);
  const installment = Number(installmentValue);
  if (!Number.isFinite(balance) || balance <= 0 || !Number.isFinite(installment) || installment <= 0 || !/^\d{4}-\d{2}$/.test(startMonth || "")) {
    return null;
  }
  const installmentCount = Math.ceil(balance / installment);
  if (!Number.isSafeInteger(installmentCount) || installmentCount < 1 || installmentCount > MAX_REPAYMENT_MONTHS) {
    return {
      invalidReason: `The installment is too small for this balance. Increase it so recovery completes within ${MAX_REPAYMENT_MONTHS} months.`,
      installmentCount,
    };
  }
  const endMonth = addMonths(startMonth, installmentCount - 1);
  if (!endMonth) {
    return { invalidReason: "CHRiS could not calculate a safe repayment end month. Review the installment and recovery start month." };
  }
  const finalInstallment = Math.round((balance - installment * Math.max(0, installmentCount - 1)) * 100) / 100;
  return {
    installmentCount,
    startMonth,
    endMonth,
    finalInstallment: finalInstallment || installment,
  };
}

function Loans({ completedOnly = false }) {
  const navigate = useNavigate();
  const formRef = useRef(null);
  const [summary, setSummary] = useState({});
  const [loans, setLoans] = useState([]);
  const [recoveries, setRecoveries] = useState([]);
  const [loanPolicies, setLoanPolicies] = useState([]);
  const [capabilities, setCapabilities] = useState({
    canManageLoans: false,
    canDeleteEmployeeFinancialInputs: false,
    canBulkPayrollInputs: false,
    isBranchHr: false,
    isHeadHr: false,
  });
  const [selectedLoanProfile, setSelectedLoanProfile] = useState(null);
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loanSearch, setLoanSearch] = useState("");
  const [topUpParent, setTopUpParent] = useState(null);
  const [editingLoan, setEditingLoan] = useState(null);
  const [form, setForm] = useState(emptyForm());
  const [collateral, setCollateral] = useState(null);
  const [collateralLoading, setCollateralLoading] = useState(false);
  const [suretyCheck, setSuretyCheck] = useState(null);

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const [summaryResult, loansResult, recoveryResult, policyResult, capabilityResult] = await Promise.all([
        apiRequest("/api/loans/summary"),
        apiRequest("/api/loans"),
        apiRequest("/api/loans/recoveries"),
        apiRequest("/api/loans/policies"),
        apiRequest("/api/payroll/hr-input-capabilities").catch(() => ({ data: {} })),
      ]);
      setSummary(summaryResult?.data || {});
      setLoans(loansResult?.data || []);
      setRecoveries(recoveryResult?.data || []);
      setLoanPolicies(policyResult?.data?.policies || []);
      setCapabilities((current) => ({ ...current, ...(capabilityResult?.data || {}) }));
    } catch (requestError) {
      setError(requestError?.message || "Unable to load Loans.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const refresh = () => load();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  const registerLoans = useMemo(() => loans.filter((loan) => completedOnly ? loan.status === "COMPLETED" : ["ACTIVE", "PAUSED"].includes(loan.status)), [loans, completedOnly]);
  const visibleRecoveries = useMemo(() => {
    const ids = new Set(registerLoans.map((loan) => loan.id));
    return recoveries.filter((row) => ids.has(row.loanId));
  }, [registerLoans, recoveries]);

  useEffect(() => {
    if (!message) return undefined;
    const timer = window.setTimeout(() => setMessage(""), 5000);
    return () => window.clearTimeout(timer);
  }, [message]);

  useEffect(() => {
    if (editingLoan) {
      setCollateral(null);
      setCollateralLoading(false);
      return undefined;
    }
    const employeeNumber = topUpParent?.employeeNumber || form.employeeNumber;
    if (!employeeNumber) {
      setCollateral(null);
      return undefined;
    }
    let active = true;
    (async () => {
      try {
        setCollateralLoading(true);
        const result = await apiRequest(`/api/eosb/collateral/${encodeURIComponent(employeeNumber)}`);
        if (active) setCollateral(result?.data?.statement || null);
      } catch {
        if (active) setCollateral(null);
      } finally {
        if (active) setCollateralLoading(false);
      }
    })();
    return () => { active = false; };
  }, [form.employeeNumber, topUpParent, editingLoan]);

  useEffect(() => {
    setSuretyCheck(null);
    if (editingLoan || topUpParent || !form.employeeNumber || !form.suretyEmployeeNumber || !(Number(form.approvedAmount) > 0)) return undefined;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ validate: "true", requestedAmount: form.approvedAmount, suretyEmployeeNumber: form.suretyEmployeeNumber });
        const result = await apiRequest(`/api/eosb/collateral/${encodeURIComponent(form.employeeNumber)}?${params}`);
        if (active) setSuretyCheck({ assessment: result?.data?.assessment });
      } catch (error) {
        if (active) setSuretyCheck({ error: error?.message || "Surety validation failed." });
      }
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [form.employeeNumber, form.suretyEmployeeNumber, form.approvedAmount, editingLoan, topUpParent]);

  const setField = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setError("");
    setMessage("");
  };

  const setEmployee = (employeeNumber) => {
    setForm((current) => ({ ...current, employeeNumber, suretyEmployeeNumber: "" }));
    setError("");
    setMessage("");
  };

  const resetForm = () => {
    setTopUpParent(null);
    setEditingLoan(null);
    setCollateral(null);
    setForm(emptyForm());
  };

  const startTopUp = (loan) => {
    setEditingLoan(null);
    setTopUpParent(loan);
    setForm({
      employeeNumber: loan.employeeNumber,
      approvedAmount: "",
      installmentAmount: String(loan.installmentAmount || ""),
      repaymentMode: "AMOUNT",
      repaymentMonths: "",
      correctionReason: "",
      gmApprovalDate: today(),
      disbursedDate: today(),
      recoveryStartMonth: currentMonth(),
      purpose: loan.purpose || "",
      notes: "",
      suretyEmployeeNumber: "",
    });
    setError("");
    setMessage("");
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const startEdit = (loan) => {
    setTopUpParent(null);
    setEditingLoan(loan);
    setCollateral(null);
    setForm({
      employeeNumber: loan.employeeNumber,
      approvedAmount: String(loan.principalAmount ?? ""),
      installmentAmount: String(loan.installmentAmount ?? ""),
      repaymentMode: "AMOUNT",
      repaymentMonths: "",
      correctionReason: "",
      gmApprovalDate: String(loan.approvedDate || loan.applicationDate || today()).slice(0, 10),
      disbursedDate: String(loan.disbursedDate || today()).slice(0, 10),
      recoveryStartMonth: String(loan.recoveryStartDate || today()).slice(0, 7),
      purpose: loan.purpose || "",
      notes: loan.notes || "",
      suretyEmployeeNumber: "",
    });
    setError("");
    setMessage("");
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const editingRecovered = editingLoan
    ? Math.max(0, Number(editingLoan.principalAmount || 0) - Number(editingLoan.outstandingAmount || 0))
    : 0;
  const editingHistoryLocked = Boolean(editingLoan && editingRecovered > 0);
  const proposedBalance = editingLoan
    ? editingHistoryLocked
      ? Math.max(0, Number(editingLoan.outstandingAmount || 0))
      : Math.max(0, Number(form.approvedAmount || 0))
    : topUpParent
      ? Math.max(0, Number(topUpParent.outstandingAmount || 0)) + Math.max(0, Number(form.approvedAmount || 0))
      : Math.max(0, Number(form.approvedAmount || 0));
  const proposedPrincipal = topUpParent
    ? Math.max(0, Number(topUpParent.principalAmount || 0)) + Math.max(0, Number(form.approvedAmount || 0))
    : Math.max(0, Number(form.approvedAmount || 0));
  const repaymentTerms = deriveLoanRepaymentTerms(
    proposedBalance,
    form.repaymentMode,
    form.installmentAmount,
    form.repaymentMonths,
  );
  const effectiveInstallment = repaymentTerms?.installmentAmount || "";
  const plan = repaymentTerms?.invalidReason
    ? { invalidReason: repaymentTerms.invalidReason }
    : repaymentTerms
      ? repaymentPlan(proposedBalance, effectiveInstallment, form.recoveryStartMonth)
      : null;
  const validPlan = Boolean(plan && !plan.invalidReason
    && plan.installmentCount === repaymentTerms?.installmentCount);
  const loanDatesChanged = Boolean(editingLoan && (
    form.gmApprovalDate !== String(editingLoan.approvedDate || editingLoan.applicationDate || "").slice(0, 10)
    || form.disbursedDate !== String(editingLoan.disbursedDate || "").slice(0, 10)
  ));
  const datesInOrder = !form.gmApprovalDate || !form.disbursedDate || (
    form.disbursedDate >= form.gmApprovalDate
    && (!form.recoveryStartMonth || form.recoveryStartMonth >= form.disbursedDate.slice(0, 7))
  );
  const validDateCorrection = !editingLoan || !loanDatesChanged || form.correctionReason.trim().length >= 10;

  const submit = async (event) => {
    event.preventDefault();
    if (!editingLoan && !topUpParent && (collateral?.loanCollateral?.mode === "SURETY_REQUIRED" || Number(form.approvedAmount) > Number(collateral?.loanCollateral?.availableCollateral || 0)) && !form.suretyEmployeeNumber) {
      setError("This employee requires an internal employee surety. Select the surety before recording the approved amount.");
      return;
    }
    if (!validPlan) {
      setError(plan?.invalidReason || "Enter the loan balance, a valid repayment term and recovery start month.");
      return;
    }
    if (!datesInOrder) {
      setError("Accounts payment must follow GM approval, and payroll recovery cannot start before the payment month.");
      return;
    }
    if (!validDateCorrection) {
      setError("Correcting a loan date requires an audit explanation of at least 10 characters.");
      return;
    }
    try {
      setBusy(editingLoan ? `edit-${editingLoan.id}` : topUpParent ? `topup-${topUpParent.id}` : "record");
      setError("");
      setMessage("");

      if (editingLoan) {
        await apiRequest(`/api/loans/${editingLoan.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            employeeNumber: editingLoan.employeeNumber,
            principalAmount: form.approvedAmount,
            installmentAmount: effectiveInstallment,
            gmApprovalDate: form.gmApprovalDate,
            disbursedDate: form.disbursedDate,
            correctionReason: form.correctionReason.trim() || undefined,
            recoveryStartDate: `${form.recoveryStartMonth}-01`,
            purpose: form.purpose,
            notes: form.notes,
          }),
        });
        setMessage(`Loan ${editingLoan.loanNumber} updated and audited. Posted payroll recovery history remains protected.`);
        resetForm();
        await load();
        return;
      }

      const body = {
        employeeNumber: topUpParent?.employeeNumber || form.employeeNumber,
        approvedAmount: form.approvedAmount,
        topUpAmount: form.approvedAmount,
        installmentAmount: effectiveInstallment,
        gmApprovalDate: form.gmApprovalDate,
        disbursedDate: form.disbursedDate,
        recoveryStartDate: `${form.recoveryStartMonth}-01`,
        purpose: form.purpose,
        notes: form.notes,
        suretyEmployeeNumber: form.suretyEmployeeNumber || undefined,
      };
      const endpoint = topUpParent
        ? `/api/loans/${topUpParent.id}/top-up`
        : "/api/loans/approved-disbursed";
      const result = await apiRequest(endpoint, { method: "POST", body: JSON.stringify(body) });
      const returnedPlan = result?.data?.repaymentPlan;
      if (topUpParent) {
        setMessage(`Top-up merged into ${topUpParent.loanNumber}. Revised balance ${money(result?.data?.outstandingAmount || proposedBalance)} over ${returnedPlan?.installmentCount || plan?.installmentCount || 0} installment(s). No second loan account was created.`);
      } else {
        setMessage(`Loan recorded and activated for payroll recovery. GM Approval Ref: ${result?.data?.gmApprovalReference || "—"} · Accounts Payment Ref: ${result?.data?.accountsPaymentReference || "—"}.`);
      }
      resetForm();
      await load();
    } catch (requestError) {
      setError(requestError?.message || "Unable to save the loan record.");
    } finally {
      setBusy("");
    }
  };

  const statusAction = async (loan, action) => {
    try {
      setBusy(`${action}-${loan.id}`);
      setError("");
      await apiRequest(`/api/loans/${loan.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ action, reason: `${action} through Loans workspace` }),
      });
      await load();
    } catch (requestError) {
      setError(requestError?.message || "Unable to update loan status.");
    } finally {
      setBusy("");
    }
  };

  const completeExternally = async (loan) => {
    const outstanding = Math.max(0, Number(loan.outstandingAmount || 0));
    if (outstanding <= 0) {
      setError("This loan has no outstanding balance to clear.");
      return;
    }
    const reason = window.prompt(
      `Record how ${loan.employeeNumber} — ${loan.employeeName} cleared the remaining ${money(outstanding)} outside salary deduction. Include the payment source/reference and supporting note:`
    );
    if (!reason?.trim()) return;
    if (!window.confirm(
      `Mark loan ${loan.loanNumber} COMPLETED and set its outstanding balance to ₦0.00? No payroll recovery will be fabricated. This action and the previous balance remain traceable in the organization audit trail.`
    )) return;

    try {
      setBusy(`COMPLETE_EXTERNAL-${loan.id}`);
      setError("");
      setMessage("");
      await apiRequest(`/api/loans/${loan.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "COMPLETE_EXTERNAL",
          reason: reason.trim(),
        }),
      });
      setMessage(`Loan ${loan.loanNumber} marked COMPLETED after external settlement of ${money(outstanding)}. Payroll recovery has stopped and the action is preserved in the audit trail.`);
      await load();
    } catch (requestError) {
      setError(requestError?.message || "Unable to complete the loan from the external settlement.");
    } finally {
      setBusy("");
    }
  };

  const deleteLoan = async (loan) => {
    const reason = window.prompt(`Reason for deleting unused loan ${loan.loanNumber} for ${loan.employeeNumber} — ${loan.employeeName}:`);
    if (!reason) return;
    if (!window.confirm("Delete this unused loan record? CHRiS will block deletion if payroll recovery/financial history already exists, and the deletion remains in the audit trail.")) return;
    try {
      setBusy(`delete-${loan.id}`);
      setError("");
      await apiRequest(`/api/loans/${loan.id}`, {
        method: "DELETE",
        body: JSON.stringify({ reason }),
      });
      if (editingLoan?.id === loan.id) resetForm();
      setMessage("Unused loan record deleted. The action remains recorded in the organization audit trail.");
      await load();
    } catch (requestError) {
      setError(requestError?.message || "Unable to delete the loan record.");
    } finally {
      setBusy("");
    }
  };

  const exportBulk = async (format) => {
    try {
      setBusy(`export-${format}`);
      saveDownloadedBlob(await apiDownload(`/api/loans/reports/export?format=${format}&view=${completedOnly ? "completed" : "active"}`));
    } catch (requestError) {
      setError(requestError?.message || "Unable to export loan report.");
    } finally {
      setBusy("");
    }
  };

  const dashboardMetrics = useMemo(() => {
    const financialLoans = registerLoans.filter((loan) => ["ACTIVE", "PAUSED", "COMPLETED"].includes(loan.status));
    const active = registerLoans.filter((loan) => loan.status === "ACTIVE");
    const totalLoanAmount = financialLoans.reduce((sum, loan) => sum + Math.max(0, Number(loan.principalAmount || 0)), 0);
    const outstanding = registerLoans.filter((loan) => ["ACTIVE", "PAUSED"].includes(loan.status))
      .reduce((sum, loan) => sum + Math.max(0, Number(loan.outstandingAmount || 0)), 0);
    const recovered = financialLoans.reduce((sum, loan) => {
      const principal = Number(loan.principalAmount || 0);
      const balance = Math.max(0, Number(loan.outstandingAmount || 0));
      return sum + Math.max(0, principal - balance);
    }, 0);
    return { active: active.length, totalLoanAmount, outstanding, recovered, borrowers: new Set(financialLoans.map((loan) => loan.employeeId || loan.employeeNumber)).size };
  }, [registerLoans]);

  const filteredLoans = useMemo(() => {
    const term = loanSearch.trim().toLowerCase();
    if (!term) return registerLoans;
    return registerLoans.filter((loan) => [loan.employeeNumber, loan.employeeName, loan.loanNumber, loan.purpose, loan.status]
      .filter(Boolean).join(" ").toLowerCase().includes(term));
  }, [registerLoans, loanSearch]);

  const activity = [
    {
      id: "policy",
      icon: <FaHandHoldingUsd />,
      title: "Manual GM Approval",
      description: "GM approval takes place outside CHRiS before authorized HR records the amount.",
      time: "Zermatt policy",
      tone: "success",
    },
    {
      id: "payment",
      icon: <FaFileInvoiceDollar />,
      title: "External Accounts Payment",
      description: "Accounts processes payment outside CHRiS. Recording here does not issue a payment instruction.",
      time: "External process",
      tone: "success",
    },
    {
      id: "recovery",
      icon: <FaBalanceScale />,
      title: "Payroll Recovery",
      description: `${visibleRecoveries.filter((row) => row.status === "POSTED").length} posted loan recovery transaction(s).`,
      time: loading ? "Checking" : "Live",
      tone: "success",
    },
  ];

  if (selectedLoanProfile) return <LoanProfile loanId={selectedLoanProfile} onBack={() => setSelectedLoanProfile(null)} />;
  if (showBulkUpload) return <LoanBulkUpload onBack={() => setShowBulkUpload(false)} onImported={async () => { await load(); setShowBulkUpload(false); }} />;

  const scopeText = capabilities.isBranchHr
    ? "You can record and edit approved loans for employees in your assigned branch. The same authoritative records are visible to Head Office."
    : "Head HR can record and maintain approved loans organization-wide. Deletion is limited to unused records so payroll history remains immutable.";

  return (
    <>
      <ModuleDashboardShell
        eyebrow="EMPLOYEE FINANCIAL SUPPORT"
        title={completedOnly ? "Completed Loans" : "Active Loans"}
        description="ZERMATT loans are approved manually by the GM and paid outside CHRiS by Accounts. Authorized Branch HR records assigned-branch employees; Head HR manages the organization-wide register for payroll recovery and audit."
        metricsColumns={5}
        metrics={[
          <DashboardCard compact key="active" title={completedOnly ? "Completed Loan Accounts" : "Active Loan Accounts"} value={loading ? "—" : completedOnly ? registerLoans.length : dashboardMetrics.active} subtitle={completedOnly ? "Fully repaid accounts retained for audit" : "Running payroll recovery accounts"} icon={<FaHandHoldingUsd />} tone="green" />,
          <DashboardCard compact key="borrowers" title="Borrowers" value={loading ? "—" : dashboardMetrics.borrowers} subtitle="Employees in this loan register" icon={<FaUsers />} tone="gold" />,
          <DashboardCard compact key="total-loan-amount" title="Total Loan Amount" value={loading ? "—" : money(dashboardMetrics.totalLoanAmount)} subtitle="Cumulative principal amount in this loan register" icon={<FaFileInvoiceDollar />} tone="gold" />,
          <DashboardCard compact key="total-loan-balance" title="Total Loan Balance" value={loading ? "—" : money(dashboardMetrics.outstanding)} subtitle="Total outstanding balance across active and paused loans" icon={<FaBalanceScale />} tone="gold" />,
          <DashboardCard compact key="recovered" title="Principal Cleared" value={loading ? "—" : money(dashboardMetrics.recovered)} subtitle="Payroll/opening recoveries plus recorded external settlements" icon={<FaMoneyCheckAlt />} tone="green" />,
        ]}
        analytics={<AnalyticsPanel title="Zermatt Loan Control" subtitle="Manual approval outside CHRiS; payroll recovery inside CHRiS." icon={<FaChartLine />}><RecentActivityList items={activity} /></AnalyticsPanel>}
        recentActivity={<AnalyticsPanel title="Recording Rule" subtitle="CHRiS is not a loan-payment engine." icon={<FaFileInvoiceDollar />}><div style={{ display: "grid", gap: 8, lineHeight: 1.6 }}><strong>1. GM approves manually.</strong><span>2. Accounts processes payment outside CHRiS.</span><span>3. Authorized HR records the approved/disbursed amount.</span><span>4. CHRiS recovers the configured installment through payroll.</span><span>5. If an employee clears the balance outside payroll, HR records External Settlement; CHRiS does not fabricate a salary deduction.</span><span style={{ marginTop: 5 }}>{scopeText}</span></div></AnalyticsPanel>}
        quickActions={[
          <QuickActionCard key="register-view" title={completedOnly ? "Active Loans" : "Completed Loans"} subtitle={completedOnly ? "Return to running loan accounts" : "View fully repaid loan accounts and history"} icon={<FaHistory />} onClick={() => navigate(completedOnly ? "/loans" : "/loans/completed")} />,
          ...(!completedOnly ? [
          <QuickActionCard key="record" title="Record Approved Loan" subtitle="Record an already approved/disbursed employee loan" icon={<FaPlusCircle />} onClick={() => formRef.current?.scrollIntoView({ behavior: "smooth" })} />,
          <QuickActionCard key="advances" title="Salary Advances" subtitle="Same manual GM approval / external payment policy" icon={<FaMoneyCheckAlt />} onClick={() => navigate("/payroll?workspace=salary-advances")} />,
          ...(capabilities.canBulkPayrollInputs ? [<QuickActionCard key="bulk" title="Opening Loan Upload" subtitle="Maintain legacy/opening payroll balances" icon={<FaDownload />} onClick={() => setShowBulkUpload(true)} />] : []),
          <QuickActionCard key="unpause" title="Unpause Loan" subtitle="Show paused loan accounts and restore payroll recovery" icon={<FaHandHoldingUsd />} onClick={() => { setLoanSearch("PAUSED"); window.requestAnimationFrame(() => document.getElementById("loan-register")?.scrollIntoView({ behavior: "smooth", block: "start" })); }} />,
          ] : []),
          <QuickActionCard key="history" title="Recovery History" subtitle="Review posted payroll loan deductions" icon={<FaHistory />} onClick={() => document.getElementById("loan-recovery-history")?.scrollIntoView({ behavior: "smooth" })} />,
        ]}
      />

      {!completedOnly && <section ref={formRef} style={{ maxWidth: 1240, margin: "0 auto 24px", padding: "0 20px" }}>
        {error && <div role="alert" style={{ padding: 12, marginBottom: 12, borderRadius: 10, border: "1px solid #b91c1c", color: "#b91c1c" }}>{error}</div>}
        {message && <div style={{ padding: 12, marginBottom: 12, borderRadius: 10, border: "1px solid var(--chris-dashboard-border)", color: "var(--chris-dashboard-text)" }}>{message}</div>}

        <AnalyticsPanel
          title={editingLoan ? `Edit Loan · ${editingLoan.loanNumber}` : topUpParent ? `Record Approved Top-Up · ${topUpParent.loanNumber}` : "Record Approved & Disbursed Loan"}
          subtitle={editingLoan
            ? "Review the complete loan record and correct permitted details, including GM approval and Accounts payment dates. Changes are audited; principal increases require Top-Up, and posted payroll history remains immutable."
            : topUpParent
              ? "The approved top-up is merged into this same loan account. Existing recoveries remain unchanged, and the revised outstanding balance is redistributed using the selected repayment term below."
              : "Use only after the GM has manually approved the loan and Accounts has completed payment outside CHRiS. Authorized HR records the financial liability for payroll recovery."}
          icon={<FaPlusCircle />}
        >
          <form onSubmit={submit} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(205px,1fr))", gap: 12 }}>
            <EmployeeSearchSelect label="Employee" value={topUpParent?.employeeNumber || editingLoan?.employeeNumber || form.employeeNumber} onChange={setEmployee} disabled={Boolean(topUpParent || editingLoan)} required placeholder="Search employee number or name" />
            <label><small>{editingLoan ? "Cumulative Principal" : topUpParent ? "Top-Up Amount Approved by GM" : "Loan Amount Approved by GM"}</small><input style={inputStyle} type="number" min="0.01" step="0.01" value={form.approvedAmount} onChange={setField("approvedAmount")} disabled={editingHistoryLocked} required /></label>
            <label>
              <small>Repayment Term — Enter Either</small>
              <select
                style={inputStyle}
                value={form.repaymentMode}
                onChange={(event) => {
                  const repaymentMode = event.target.value;
                  setForm((current) => ({
                    ...current,
                    repaymentMode,
                    repaymentMonths: repaymentMode === "MONTHS" ? "" : current.repaymentMonths,
                    installmentAmount: repaymentMode === "AMOUNT" ? "" : current.installmentAmount,
                  }));
                  setError("");
                  setMessage("");
                }}
              >
                <option value="AMOUNT">Monthly Instalment Amount</option>
                <option value="MONTHS">Number of Repayment Months</option>
              </select>
            </label>
            {form.repaymentMode === "MONTHS"
              ? <label><small>Number of Months</small><input style={inputStyle} type="number" min="1" max={MAX_REPAYMENT_MONTHS} step="1" value={form.repaymentMonths} onChange={setField("repaymentMonths")} required /></label>
              : <label><small>Monthly Instalment (₦)</small><input style={inputStyle} type="number" min="0.01" step="0.01" value={form.installmentAmount} onChange={setField("installmentAmount")} required /></label>}
            {validPlan && (
              <div style={{ ...collateralCard, display: "grid", gap: 4 }}>
                <small>Automatically Calculated</small>
                <strong>{form.repaymentMode === "MONTHS" ? `Monthly recovery: ${money(effectiveInstallment)}` : `Repayment duration: ${plan.installmentCount} month(s)`}</strong>
              </div>
            )}
            <label><small>GM Approval Date</small><input style={inputStyle} type="date" value={form.gmApprovalDate} onChange={setField("gmApprovalDate")} required /></label>
            <label><small>External Accounts Payment Date (Disbursement)</small><input style={inputStyle} type="date" value={form.disbursedDate} onChange={setField("disbursedDate")} required /></label>
            <label><small>Payroll Recovery Start Month</small><input style={inputStyle} type="month" value={form.recoveryStartMonth} onChange={setField("recoveryStartMonth")} required /></label>
            {!editingLoan && !topUpParent && <div style={collateralCard}><strong>System References</strong><span>CHRiS will generate the next sequential GM Approval Reference and Accounts Payment Reference automatically when this loan is first recorded. The same authoritative references are visible at Branch and Head Office.</span></div>}
            <label><small>Loan Policy / Purpose</small><select style={inputStyle} value={form.purpose} onChange={setField("purpose")} required><option value="">Select ZERMATT loan policy</option>{form.purpose && !loanPolicies.some((policy) => policy.name === form.purpose) && <option value={form.purpose}>{form.purpose} (existing)</option>}{loanPolicies.map((policy) => <option key={policy.code} value={policy.name}>{policy.name} · 0% interest</option>)}</select></label>

            {collateralLoading && <div style={collateralCard}><strong>Checking EoSB / internal-surety basis…</strong></div>}
            {!editingLoan && collateral && <div style={{ ...collateralCard, gridColumn: "1 / -1" }}>
              <strong style={{ color: "var(--chris-dashboard-gold-bright)" }}>Loan Surety & System Approval</strong>
              <p>Surety covers only the loan shortfall after available applicant EoSB. Other employment types require full surety cover. A full-time surety must have sufficient eligible EoSB; expatriates qualify without EoSB. A full-time surety may guarantee one outstanding loan. An expatriate surety may guarantee up to three employees with outstanding loans. Self-guarantees are prohibited. CHRiS validates eligibility before recording; GM approval and Accounts payment remain external.</p>
              <div style={collateralGrid}>
                <span>Service: <strong>{collateral.service?.serviceDays || 0} days</strong></span>
                <span>EoSB: <strong>{money(collateral.eosb?.accruedValue)}</strong></span>
                <span>Existing secured exposure: <strong>{money(collateral.loanCollateral?.existingLoanExposure)}</strong></span>
                <span>Available EoSB collateral: <strong>{money(collateral.loanCollateral?.availableCollateral)}</strong></span>
                <span>Shortfall requiring surety: <strong>{money(Math.max(0, Number(form.approvedAmount || 0) - Number(collateral.loanCollateral?.availableCollateral || 0)))}</strong></span>
                <span>Basis: <strong>{collateral.loanCollateral?.mode === "EOSB" ? "EoSB-backed" : "Internal Surety-backed"}</strong></span>
              </div>
              {(Boolean(topUpParent) || collateral.loanCollateral?.mode === "SURETY_REQUIRED" || Number(form.approvedAmount) > Number(collateral.loanCollateral?.availableCollateral || 0)) && <EmployeeSearchSelect label="Loan Surety" suretyFor={topUpParent?.employeeNumber || form.employeeNumber} value={form.suretyEmployeeNumber} onChange={(value) => setForm((current) => ({ ...current, suretyEmployeeNumber: value }))} required placeholder="Search full-time or expatriate employee" />}
              {suretyCheck?.error && <p role="alert">{suretyCheck.error}</p>}
              {suretyCheck?.assessment?.surety && <p>Surety validated: {suretyCheck.assessment.surety.name} · Cover: {money(suretyCheck.assessment.surety.coveredAmount)}. Eligibility will be checked again when recording.</p>}
            </div>}

            {editingLoan && (
              <div style={{ ...collateralCard, gridColumn: "1 / -1" }}>
                <strong style={{ color: "var(--chris-dashboard-gold-bright)" }}>Complete Loan Record · {editingLoan.loanNumber}</strong>
                <div style={collateralGrid}>
                  <span>Employee: <strong>{editingLoan.employeeNumber} — {editingLoan.employeeName}</strong></span>
                  <span>Branch: <strong>{editingLoan.locationName || "—"}</strong></span>
                  <span>Status: <strong>{editingLoan.status || "—"}</strong></span>
                  <span>GM Approval Ref: <strong>{editingLoan.gmApprovalReference || "—"}</strong></span>
                  <span>Accounts Payment Ref: <strong>{editingLoan.accountsPaymentReference || editingLoan.disbursementReference || "—"}</strong></span>
                  <span>Original Application Date: <strong>{editingLoan.applicationDate || "—"}</strong></span>
                  <span>Original GM Approval Date: <strong>{editingLoan.approvedDate || "—"}</strong></span>
                  <span>Original Accounts Payment Date: <strong>{editingLoan.disbursedDate || "—"}</strong></span>
                  <span>Recovery Start: <strong>{editingLoan.recoveryStartDate || "—"}</strong></span>
                  <span>Recorded Monthly Instalment: <strong>{money(editingLoan.installmentAmount)}</strong></span>
                </div>
                <small>System-generated references and posted recoveries remain read-only. Use the editable fields to correct permitted loan details.</small>
              </div>
            )}
            {editingLoan && <div style={{ ...collateralCard, gridColumn: "1 / -1" }}>
              <strong style={{ color: "var(--chris-dashboard-gold-bright)" }}>Controlled Edit</strong>
              <div style={collateralGrid}>
                <span>Recorded principal: <strong>{money(editingLoan.principalAmount)}</strong></span>
                <span>Posted/recovered: <strong>{money(editingRecovered)}</strong></span>
                <span>Outstanding: <strong>{money(editingLoan.outstandingAmount)}</strong></span>
                <span>Principal edit: <strong>{editingHistoryLocked ? "Locked by payroll history" : "May be reduced; increases use Top-Up"}</strong></span>
              </div>
            </div>}

            {topUpParent && <div style={{ ...collateralCard, gridColumn: "1 / -1" }}>
              <strong style={{ color: "var(--chris-dashboard-gold-bright)" }}>Existing Loan + Top-Up</strong>
              <div style={collateralGrid}>
                <span>Current cumulative principal: <strong>{money(topUpParent.principalAmount)}</strong></span>
                <span>Already recovered: <strong>{money(Math.max(0, Number(topUpParent.principalAmount || 0) - Number(topUpParent.outstandingAmount || 0)))}</strong></span>
                <span>Current outstanding: <strong>{money(topUpParent.outstandingAmount)}</strong></span>
                <span>New cumulative principal: <strong>{money(proposedPrincipal)}</strong></span>
                <span>Revised outstanding: <strong>{money(proposedBalance)}</strong></span>
              </div>
            </div>}

            {plan?.invalidReason && <div role="alert" style={{ ...collateralCard, gridColumn: "1 / -1", borderColor: "rgba(239,68,68,.55)" }}><strong>{plan.invalidReason}</strong></div>}
            {validPlan && <div style={{ ...collateralCard, gridColumn: "1 / -1" }}>
              <strong style={{ color: "var(--chris-dashboard-gold-bright)" }}>Revised Repayment Schedule</strong>
              <div style={collateralGrid}>
                <span>Balance to recover: <strong>{money(proposedBalance)}</strong></span>
                <span>Monthly installment: <strong>{money(effectiveInstallment)}</strong></span>
                <span>Total installments: <strong>{plan.installmentCount}</strong></span>
                <span>From: <strong>{plan.startMonth}</strong></span>
                <span>To: <strong>{plan.endMonth}</strong></span>
                <span>Final installment: <strong>{money(plan.finalInstallment)}</strong></span>
              </div>
            </div>}

            {editingLoan && loanDatesChanged && (
              <label style={{ gridColumn: "1 / -1" }}>
                <small>Reason for GM Approval / Accounts Payment Date Correction (required for audit)</small>
                <textarea style={{ ...inputStyle, minHeight: 68, resize: "vertical" }}
                  value={form.correctionReason} onChange={setField("correctionReason")}
                  minLength={10} required
                  placeholder="Explain the source document or correction basis" />
              </label>
            )}
            {editingLoan && !datesInOrder && <p role="alert" style={{ gridColumn: "1 / -1", color: "#ef4444" }}>Accounts payment must follow GM approval; recovery month cannot precede payment month.</p>}
            <label style={{ gridColumn: "1 / -1" }}><small>Recording Notes</small><textarea style={{ ...inputStyle, minHeight: 76, resize: "vertical" }} value={form.notes} onChange={setField("notes")} placeholder="Optional internal note; payment itself is processed outside CHRiS." /></label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", gridColumn: "1 / -1" }}>
              <button style={primaryButton} disabled={Boolean(busy) || !validPlan || !datesInOrder || !validDateCorrection}>{busy ? "Saving…" : editingLoan ? "Save Loan Changes" : topUpParent ? "Merge Approved Top-Up" : "Record Approved & Disbursed Loan"}</button>
              {(topUpParent || editingLoan) && <button type="button" style={secondaryButton} onClick={resetForm} disabled={Boolean(busy)}>Cancel</button>}
            </div>
          </form>
        </AnalyticsPanel>
      </section>}

      <section id="loan-register" style={{ maxWidth: 1240, margin: "0 auto 24px", padding: "0 20px", scrollMarginTop: 96 }}>
        <AnalyticsPanel title={completedOnly ? "Completed Loan Register" : "Active Loan Register"} subtitle={completedOnly ? "Fully repaid loans move here automatically. Profiles and payment history remain available." : "Active and paused loan accounts. Fully repaid accounts move automatically to Completed Loans."} icon={<FaHandHoldingUsd />}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <input style={{ ...inputStyle, maxWidth: 360 }} value={loanSearch} onChange={(event) => setLoanSearch(event.target.value)} placeholder="Search Loan / Employee — employee number, employee name, loan number, policy or status" />
            <button style={secondaryButton} onClick={() => exportBulk("xlsx")} disabled={Boolean(busy)}>Bulk Loan Report · XLSX</button>
            <button style={secondaryButton} onClick={() => exportBulk("csv")} disabled={Boolean(busy)}>Export CSV</button>
            <button style={secondaryButton} onClick={() => exportBulk("pdf")} disabled={Boolean(busy)}>Export PDF</button>
          </div>
          <div style={loanTableWrapStyle}>
            <table style={loanTableStyle}>
              <colgroup>
                <col style={{ width: 150 }} />
                <col style={{ width: 155 }} />
                <col style={{ width: 120 }} />
                <col style={{ width: 130 }} />
                <col style={{ width: 135 }} />
                <col style={{ width: 105 }} />
                <col style={{ width: 125 }} />
                <col style={{ width: 115 }} />
                <col style={{ width: 110 }} />
                <col style={{ width: 90 }} />
                <col style={{ width: 220 }} />
              </colgroup>
              <thead><tr>{["Employee", "Loan", "GM Approval Ref", "Accounts Payment Ref", "Cumulative Principal", "Cleared", "Outstanding", "Installment", "Recovery Start", "Status", "Action"].map((head, index) => <th key={head} style={{ ...loanHeadStyle, ...(index >= 4 && index <= 7 ? { textAlign: "right" } : {}) }}>{head}</th>)}</tr></thead>
              <tbody>
                {!loading && filteredLoans.length === 0 && <tr><td colSpan="11" style={{ padding: 16 }}>{completedOnly ? "No completed loans found." : "No active or paused loans found."}</td></tr>}
                {filteredLoans.map((loan) => {
                  const recovered = Math.max(0, Number(loan.principalAmount || 0) - Number(loan.outstandingAmount || 0));
                  const current = ["ACTIVE", "PAUSED"].includes(loan.status);
                  return <tr key={loan.id} style={loanRowStyle}>
                    <td style={loanCellStyle}><strong style={loanPrimaryTextStyle}>{loan.employeeNumber}</strong><span style={loanSecondaryTextStyle}>{loan.employeeName}</span></td>
                    <td style={loanCellStyle}><strong style={loanPrimaryTextStyle}>{loan.loanNumber}</strong><span style={loanSecondaryTextStyle}>{loan.purpose || "—"}</span></td>
                    <td style={loanReferenceCellStyle}>{loan.gmApprovalReference || "—"}</td>
                    <td style={loanReferenceCellStyle}>{loan.accountsPaymentReference || loan.disbursementReference || "—"}</td>
                    <td style={loanMoneyCellStyle}>{money(loan.principalAmount)}</td>
                    <td style={loanMoneyCellStyle}>{money(recovered)}</td>
                    <td style={loanMoneyCellStyle}><strong>{money(loan.outstandingAmount)}</strong></td>
                    <td style={loanMoneyCellStyle}>{money(loan.installmentAmount)}</td>
                    <td style={loanCellStyle}>{loan.recoveryStartDate || "—"}</td>
                    <td style={loanCellStyle}><span style={loanStatusStyle}>{loan.status}</span></td>
                    <td style={loanActionCellStyle}><div style={loanActionGridStyle}>
                      <button style={loanActionButtonStyle} onClick={() => setSelectedLoanProfile(loan.id)}>View Profile</button>
                      {capabilities.canManageLoans && current && <button style={loanActionButtonStyle} onClick={() => startEdit(loan)}>Edit</button>}
                      {capabilities.canManageLoans && current && <button style={loanActionButtonStyle} onClick={() => startTopUp(loan)}>Top-Up</button>}
                      {capabilities.canManageLoans && current && Number(loan.outstandingAmount || 0) > 0 && <button style={loanPrimaryActionStyle} disabled={Boolean(busy)} onClick={() => completeExternally(loan)}>Mark Completed</button>}
                      {capabilities.canManageLoans && loan.status === "ACTIVE" && <button style={loanActionButtonStyle} disabled={Boolean(busy)} onClick={() => statusAction(loan, "PAUSE")}>Pause</button>}
                      {capabilities.canManageLoans && loan.status === "PAUSED" && <button style={loanActionButtonStyle} disabled={Boolean(busy)} onClick={() => statusAction(loan, "RESUME")}>Unpause Loan</button>}
                      {capabilities.canDeleteEmployeeFinancialInputs && recovered <= 0 && loan.status !== "COMPLETED" && <button style={loanDangerActionStyle} disabled={Boolean(busy)} onClick={() => deleteLoan(loan)}>Delete</button>}
                    </div></td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
        </AnalyticsPanel>
      </section>

      <section id="loan-recovery-history" style={{ maxWidth: 1240, margin: "0 auto 36px", padding: "0 20px" }}>
        <AnalyticsPanel title="Loan Recovery History" subtitle="This register contains actual approved-payroll deductions only. External settlements complete the loan without creating a fake payroll recovery and remain traceable in the loan record and organization audit trail." icon={<FaHistory />}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 820 }}>
              <thead><tr>{["Date", "Employee", "Loan", "Payroll Period", "Amount", "Status"].map((head) => <th key={head} style={{ textAlign: "left", padding: 10, borderBottom: "1px solid var(--chris-dashboard-border)" }}>{head}</th>)}</tr></thead>
              <tbody>
                {!loading && !visibleRecoveries.length && <tr><td colSpan="6" style={{ padding: 16 }}>No approved payroll loan recoveries have posted yet.</td></tr>}
                {visibleRecoveries.map((row) => <tr key={row.id}><td style={cellStyle}>{row.recoveryDate}</td><td style={cellStyle}><strong>{row.employeeNumber}</strong> — {row.employeeName}</td><td style={cellStyle}>{row.loanNumber}</td><td style={cellStyle}>{row.payrollPeriodCode}</td><td style={cellStyle}>{money(row.amount)}</td><td style={cellStyle}>{row.status}</td></tr>)}
              </tbody>
            </table>
          </div>
        </AnalyticsPanel>
      </section>
    </>
  );
}

const collateralCard = { padding: 13, borderRadius: "var(--chris-ui-panel-radius, 10px)", border: "var(--chris-ui-panel-border, 1px solid rgba(212,175,55,.28))", background: "var(--chris-ui-panel-background, rgba(212,175,55,.055))", display: "grid", gap: 8 };
const collateralGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 8, color: "var(--chris-dashboard-text)", fontSize: 12 };
const cellStyle = { padding: 10, borderBottom: "1px solid var(--chris-dashboard-border)", verticalAlign: "top" };
const loanTableWrapStyle = { overflowX: "auto", borderRadius: 12, border: "1px solid rgba(212,175,55,.16)", background: "rgba(3,20,13,.26)" };
const loanTableStyle = { width: "100%", borderCollapse: "separate", borderSpacing: 0, minWidth: 1460, tableLayout: "fixed" };
const loanHeadStyle = { textAlign: "left", padding: "12px 10px", borderBottom: "1px solid rgba(212,175,55,.24)", background: "rgba(3,30,20,.96)", color: "var(--chris-dashboard-text-muted)", fontSize: 11, lineHeight: 1.2, textTransform: "uppercase", letterSpacing: ".04em", verticalAlign: "bottom" };
const loanRowStyle = { height: 88 };
const loanCellStyle = { padding: "13px 10px", borderBottom: "1px solid rgba(255,255,255,.07)", verticalAlign: "middle", lineHeight: 1.35, overflowWrap: "anywhere" };
const loanReferenceCellStyle = { ...loanCellStyle, fontVariantNumeric: "tabular-nums", fontSize: 12 };
const loanMoneyCellStyle = { ...loanCellStyle, textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };
const loanPrimaryTextStyle = { display: "block", color: "var(--chris-dashboard-text)", fontWeight: 900, marginBottom: 3 };
const loanSecondaryTextStyle = { display: "block", color: "var(--chris-dashboard-text-muted)", fontSize: 12, lineHeight: 1.35 };
const loanStatusStyle = { display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: 70, padding: "6px 9px", borderRadius: 999, border: "1px solid rgba(212,175,55,.34)", background: "rgba(212,175,55,.08)", color: "var(--chris-dashboard-gold-bright)", fontSize: 10, fontWeight: 900, letterSpacing: ".04em" };
const loanActionCellStyle = { ...loanCellStyle, paddingRight: 8 };
const loanActionGridStyle = { display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 7, alignItems: "stretch" };
const loanActionButtonStyle = { ...secondaryButton, width: "100%", minHeight: 36, padding: "8px 9px", whiteSpace: "nowrap", fontSize: 11 };
const loanPrimaryActionStyle = { ...primaryButton, width: "100%", minHeight: 36, padding: "8px 9px", fontSize: 11, lineHeight: 1.1 };
const loanDangerActionStyle = { ...dangerButton, width: "100%", minHeight: 36, padding: "8px 9px", fontSize: 11 };

export default Loans;