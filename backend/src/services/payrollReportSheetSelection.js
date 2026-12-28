const DASHBOARD = 'Payroll Dashboard';
const REGISTER = 'Payroll Register';
const LISTS = 'Dashboard Lists';

function reportSheetCatalog(workbook) {
  const sheets = workbook.SheetNames.filter((name, i) => !workbook.Workbook?.Sheets?.[i]?.Hidden && name !== LISTS);
  return { sheets, dependencies: sheets.includes(DASHBOARD) ? { [DASHBOARD]: [REGISTER] } : {} };
}
function invalid(message, statusCode = 400) {
  throw Object.assign(new Error(message), { code: statusCode === 409 ? 'EXPORT_SHEETS_CHANGED' : 'INVALID_EXPORT_SHEETS', statusCode });
}
function selectReportSheets(workbook, selection, schema) {
  const { sheets } = reportSheetCatalog(workbook);
  if (schema !== JSON.stringify(sheets)) invalid('Available worksheets changed. Close and reopen the sheet selector before downloading.', 409);
  let requested;
  try { requested = JSON.parse(selection); } catch { invalid('Select valid report worksheets.'); }
  if (!Array.isArray(requested) || !requested.length || new Set(requested).size !== requested.length ||
      requested.some(name => typeof name !== 'string' || !sheets.includes(name))) {
    invalid('Select at least one available worksheet without duplicates.');
  }
  const keep = new Set(requested);
  if (keep.has(DASHBOARD)) {
    if (!sheets.includes(REGISTER) || !workbook.Sheets[LISTS]) invalid('Dashboard supporting data is unavailable.', 409);
    keep.add(REGISTER);
    keep.add(LISTS);
  }
  const original = [...workbook.SheetNames];
  const metadata = workbook.Workbook?.Sheets || [];
  workbook.SheetNames = original.filter(name => keep.has(name));
  for (const name of original) if (!keep.has(name)) delete workbook.Sheets[name];
  workbook.Workbook.Sheets = original.flatMap((name, i) => keep.has(name) ? [{ ...metadata[i], name }] : []);
  // Defined names are dashboard selectors. Do not retain references to discarded sheets.
  if (!keep.has(DASHBOARD)) workbook.Workbook.Names = [];
  if (workbook.Workbook.Views) workbook.Workbook.Views = [{ activeTab: 0, firstSheet: 0 }];
  for (const name of workbook.SheetNames) {
    const ws = workbook.Sheets[name];
    for (const cell of Object.values(ws)) {
      const target = cell?.l?.Target;
      if (typeof target === 'string' && target.startsWith('#')) {
        const linkedSheet = target.slice(1).split('!')[0].replace(/^'|'$/g, '').replace(/''/g, "'");
        if (!keep.has(linkedSheet)) delete cell.l;
      }
    }
  }
  const control = workbook.Sheets['Workflow Control'];
  if (control) {
    const contents = Object.entries(control).find(([key, cell]) => /^A\d+$/.test(key) && cell?.v === 'Workbook Contents');
    if (contents) {
      const address = 'A' + (Number(contents[0].slice(1)) + 1);
      if (control[address]) { control[address].v = workbook.SheetNames.filter(name => name !== LISTS).join(', '); delete control[address].w; }
    }
  }
  return { requested, included: workbook.SheetNames.filter(name => name !== LISTS) };
}
module.exports = { reportSheetCatalog, selectReportSheets };
