"use strict";

// Validate an isolated restored uploads tree against trusted snapshot evidence.
// Only categorical outcomes and counts leave the recovery host.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const digestPattern = /^[a-fA-F0-9]{64}$/;
const documentRoots = new Set(["onboarding-documents", "exit-documents"]);

async function verifyDocumentRecovery({ root, manifest, manifestSha256, expectedSnapshotId }) {
  if (!Buffer.isBuffer(manifest) || !digestPattern.test(manifestSha256) ||
      crypto.createHash("sha256").update(manifest).digest("hex") !== manifestSha256.toLowerCase()) {
    throw new Error("MANIFEST_SHA256_MISMATCH");
  }
  const evidence = JSON.parse(manifest.toString("utf8"));
  if (evidence?.schemaVersion !== 1 || typeof evidence.snapshotId !== "string" ||
      evidence.snapshotId.trim() === "" || !Array.isArray(evidence.files) || !evidence.files.length) {
    throw new Error("DOCUMENT_MANIFEST_INVALID");
  }
  if (expectedSnapshotId !== undefined && evidence.snapshotId !== expectedSnapshotId) {
    throw new Error("DOCUMENT_SNAPSHOT_MISMATCH");
  }
  if (!path.isAbsolute(root) || fs.lstatSync(root).isSymbolicLink() ||
      !fs.lstatSync(root).isDirectory()) {
    throw new Error("RECOVERY_DIRECTORY_INVALID");
  }
  const recoveryRoot = fs.realpathSync(root);
  const seen = new Set();
  const issues = { missing: 0, unsafe: 0, mismatched: 0 };
  for (const entry of evidence.files) {
    if (typeof entry?.path !== "string" || !digestPattern.test(entry.sha256) ||
        !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) {
      throw new Error("DOCUMENT_MANIFEST_INVALID");
    }
    const parts = entry.path.split("/");
    const key = entry.path.toLowerCase();
    if (parts.length < 2 || !documentRoots.has(parts[0]) || seen.has(key) ||
        parts.some(part => !part || part === "." || part === ".." || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) || /[\\:]/.test(part) || [...part].some(character => character.charCodeAt(0) < 32))) {
      throw new Error("DOCUMENT_MANIFEST_PATH_INVALID");
    }
    seen.add(key);
    let resolved = recoveryRoot;
    try {
      for (const part of parts) {
        resolved = path.join(resolved, part);
        if (fs.lstatSync(resolved).isSymbolicLink()) {
          resolved = null;
          break;
        }
      }
      if (!resolved || !fs.lstatSync(resolved).isFile()) {
        issues.unsafe++;
        continue;
      }
      const hash = crypto.createHash("sha256");
      let bytes = 0;
      for await (const chunk of fs.createReadStream(resolved)) {
        hash.update(chunk);
        bytes += chunk.length;
      }
      if (bytes !== entry.bytes || hash.digest("hex") !== entry.sha256.toLowerCase()) {
        issues.mismatched++;
      }
    } catch (error) {
      if (error.code === "ENOENT") issues.missing++;
      else throw error;
    }
  }
  const failed = issues.missing + issues.unsafe + issues.mismatched;
  return { status: failed ? "BLOCKED" : "MATCHED", expected: seen.size, matched: seen.size - failed, issues };
}

module.exports = { verifyDocumentRecovery };
if (require.main === module) {
  Promise.resolve().then(async () => {
    const [root, manifestFile, manifestSha256, expectedSnapshotId] = process.argv.slice(2);
    const result = await verifyDocumentRecovery({
      root, manifest: fs.readFileSync(manifestFile), manifestSha256, expectedSnapshotId,
    });
    console.log(JSON.stringify(result));
    if (result.status !== "MATCHED") process.exitCode = 2;
  }).catch(() => {
    console.error("DOCUMENT_RECOVERY_VERIFICATION_BLOCKED");
    process.exitCode = 2;
  });
}
