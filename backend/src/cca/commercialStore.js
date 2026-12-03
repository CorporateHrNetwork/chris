"use strict";

const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { serialize, deserialize } = require("node:v8");

const associatedData = Buffer.from("CRNETWORK-CCA-FICTIONAL-COMMERCIAL-V1");
const maxBytes = 2 * 1024 * 1024;
const validKey = key => typeof key === "string" && /^[0-9a-f]{64}$/i.test(key);

function openCommercialStore({ directory, keyHex }) {
  if (typeof directory !== "string" || !path.isAbsolute(directory) ||
      !validKey(keyHex)) {
    throw Error("CCA_COMMERCIAL_STORE_CONFIGURATION_REQUIRED");
  }
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const root = fs.lstatSync(directory);
  if (root.isSymbolicLink() || !root.isDirectory() ||
      (process.platform !== "win32" && (root.mode & 0o077) !== 0)) {
    throw Error("CCA_COMMERCIAL_STORE_PRIVATE_DIRECTORY_REQUIRED");
  }
  const filename = path.join(directory, "commercial.sqlite");
  try { fs.closeSync(fs.openSync(filename, "wx", 0o600)); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  const file = fs.lstatSync(filename);
  if (!file.isFile() || file.isSymbolicLink() ||
      (process.platform !== "win32" && (file.mode & 0o077) !== 0)) {
    throw Error("CCA_COMMERCIAL_STORE_PRIVATE_FILE_REQUIRED");
  }
  const key = Buffer.from(keyHex, "hex");
  const db = new DatabaseSync(filename);
  try {
    db.exec(`PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS fictional_state (
        id INTEGER PRIMARY KEY CHECK (id = 1), payload BLOB NOT NULL
      ) STRICT;`);
    const get = db.prepare("SELECT payload FROM fictional_state WHERE id=1");
    const put = db.prepare("INSERT INTO fictional_state VALUES(1, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload");
    function decode(payload) {
      if (!payload) return null;
      try {
        const data = Buffer.from(payload);
        if (data.length < 29 || data.length > maxBytes + 28) throw Error();
        const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
        decipher.setAAD(associatedData);
        decipher.setAuthTag(data.subarray(12, 28));
        return deserialize(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]));
      } catch {
        throw Error("CCA_COMMERCIAL_STORE_AUTHENTICATION_FAILED");
      }
    }
    function encode(state, encryptionKey = key) {
      const plain = serialize(state);
      if (plain.length > maxBytes) throw Error("CCA_COMMERCIAL_STORE_CAPACITY");
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
      cipher.setAAD(associatedData);
      const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
    }
    decode(get.get()?.payload);
    return Object.freeze({
      transact(write, operation) {
        db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
        try {
          const state = decode(get.get()?.payload);
          const { result, next } = operation(state);
          if (write) put.run(encode(next));
          db.exec("COMMIT");
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      rotateKey(nextKeyHex) {
        if (!validKey(nextKeyHex)) throw Error("CCA_COMMERCIAL_STORE_CONFIGURATION_REQUIRED");
        const nextKey = Buffer.from(nextKeyHex, "hex");
        try {
          db.exec("BEGIN IMMEDIATE");
          try {
            const state = decode(get.get()?.payload);
            if (state === null) throw Error("CCA_COMMERCIAL_STORE_EMPTY");
            put.run(encode(state, nextKey));
            db.exec("COMMIT");
            nextKey.copy(key);
          } catch (error) {
            db.exec("ROLLBACK");
            throw error;
          }
        } finally {
          nextKey.fill(0);
        }
      },
      backupTo({ directory: destination, keyHex: backupKeyHex }) {
        if (typeof destination !== "string" || !path.isAbsolute(destination) ||
            !validKey(backupKeyHex)) throw Error("CCA_COMMERCIAL_STORE_CONFIGURATION_REQUIRED");
        // A single SELECT reads a committed SQLite snapshot. The destination
        // is new and its payload is encrypted independently of the source.
        const state = decode(get.get()?.payload);
        if (state === null) throw Error("CCA_COMMERCIAL_STORE_EMPTY");
        fs.mkdirSync(destination, { mode: 0o700 });
        const backup = openCommercialStore({ directory: destination, keyHex: backupKeyHex });
        try {
          backup.transact(true, () => ({ next: state }));
          backup.transact(false, restored => {
            if (restored === null) throw Error("CCA_COMMERCIAL_STORE_BACKUP_EMPTY");
            return {};
          });
        } finally {
          backup.close();
        }
      },
      close() { db.close(); key.fill(0); },
    });
  } catch (error) {
    db.close();
    key.fill(0);
    throw error;
  }
}

module.exports = { openCommercialStore };
