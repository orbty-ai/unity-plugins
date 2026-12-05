import fs from "node:fs";
import crypto from "node:crypto";
const records = JSON.parse(fs.readFileSync("vendor/sources.json", "utf8"));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
for (const [path, expected] of Object.entries(records.files)) {
  const local = "vendor/" + path;
  if (fs.existsSync(local) && sha(fs.readFileSync(local)) !== expected)
    throw Error("Vendored source changed: " + path);
}
for (const [path, expected] of [
  ["contracts.cjs", records.bundleHash],
  ["upstream-hash.cjs", records.upstreamHash],
]) {
  if (sha(fs.readFileSync("vendor/" + path)) !== expected)
    throw Error("Generated bundle changed: " + path);
}
console.log("Pinned vendor integrity verified; private-source drift requires vendor.mjs --check");
