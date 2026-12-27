// Exit settlements intentionally do not sweep generic payroll inputs or installment plans.
const RESERVED = /(?:\bloan\b|salary advance|pay advance|notice|uniform|(?:salary|payroll)[\s-]*over[\s-]*pa(?:y|id)|\bpaye\b|\btax\b|pension|\bnhf\b|\bnsitf\b|\bnhis\b)/i;
function eligible(component) {
  return component.code !== "DED-PPO" && !RESERVED.test(component.name) &&
    !RESERVED.test(component.code.replace(/-/g, " "));
}
async function listSettlementDeductionComponents(client, organizationId) {
  const rows = await client.$queryRawUnsafe(
    `SELECT "code", "name" FROM "payroll_variable_components"
      WHERE "organizationId"=$1 AND "kind"='DEDUCTION' AND "status"='ACTIVE'
        AND "calculationType"='ENTERED_AMOUNT' ORDER BY "name", "code"`, organizationId);
  return rows.filter(eligible);
}
function resolveSettlementDeductionComponents(value, catalogue, error) {
  const invalid = (message) => error("INVALID_SETTLEMENT_DEDUCTION_COMPONENT", message, 400);
  if (value == null || value === "") return [];
  let rows = value;
  if (typeof value === "string") {
    try { rows = JSON.parse(value); } catch { throw invalid("Invalid deduction component list."); }
  }
  if (!Array.isArray(rows) || rows.length > 10) throw invalid("Select up to 10 deduction components.");
  const seen = new Set();
  return rows.map((row) => {
    const code = typeof row?.componentCode === "string" ? row.componentCode.trim() : "";
    const component = catalogue.find((item) => item.code === code);
    if (!component || seen.has(code)) throw invalid("Choose an active, distinct deduction component; dedicated settlement deductions cannot be entered again.");
    seen.add(code);
    const raw = row.amount;
    const amount = Math.round(Number(raw) * 100) / 100;
    if (!["number", "string"].includes(typeof raw) || !Number.isFinite(amount) || amount <= 0 || amount > 9999999999.99) throw invalid("Enter a valid positive recovery amount for each deduction.");
    const reference = typeof row.reference === "string" ? row.reference.trim() : "";
    if (!reference || reference.length > 100 || row.confirmed !== true) throw invalid("Provide a recovery reference (up to 100 characters) and confirm each amount is outstanding and not being recovered elsewhere.");
    return { componentCode: code, name: component.name, amount, reference, confirmed: true };
  });
}
module.exports = { eligible, listSettlementDeductionComponents, resolveSettlementDeductionComponents };
