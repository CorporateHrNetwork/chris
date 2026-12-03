"use strict";

function requireLoopbackTestDatabase(connectionString, database) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("CHRIS_FICTIONAL_DATABASE_URL_REQUIRED");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      url.hostname !== "127.0.0.1" || url.pathname !== "/" + database ||
      [...url.searchParams.keys()].some(key => key !== "sslmode") ||
      (url.searchParams.has("sslmode") && url.searchParams.get("sslmode") !== "disable") ||
      url.hash) {
    throw new Error("CHRIS_FICTIONAL_DATABASE_SCOPE_REQUIRED");
  }
  return url;
}

module.exports = { requireLoopbackTestDatabase };
