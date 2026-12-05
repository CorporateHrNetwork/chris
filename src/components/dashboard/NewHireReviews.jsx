import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../../services/api";

function formatSalary(amount, currency) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);
}

export default function NewHireReviews({ locationId }) {
  const [queue, setQueue] = useState(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(null);

  const branchQuery = locationId ? `?locationId=${encodeURIComponent(locationId)}` : "";
  const load = useCallback(async () => {
    const result = await apiRequest(`/api/employees/new-hire-reviews${branchQuery}`);
    if (locationId && result.data?.locationId !== locationId) {
      setQueue(null);
      throw new Error("The new-hire queue could not verify the selected branch. Refresh to try again.");
    }
    setQueue(result.data);
  }, [branchQuery, locationId]);

  useEffect(() => {
    load().catch(requestError => setError(requestError.message));
  }, [load, locationId]);

  async function approve(row) {
    setError("");
    setWorking(row.id);
    try {
      await apiRequest(`/api/employees/new-hire-reviews/${encodeURIComponent(row.employeeNumber)}/approve${branchQuery}`, {
        method: "POST",
        body: JSON.stringify({ revision: row.revision }),
      });
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setWorking(null);
    }
  }

  if (!queue?.visible && !error) return null;
  const audit = queue?.audit;
  return (
    <section aria-labelledby="new-hire-review-title" style={{ marginTop: 24, overflowX: "auto" }}>
      <h2 id="new-hire-review-title">New Hire Confirmation</h2>
      {audit && <p>Read-only view of branch submissions and Head HR approvals.</p>}
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={Boolean(working)} onClick={() => {
        setError("");
        load().catch(requestError => setError(requestError.message));
      }}>Refresh</button>
      {queue?.rows.length === 0 && <p>{audit ? "No branch submissions have been recorded through this gate." : "No new hires pending Head of HR approval."}</p>}
      {queue?.rows.length > 0 && (
        <table cellPadding="8">
          <thead><tr>
            <th scope="col">Employee</th>
            <th scope="col">Branch and role</th>
            <th scope="col">Hire date</th>
            <th scope="col">Status</th>
            {audit && <th scope="col">Submitted by</th>}
            {audit && <th scope="col">Head HR approval</th>}
            {(queue.canApprove || audit) && <th scope="col">{audit ? "Current opening salary" : "Salary and review"}</th>}
          </tr></thead>
          <tbody>
            {queue.rows.map(row => (
              <tr key={row.id}>
                <td>
                  {audit ? [row.firstName, row.middleName, row.lastName].filter(Boolean).join(" ") : (
                    <Link to={`/employees/${encodeURIComponent(row.employeeNumber)}`}>
                      {[row.firstName, row.middleName, row.lastName].filter(Boolean).join(" ")}
                    </Link>
                  )}
                  <div>{row.employeeNumber}</div>
                </td>
                <td>{[row.location?.name, row.department?.name, row.designation?.name, row.employmentType].filter(Boolean).join(" · ")}</td>
                <td>{row.hireDate?.slice(0, 10) || "Required"}</td>
                <td>{row.newHireApprovedAt ? "Approved by Head HR" : "Pending Head of HR’s approval"}</td>
                {audit && <td>{row.submittedBy || "—"}<div>{row.createdAt?.slice(0, 10)}</div></td>}
                {audit && <td>{row.approvedBy || "—"}<div>{row.newHireApprovedAt?.slice(0, 10)}</div></td>}
                {(queue.canApprove || audit) && (
                  <td>
                    <div>{row.salary ? `Opening end-of-month pay ${formatSalary(row.salary.amount, row.salary.currency)}` : "Opening salary required"}</div>
                    {row.salary?.fullMonthlyGross && <div>Full monthly gross {formatSalary(Number(row.salary.fullMonthlyGross), row.salary.currency)}</div>}
                    {queue.canApprove && (
                      <>
                        <Link to="/payroll?workspace=rates">Edit salary rates</Link>{" "}
                        <button type="button" disabled={!row.revision || Boolean(working)} onClick={() => approve(row)}>
                          {working === row.id ? "Approving…" : "Approve new hire"}
                        </button>
                      </>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
