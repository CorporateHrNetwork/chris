const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..", "..");
const source = fs.readFileSync(path.join(root, "backend/src/routes/payrollRoutes.js"), "utf8");
const chartService = fs.readFileSync(path.join(root, "backend/src/services/excelNativeChartService.js"), "utf8");

test("exported payroll dashboard supports branch, department and cost-centre focus", () => {
  for (const expected of [
    '["Branch Focus", "ALL"',
    '["Department Focus", "ALL"',
    '["Cost Centre Focus", "ALL"',
    'const selectedCriteria = [',
    '"SELECTED VIEW KPI"',
    '"DEPARTMENT PAYROLL ALLOCATION"',
    '"COST CENTRE / OPERATING UNIT PAYROLL ALLOCATION"',
    '"STATUTORY COST COMPOSITION — SELECTED VIEW"',
    '"HOW TO USE THIS DASHBOARD"',
  ]) assert.ok(source.includes(expected), `Missing interactive dashboard control: ${expected}`);
});

test("payroll register and statutory register include organizational cost dimensions", () => {
  for (const expected of [
    '"Department", "Cost Centre Code", "Cost Centre / Operating Unit", "Branch"',
    'snapshot.departmentName',
    'snapshot.costCentreName',
    '"Employee No", "Employee Name", "Department", "Cost Centre Code", "Cost Centre / Operating Unit", "Branch"',
  ]) assert.ok(source.includes(expected), `Missing payroll reporting dimension: ${expected}`);
});

test("exported payroll dashboard uses real native Excel chart objects instead of cell bar glyphs", () => {
  for (const expected of [
    'addNativeExcelCharts(workbookBuffer, nativeCharts)',
    'title: "Selected View Payroll Metrics"',
    'title: "Payroll by Branch"',
    'title: "Gross Payroll by Department"',
    'title: "Gross Payroll by Cost Centre"',
    'pointColors:',
  ]) assert.ok(source.includes(expected), `Missing native Excel chart configuration: ${expected}`);

  assert.equal(source.includes('REPT("█"'), false, "Cell-based chart bars must not be used.");
  assert.equal(source.includes('"Gross Visual"'), false, "Pseudo-chart text columns must not be used.");
});

test("native Excel chart service writes OOXML chart and drawing parts", () => {
  for (const expected of [
    'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
    'xl/drawings/drawing1.xml',
    'xl/drawings/_rels/drawing1.xml.rels',
    'xl/charts/chart',
    'const tag = chart.type === "line" ? "lineChart" : "barChart";',
    '<c:pieChart>',
    'a:srgbClr',
  ]) assert.ok(chartService.includes(expected), `Missing OOXML chart capability: ${expected}`);
});

test("exported payroll dashboard recalculates in Excel and links to supporting registers", () => {
  for (const expected of [
    'workbook.Workbook.CalcPr = { calcMode: "auto", fullCalcOnLoad: true, forceFullCalc: true };',
    'dashboard["!autofilter"]',
    'Target: "#\'Payroll Register\'!A1"',
    'branchSheetNames.get(branch)',
    'Target: `#\'${branchSheet}\'!A1`',
  ]) assert.ok(source.includes(expected), `Missing exported workbook interaction: ${expected}`);
});

test("payroll detail registers retain Excel column filters", () => {
  assert.ok(source.includes('sheet["!autofilter"] = { ref: XLSX.utils.encode_range'));
});

const XLSX = require('xlsx');
const {reportSheetCatalog,selectReportSheets} = require('../src/services/payrollReportSheetSelection');
function fixture() {
  const wb=XLSX.utils.book_new();
  for(const name of ['Payroll Dashboard','Workflow Control','Payroll Register','Branch - Abuja','Branch - Lagos','New Hires in the Month','Dashboard Lists']){
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([[name],['fixture']]),name);
  }
  wb.Workbook={Sheets:wb.SheetNames.map(name=>({name,Hidden:name==='Dashboard Lists'?1:0})),Names:[{Name:'CHRiS_Branches',Ref:"'Dashboard Lists'!A1"}]};
  wb.Sheets['Payroll Dashboard'].A2.l={Target:"#'Branch - Lagos'!A1"};
  wb.Sheets['Payroll Dashboard'].B1={t:'n',f:"'Payroll Register'!A2",v:1};
  wb.Sheets['Payroll Dashboard']['!ref']='A1:B2';
  return wb;
}
const roundtrip=wb=>XLSX.read(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}),{type:'buffer'});
test('selected sheets omit all unwanted worksheets, including hidden support data',()=>{
  const wb=fixture(), catalog=reportSheetCatalog(wb);
  assert.equal(catalog.sheets.includes('Dashboard Lists'),false);
  const selection=selectReportSheets(wb,JSON.stringify(['New Hires in the Month','Branch - Abuja']),JSON.stringify(catalog.sheets));
  assert.deepEqual(selection.included,['Branch - Abuja','New Hires in the Month']);
  const copy=roundtrip(wb);
  assert.deepEqual(copy.SheetNames,selection.included);
  assert.equal(copy.Sheets['Payroll Register'],undefined);
  assert.equal(copy.Sheets['Dashboard Lists'],undefined);
  assert.equal(copy.Workbook.Names?.length||0,0);
});
test('dashboard worksheet keeps its required register and hidden selector sheet, without dead branch links',()=>{
  const wb=fixture(), catalog=reportSheetCatalog(wb);
  assert.deepEqual(catalog.dependencies,{'Payroll Dashboard':['Payroll Register']});
  selectReportSheets(wb,JSON.stringify(['Payroll Dashboard']),JSON.stringify(catalog.sheets));
  const copy=roundtrip(wb);
  assert.deepEqual(copy.SheetNames,['Payroll Dashboard','Payroll Register','Dashboard Lists']);
  assert.equal(copy.Workbook.Sheets[2].Hidden,1);
  assert.equal(copy.Sheets['Payroll Dashboard'].A2.l,undefined);
  assert.equal(copy.Sheets['Payroll Dashboard'].B1.f,"'Payroll Register'!A2");
  assert.equal(copy.Workbook.Names[0].Name,'CHRiS_Branches');
});
test('empty, duplicate, hidden, out-of-scope and stale worksheet requests fail closed',()=>{
  for(const value of [[],['Branch - Lagos','Branch - Lagos'],['Dashboard Lists'],['Branch - Port Harcourt']]){
    const wb=fixture();
    assert.throws(()=>selectReportSheets(wb,JSON.stringify(value),JSON.stringify(reportSheetCatalog(wb).sheets)),{code:'INVALID_EXPORT_SHEETS'});
  }
  const wb=fixture();
  assert.throws(()=>selectReportSheets(wb,JSON.stringify(['Branch - Abuja']),'[]'),{code:'EXPORT_SHEETS_CHANGED'});
});
