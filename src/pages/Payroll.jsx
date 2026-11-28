import { lazy, Suspense } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FaCalendarAlt, FaMoneyBillWave } from "react-icons/fa";
import { ModuleDashboardShell, QuickActionCard } from "../components/dashboard";

const PayrollWorkspace = lazy(() => import("./payroll/PayrollWorkspace"));
const SalaryRatesManaged = lazy(() => import("./payroll/SalaryRatesManaged"));

export default function Payroll() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const workspace = searchParams.get("workspace");

  if (workspace === "periods" || workspace === "rates") {
    return (
      <Suspense fallback={<p role="status">Loading payroll workspace…</p>}>
        {workspace === "periods" ? <PayrollWorkspace mode="periods" /> : <SalaryRatesManaged />}
      </Suspense>
    );
  }

  return (
    <ModuleDashboardShell
      eyebrow="PAYROLL"
      title="Payroll"
      description="Set up Hartland’s payroll periods and salary rates. Payroll processing requires Hartland’s approved policy."
      quickActions={[
        <QuickActionCard key="periods" title="Payroll Periods" icon={<FaCalendarAlt />} onClick={() => navigate("/payroll?workspace=periods")} />,
        <QuickActionCard key="rates" title="Salary Rates" icon={<FaMoneyBillWave />} onClick={() => navigate("/payroll?workspace=rates")} />,
      ]}
    />
  );
}
