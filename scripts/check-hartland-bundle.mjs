import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const excluded = /zermatt|beer\s+barn|zll000|zrt-logo/i;
const textAsset = /\.(?:js|css|html|json|svg|map)$/i;
const matches = [];
for (const file of await readdir("dist", { recursive: true, withFileTypes: true })) {
  if (!file.isFile()) continue;
  const path = join(file.parentPath, file.name);
  if (excluded.test(path) || (textAsset.test(file.name) && excluded.test(await readFile(path, "utf8")))) {
    matches.push(path);
  }
}
if (matches.length) throw new Error("Excluded tenant references found in Hartland build: " + matches.join(", "));
console.log("Hartland public bundle passed tenant reference check.");
