// Zermatt standard offer clauses 3 and 6, handbook 11.1 and 11.2.
function addMonths(day, count) {
  const year = day.getUTCFullYear();
  const month = day.getUTCMonth() + count;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day.getUTCDate(), last)));
}
function calendarDay(value) {
  if (!value) return null;
  const d = new Date(value);
  if (!Number.isFinite(+d)) return null;
  d.setUTCHours(0, 0, 0, 0);
  return d;
}
function noticeTerms(start, noticeDate, lastWorkingDay) {
  const from = calendarDay(start);
  const at = calendarDay(noticeDate || lastWorkingDay);
  if (!from || !at || at < from) return { error: "Check the service start and notice dates." };
  if (lastWorkingDay && at > calendarDay(lastWorkingDay)) return { error: "Notice cannot be dated after the last working day." };
  const [days, band] = at <= addMonths(from, 3) ? [1, "Up to 3 months"]
    : at < addMonths(from, 24) ? [7, "Over 3 months to under 2 years"]
    : at < addMonths(from, 60) ? [14, "2 to under 5 years"]
    : [(addMonths(at, 1) - at) / 86400000, "5 years or more · 1 calendar month"];
  return { days, band, start: from.toISOString().slice(0, 10), asOf: at.toISOString().slice(0, 10) };
}
// Employee-side notice only; company-initiated termination notice remains a separate obligation.
function isPartTimeExitNoticeExempt(employmentType, exitType) {
  return String(employmentType || "").toLowerCase().replace(/[^a-z]/g, "") === "parttime" &&
    String(exitType || "RESIGNATION").trim().toUpperCase() !== "TERMINATION";
}
async function employeeNotice(db, auth, employeeId, dates) {
  const { organizationId, activeLocationId, locationScope, availableLocations = [] } = auth;
  const scope = activeLocationId ? { locationId: activeLocationId }
    : locationScope === "ALL_LOCATIONS" ? {} : { locationId: { in: availableLocations.map(l => l.id) } };
  const employee = await db.employee.findFirst({
    where: { organizationId, id: employeeId, ...scope }, select: { hireDate: true, employmentType: true },
  });
  if (!employee) return { error: "Employee unavailable in this location." };
  if (isPartTimeExitNoticeExempt(employee.employmentType, dates.exitType)) {
    return { days: 0, band: "Part-time employees — notice not required", exempt: true, noticeStatus: "NOT_REQUIRED" };
  }
  const episode = await db.employeeEmploymentEpisode.findFirst({
    where: { organizationId, employeeId, endDate: null }, orderBy: { sequenceNumber: "desc" }, select: { startDate: true },
  });
  return noticeTerms(episode?.startDate || employee.hireDate, dates.noticeDate, dates.lastWorkingDay);
}
module.exports = { employeeNotice, noticeTerms, isPartTimeExitNoticeExempt };
