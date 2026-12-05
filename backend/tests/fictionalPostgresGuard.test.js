"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { requireLoopbackTestDatabase } = require("./fictionalPostgresGuard.cjs");

test("physical integration tests only accept their named loopback fixture", () => {
  const expected = "chris_auth_test";
  const prefix = "postgresql://fixture:fixture@";
  assert.equal(requireLoopbackTestDatabase(prefix + "127.0.0.1:55489/" + expected + "?sslmode=disable", expected).hostname, "127.0.0.1");
  for (const uri of [
    prefix + "db.example.invalid/" + expected,
    prefix + "127.0.0.1/chris",
    prefix + "127.0.0.1/" + expected + "?host=db.example.invalid",
    prefix + "127.0.0.1/" + expected + "?options=override",
  ]) assert.throws(() => requireLoopbackTestDatabase(uri, expected), /FICTIONAL_DATABASE_SCOPE/);
  assert.throws(() => requireLoopbackTestDatabase(undefined, expected), /FICTIONAL_DATABASE_URL_REQUIRED/);
});
