const ZERMATT_SLUG = "zermatt-liquor-limited";

// Display aliases only. Employee numbers identify the records within Zermatt.
const roster = [
  ["ZLL000001", "Tannous Cheikhwafa", "All locations"],
  ["ZLL000043", "Odiamehi Sunday", "All locations"],
  ["ZLL000119", "Jude Nwigwe", "All locations"],
  ["ZLL000006", "Solomon Agunbiade", "All locations"],
  ["ZLL000002", "Jimoh Usman", "All locations"],
  ["ZLL000339", "Imafidon Blessing", "All locations"],
  ["ZLL000005", "Jafaru Inu-Umoru", "Branch"],
  ["ZLL000029", "Carlo Dora", "Branch"],
  ["ZLL000076", "Patrick Doumit", "Branch"],
  ["ZLL000050", "Elie Barbikian", "Branch"],
];

async function separationAuthorities(db, organizationId, locationId) {
  const rows = await db.employee.findMany({
    where: { organizationId, organization: { slug: ZERMATT_SLUG },
      employeeNumber: { in: roster.map(([number]) => number) },
      status: { in: ["ACTIVE", "LEAVE", "PROBATION"] }, exitDate: null },
    select: { id: true, employeeNumber: true, locationId: true,
      user: { select: { id: true, organizationId: true, isActive: true, accessSuspendedAt: true, email: true } } },
  });
  return roster.flatMap(([number, name, scope]) => {
    const row = rows.find(e => e.employeeNumber === number);
    if (!row || (scope === "Branch" && (!locationId || row.locationId !== locationId))) return [];
    const user = row.user;
    if (user && (user.organizationId !== organizationId || !user.isActive || user.accessSuspendedAt)) return [];
    return [{ id: user?.id || "employee:" + row.id, employeeId: row.id, userId: user?.id || null,
      firstName: name, lastName: "(" + scope + ")", email: user?.email || null }];
  });
}
module.exports = { separationAuthorities };
