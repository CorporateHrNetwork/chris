"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { verifyDocumentRecovery } = require("../../tools/zermatt-migration/verifyDocumentRecovery.cjs");

const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const contents = Buffer.from("fictional document");
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cca-document-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, "onboarding-documents");
  fs.mkdirSync(folder);
  const file = path.join(folder, "test.txt");
  fs.writeFileSync(file, contents);
  const entry = { path: "onboarding-documents/test.txt", bytes: contents.length, sha256: digest(contents) };
  return { root, file, entry };
}
function options(root, files) {
  const manifest = Buffer.from(JSON.stringify({ schemaVersion: 1, snapshotId: "fictional", files }));
  return { root, manifest, manifestSha256: digest(manifest) };
}

test("confirms byte recovery and detects changed or missing documents", async t => {
  const { root, file, entry } = fixture(t);
  const input = { ...options(root, [entry]), expectedSnapshotId: "fictional" };
  assert.deepEqual(await verifyDocumentRecovery(input), {
    status: "MATCHED", expected: 1, matched: 1, issues: { missing: 0, unsafe: 0, mismatched: 0 },
  });
  fs.writeFileSync(file, Buffer.alloc(contents.length, 1));
  assert.equal((await verifyDocumentRecovery(input)).issues.mismatched, 1);
  fs.unlinkSync(file);
  assert.equal((await verifyDocumentRecovery(input)).issues.missing, 1);
});

test("rejects untrusted manifests, traversal, and a symlinked file", async t => {
  const { root, file, entry } = fixture(t);
  await assert.rejects(verifyDocumentRecovery({
    ...options(root, [entry]), expectedSnapshotId: "different-snapshot",
  }), /DOCUMENT_SNAPSHOT_MISMATCH/);
  await assert.rejects(verifyDocumentRecovery({ ...options(root, [entry]), manifestSha256: "0".repeat(64) }), /MANIFEST_SHA256_MISMATCH/);
  await assert.rejects(verifyDocumentRecovery(options(root, [{ ...entry, path: "onboarding-documents/../test.txt" }])), /DOCUMENT_MANIFEST_PATH_INVALID/);
  if (process.platform !== "win32") {
    const other = path.join(root, "other.txt");
    fs.renameSync(file, other);
    fs.symlinkSync(other, file);
    assert.equal((await verifyDocumentRecovery(options(root, [entry]))).issues.unsafe, 1);
  }
});
