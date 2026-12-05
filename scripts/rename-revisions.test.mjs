import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadGenericRename } from "../vendor/scripts/unity/upstream-sync/port/generic-rename.mjs";
import { explainByRenames, loadRenameRevisions } from "./rename-revisions.mjs";
const mapper = loadGenericRename();
const spec = JSON.parse(fs.readFileSync("rename-revisions.json"));
test("every rename revision is backed by a fixed-width vocabulary entry", () => {
  const revisions = loadRenameRevisions(spec, mapper);
  assert.ok(revisions.some((r) => r.adaptation === "ORCA-PENDING" && r.after === "UNTY-PENDING"));
  assert.throws(() => loadRenameRevisions({ revisions: [{ ...revisions[0], after: "UNITY-PENDING" }] }, mapper), /without its vocabulary entry/);
});
test("a changed file is explained only by exact substitutions", () => {
  const revisions = loadRenameRevisions(spec, mapper);
  const before = Buffer.from("x=S(\"UNITY-PENDING\\0\"),y=1");
  assert.deepEqual(explainByRenames(before, Buffer.from("x=S(\"UNTY-PENDING\\0\"),y=1"), revisions), ["fixed-width-pending-signature"]);
  assert.equal(explainByRenames(before, Buffer.from("x=S(\"UNTY-PENDING\\0\"),y=2"), revisions), null);
  assert.equal(explainByRenames(Buffer.from("y=1"), Buffer.from("y=2"), revisions), null);
});
test("the sync refuses a fixed-width identifier the mapping would widen", () => {
  assert.deepEqual(mapper.fixedWidthViolations("const P = ascii('ORCA-PENDING\\0')", "build/src/container.js"), []);
  assert.equal(mapper.mapText("const P = ascii('ORCA-PENDING\\0')", "build/src/container.js"), "const P = ascii('UNTY-PENDING\\0')");
  assert.equal(mapper.fixedWidthViolations("const Q = 'ORCA-OTHER\\0'", "build/src/container.js")[0].error, "width 11 -> 12 bytes");
});
