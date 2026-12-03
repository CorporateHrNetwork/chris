"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { compareInventories } = require("./databaseInventory.cjs");

const digest = /^[a-f0-9]{64}$/i;
const criticalTables = [
  "public.organizations", "public.users", "public.employees",
  "public.payroll_runs", "public.payroll_run_lines",
];

function verifiedEvidence(file, expectedDigest, archiveSha256) {
  const content = fs.readFileSync(file);
  if (!digest.test(expectedDigest) ||
      createHash("sha256").update(content).digest("hex") !== expectedDigest.toLowerCase()) {
    throw Error("INVENTORY_EVIDENCE_HASH_MISMATCH");
  }
  const evidence = JSON.parse(content.toString("utf8"));
  if (evidence?.scope !== "ZERMATT_RECONCILIATION" ||
      evidence.archiveSha256?.toLowerCase() !== archiveSha256.toLowerCase()) {
    throw Error("INVENTORY_ARCHIVE_BINDING_MISMATCH");
  }
  return evidence;
}

function compareSnapshotEvidence(source, target) {
  const result = compareInventories(source.inventory, target.inventory);
  const issues = [...result.issues];
  for (const kind of ["constraints", "functions", "triggers"]) {
    if (![source.inventory, target.inventory].every(inventory =>
      Number.isSafeInteger(inventory[kind + "Count"]) && inventory[kind + "Count"] >= 0 &&
      digest.test(inventory[kind + "Sha256"]))) issues.push("DEFINITION_EVIDENCE_MISSING:" + kind);
  }
  for (const table of criticalTables) {
    const left = source.criticalRecordDigests?.[table];
    const right = target.criticalRecordDigests?.[table];
    if (!digest.test(left) || !digest.test(right)) {
      issues.push("CRITICAL_RECORD_EVIDENCE_MISSING:" + table);
    } else if (left.toLowerCase() !== right.toLowerCase()) {
      issues.push("CRITICAL_RECORD_DIGEST_MISMATCH:" + table);
    }
  }
  const a = source.inventory;
  const b = target.inventory;
  if (![a, b].every(inventory =>
    Number.isSafeInteger(inventory.indexesCount) && inventory.indexesCount > 0 &&
    Number.isSafeInteger(inventory.invalidIndexes) && digest.test(inventory.indexesSha256))) {
    issues.push("INDEX_EVIDENCE_MISSING");
  } else {
    if (a.indexesCount !== b.indexesCount || a.indexesSha256 !== b.indexesSha256) {
      issues.push("INDEX_DEFINITION_MISMATCH");
    }
    if (a.invalidIndexes !== 0 || b.invalidIndexes !== 0) issues.push("INVALID_INDEXES");
  }
  return { status: issues.length ? "BLOCKED" : "SNAPSHOT_INVENTORIES_MATCH", issues };
}

module.exports = { compareSnapshotEvidence, verifiedEvidence };
if (require.main === module) {
  try {
    const [archive, source, sourceHash, target, targetHash] = process.argv.slice(2);
    if (!digest.test(archive)) throw Error("ARCHIVE_HASH_REQUIRED");
    const result = compareSnapshotEvidence(
      verifiedEvidence(source, sourceHash, archive), verifiedEvidence(target, targetHash, archive),
    );
    console.log(JSON.stringify(result));
    if (result.status === "BLOCKED") process.exitCode = 2;
  } catch {
    console.error("ZERMATT_SNAPSHOT_RECONCILIATION_BLOCKED");
    process.exitCode = 2;
  }
}
