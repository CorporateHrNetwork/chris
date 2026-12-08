"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createHash } = require("node:crypto");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { captureInventory } = require("../../tools/zermatt-migration/databaseInventory.cjs");
const { compareSnapshotEvidence, verifiedEvidence } = require("../../tools/zermatt-migration/verifySnapshotReconciliation.cjs");

const archive = "a".repeat(64);
const tableNames = ["organizations", "users", "employees", "payroll_runs", "payroll_run_lines"].map(name => "public." + name);
function evidence(label) {
  return {
    scope: "ZERMATT_RECONCILIATION", archiveSha256: archive,
    inventory: {
      schemaVersion: 1, label, versionMajor: 17, indexesCount: 5,
      indexesSha256: "b".repeat(64), invalidIndexes: 0,
      constraintsCount: 2, constraintsSha256: "b".repeat(64),
      functionsCount: 1, functionsSha256: "b".repeat(64),
      triggersCount: 0, triggersSha256: "b".repeat(64),
      tableCounts: tableNames.map(table => ({ table, rows: "2" })),
    },
    criticalRecordDigests: Object.fromEntries(tableNames.map(table => [table, "c".repeat(64)])),
  };
}

test("snapshot gate checks critical records and index health independently of counts", () => {
  const source = evidence("source");
  const target = evidence("target");
  assert.equal(compareSnapshotEvidence(source, target).status, "SNAPSHOT_INVENTORIES_MATCH");
  target.criticalRecordDigests["public.employees"] = "d".repeat(64);
  target.inventory.invalidIndexes = 1;
  assert.deepEqual(compareSnapshotEvidence(source, target).issues, [
    "CRITICAL_RECORD_DIGEST_MISMATCH:public.employees", "INVALID_INDEXES",
  ]);
});

test("only independently hashed evidence for the exact archive is accepted", t => {
  const directory = mkdtempSync(path.join(tmpdir(), "cca-snapshot-evidence-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, "evidence.json");
  const content = JSON.stringify(evidence("source"));
  writeFileSync(filename, content);
  const hash = createHash("sha256").update(content).digest("hex");
  assert.equal(verifiedEvidence(filename, hash, archive).inventory.label, "source");
  assert.throws(() => verifiedEvidence(filename, archive, archive), /EVIDENCE_HASH_MISMATCH/);
  assert.throws(() => verifiedEvidence(filename, hash, hash), /ARCHIVE_BINDING_MISMATCH/);
});

test("source capture imports a validated export snapshot before reads", async () => {
  const commands = [];
  const client = { async query(sql) {
    commands.push(sql);
    return { rows: sql.startsWith("SELECT current_setting") ? [{ version_num: 170000 }] : [] };
  }};
  await captureInventory(client, { label: "source", exportedSnapshot: "00000003-0000001A-1" });
  assert.equal(commands[1], "SET TRANSACTION SNAPSHOT '00000003-0000001A-1'");
  await assert.rejects(captureInventory(client, { label: "source", exportedSnapshot: "bad snapshot" }), /SNAPSHOT_INVALID/);
});
