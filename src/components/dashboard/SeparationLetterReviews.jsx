import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../../services/api";

export default function SeparationLetterReviews() {
  const [queue, setQueue] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const result = await apiRequest("/api/exits/separation-letters/pending");
        if (active) {
          setQueue(result.data);
          setError("");
        }
      } catch (requestError) {
        if (active) setError(requestError.message || "Unable to load separation letters.");
      }
    }
    refresh();
    const timer = window.setInterval(refresh, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  if (!queue?.visible) return null;
  return (
    <section aria-labelledby="separation-letter-review-title" style={{ marginTop: 24 }}>
      <h2 id="separation-letter-review-title">Separation Letters Pending Approval</h2>
      <p role="status">{queue.rows.length} pending Head HR review</p>
      {error && <p role="alert">{error}</p>}
      <ul>
        {queue.rows.map(row => {
          const query = new URLSearchParams({ letter: row.id });
          if (row.status !== "COMPLETED") query.set("employeeNumber", row.employeeNumber);
          return <li key={row.id}>
            <Link to={`/employees/exits?${query}`}>Review separation letter for {row.employeeName} ({row.employeeNumber})</Link>
          </li>;
        })}
      </ul>
    </section>
  );
}
