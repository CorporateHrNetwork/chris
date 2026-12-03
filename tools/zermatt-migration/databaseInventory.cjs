"use strict";
// Read-only migration inventory; prints no employee records or credentials.
// Designed for a complete CHRiS PostgreSQL database comparison.
const crypto=require("node:crypto");
const fs=require("node:fs");

function sqlIdentifier(value) {
 if(typeof value!=="string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value))
   throw Error("ZERMATT_INVENTORY_IDENTIFIER_INVALID");
 return '"'+value.replaceAll('"','""')+'"';
}
function fingerprint(value){
 return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
const criticalTables = [
 "public.organizations", "public.users", "public.employees",
 "public.payroll_runs", "public.payroll_run_lines",
];

async function digestCriticalTables(client) {
 const results = {};
 for (const name of criticalTables) {
  const relation = name.split(".").map(sqlIdentifier).join(".");
  const hash = crypto.createHash("sha256");
  await client.query(
   "DECLARE critical_rows NO SCROLL CURSOR FOR SELECT digest FROM (SELECT " +
   "encode(sha256(convert_to(to_jsonb(record)::text, 'UTF8')), 'hex') AS digest " +
   "FROM " + relation + " AS record) AS digests ORDER BY digest COLLATE \"C\""
  );
  for (;;) {
   const { rows } = await client.query("FETCH FORWARD 1000 FROM critical_rows");
   for (const row of rows) {
    if (!/^[0-9a-f]{64}$/.test(row.digest)) throw Error("CRITICAL_ROW_DIGEST_INVALID");
    hash.update(row.digest);
   }
   if (rows.length < 1000) break;
  }
  await client.query("CLOSE critical_rows");
  results[name] = hash.digest("hex");
 }
 return results;
}

async function captureInventory(client,{label,exportedSnapshot,includeCriticalDigests=false}={}) {
 if(!/^(source|target)$/.test(label))throw Error("ZERMATT_INVENTORY_LABEL_REQUIRED");
 if(exportedSnapshot!==undefined &&
    (label!=="source" || typeof exportedSnapshot!=="string" || !/^[a-f0-9]{8}-[a-f0-9]{8}-[0-9]{1,10}$/i.test(exportedSnapshot)))
  throw Error("ZERMATT_SOURCE_SNAPSHOT_INVALID");
 if(includeCriticalDigests && label==="source" && !exportedSnapshot)
  throw Error("ZERMATT_EXPORTED_SNAPSHOT_REQUIRED");
 await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
 try {
  if(exportedSnapshot)await client.query("SET TRANSACTION SNAPSHOT '"+exportedSnapshot+"'");
  if(includeCriticalDigests) {
   await client.query("SET LOCAL TIME ZONE 'UTC'");
   await client.query("SET LOCAL extra_float_digits = 3");
  }
  const meta=await client.query(
   "SELECT current_setting('server_version_num')::int AS version_num, " +
   "pg_database_size(current_database())::bigint::text AS database_bytes"
  );
  const tables=await client.query(
   "SELECT n.nspname AS schema_name, c.relname AS table_name " +
   "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace " +
   "WHERE c.relkind IN ('r','p') AND n.nspname='public' " +
   "ORDER BY n.nspname,c.relname"
  );
  const counts=[];
  for(const row of tables.rows){
   const table=sqlIdentifier(row.schema_name)+"."+sqlIdentifier(row.table_name);
   const result=await client.query("SELECT count(*)::bigint::text AS n FROM "+table);
   counts.push({table:row.schema_name+"."+row.table_name,rows:result.rows[0].n});
  }
  const constraints=await client.query(
   "SELECT c.conrelid::regclass::text AS rel, c.conname AS name, " +
   "c.contype AS type, pg_get_constraintdef(c.oid) AS definition " +
   "FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace " +
   "WHERE n.nspname='public' ORDER BY 1,2"
  );
  const functions=await client.query(
   "SELECT p.proname AS name,pg_get_function_identity_arguments(p.oid) AS args," +
   "pg_get_functiondef(p.oid) AS definition FROM pg_proc p " +
   "JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' " +
   "ORDER BY 1,2"
  );
  const triggers=await client.query(
   "SELECT t.tgrelid::regclass::text AS rel,t.tgname AS name," +
   "pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t " +
   "JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace " +
   "WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY 1,2"
  );
  const indexes=await client.query(
   "SELECT t.relname AS table_name, c.relname AS index_name, i.indisvalid AS valid, i.indisready AS ready, " +
   "pg_get_indexdef(i.indexrelid) AS definition FROM pg_index i " +
   "JOIN pg_class t ON t.oid=i.indrelid JOIN pg_class c ON c.oid=i.indexrelid " +
   "JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' ORDER BY 1,2"
  );
  const inventory={
   schemaVersion:1,label,versionMajor:Math.floor(Number(meta.rows[0].version_num)/10000),
   databaseBytes:meta.rows[0].database_bytes,
   tableCounts:counts,
   constraintsCount:constraints.rows.length,
   functionsCount:functions.rows.length,
   triggersCount:triggers.rows.length,
   indexesCount:indexes.rows.length,
   indexesSha256:fingerprint(indexes.rows),
   invalidIndexes:indexes.rows.filter(index=>index.valid!==true || index.ready!==true).length,
   constraintsSha256:fingerprint(constraints.rows),
   functionsSha256:fingerprint(functions.rows),
   triggersSha256:fingerprint(triggers.rows),
   capturedAt:new Date().toISOString(),
  };
  if(includeCriticalDigests) inventory.criticalRecordDigests=await digestCriticalTables(client);
  await client.query("COMMIT");
  return inventory;
 }catch(err){
  await client.query("ROLLBACK").catch(() => undefined);
  throw err;
 }
}
function compareInventories(source,target){
 if(source?.label!=="source" || target?.label!=="target" ||
    source.schemaVersion!==1 || target.schemaVersion!==1)
  throw Error("ZERMATT_INVENTORY_SCOPE_INVALID");
 for(const evidence of [source,target]){
  if(!Array.isArray(evidence.tableCounts) || !evidence.tableCounts.length ||
     evidence.tableCounts.some(row=>typeof row?.table!=="string" ||
      !/^public\.[A-Za-z_][A-Za-z0-9_]*$/.test(row.table) ||
      typeof row.rows!=="string" || !/^\d+$/.test(row.rows)) ||
     new Set(evidence.tableCounts.map(row=>row.table)).size!==evidence.tableCounts.length)
   return {status:"BLOCKED",issues:["TABLE_INVENTORY_INCOMPLETE"]};
 }
 const issues=[];
 if(source.versionMajor!==17 || target.versionMajor!==17)issues.push("POSTGRES_17_REQUIRED");
 const a=new Map(source.tableCounts.map(x=>[x.table,x.rows]));
 const b=new Map(target.tableCounts.map(x=>[x.table,x.rows]));
 for(const table of new Set([...a.keys(),...b.keys()])){
  if(!a.has(table)||!b.has(table))issues.push("TABLE_MISSING:"+table);
  else if(a.get(table)!==b.get(table))issues.push("ROW_COUNT_MISMATCH:"+table);
 }
 for(const kind of ["constraints","functions","triggers"]){
  if(source[kind+"Count"]!==target[kind+"Count"])issues.push(kind.toUpperCase()+"_COUNT_MISMATCH");
  if(source[kind+"Sha256"]!==target[kind+"Sha256"])issues.push(kind.toUpperCase()+"_DEFINITION_MISMATCH");
 }
 return {status:issues.length?"BLOCKED":"COUNTS_AND_DEFINITIONS_MATCH",
  sourceTables:a.size,targetTables:b.size,issues,
  reminder:"Counts and schema fingerprints do not replace transactional, tenant, authentication, document or payroll acceptance tests."};
}
module.exports={captureInventory,compareInventories,criticalTables};
if(require.main===module){
 try{
  const [sourcePath,targetPath]=process.argv.slice(2);
  if(!sourcePath||!targetPath)throw Error("SOURCE_TARGET_JSON_REQUIRED");
  const outcome=compareInventories(
   JSON.parse(fs.readFileSync(sourcePath,"utf8")),
   JSON.parse(fs.readFileSync(targetPath,"utf8"))
  );
  console.log(JSON.stringify(outcome,null,2));
  if(outcome.status!=="COUNTS_AND_DEFINITIONS_MATCH")process.exitCode=2;
 }catch{
  console.error("ZERMATT_RECONCILIATION_BLOCKED");
  process.exitCode=2;
 }
}
