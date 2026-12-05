import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applySourcePatches, compareSourceVersions, explainRevisionFile, loadPatches, patchesFor, patchHash, requirePatchedBuilds, verifyPatchedOutputs,
} from "./plugin-patches.mjs";

const patch = (over = {}) => ({
  id: "fixture-patch", plugin: "orbty-ai.unity-fixture", fromVersion: "2.0.0", reason: "r", notice: "n",
  edits: [{ file: "src/a.css", find: ".x { display: none; }", replace: ".x { visibility: hidden; }" }],
  outputs: [{ file: "out/index.html", find: ".x{display:none}", replace: ".x{visibility:hidden}" }],
  ...over,
});
const tree = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "patch-"));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
};

test("the reviewed patch set loads and every anchor matches the release it was made for", () => {
  const patches = loadPatches(JSON.parse(fs.readFileSync("plugin-patches.json", "utf8")));
  assert.deepEqual(patches.map((p) => p.id).sort(), ["image-markup-toolbar-no-reflow", "sqlite-browser-narrow-layout"]);
  assert.throws(() => loadPatches({ patches: [patch(), patch()] }), /duplicate/);
  assert.throws(() => loadPatches({ patches: [patch({ edits: [{ file: "../x", find: "a", replace: "b" }] })] }), /unsafe/);
  assert.throws(() => loadPatches({ patches: [patch({ retired: { fromVersion: "2.1.0" } })] }), /reason/);
});

test("a patch applies from its version on, all or nothing, and records hashes", () => {
  const p = patch();
  assert.equal(patchesFor([p], "orbty-ai.unity-fixture", "1.9.9").apply.length, 0);
  assert.equal(patchesFor([p], "orbty-ai.unity-other", "2.0.0").apply.length, 0);
  const dir = tree({ "src/a.css": "a\n.x { display: none; }\nb\n" });
  const [record] = applySourcePatches(dir, patchesFor([p], "orbty-ai.unity-fixture", "2.0.1").apply);
  assert.equal(fs.readFileSync(path.join(dir, "src/a.css"), "utf8"), "a\n.x { visibility: hidden; }\nb\n");
  assert.equal(record.id, "fixture-patch");
  assert.equal(record.hash, patchHash(p));
  assert.notEqual(record.edits[0].before, record.edits[0].after);
});

test("a drifted target is refused, and nothing is half-applied", () => {
  const two = patch({
    edits: [
      { file: "src/a.css", find: ".x { display: none; }", replace: ".x { visibility: hidden; }" },
      { file: "src/b.css", find: ".y { a: 1; }", replace: ".y { a: 2; }" },
    ],
  });
  const dir = tree({ "src/a.css": ".x { display: none; }\n", "src/b.css": ".y { a: 9; }\n" });
  assert.throws(() => applySourcePatches(dir, [two]), /PATCH_DRIFTED fixture-patch: src\/b.css anchor found 0 times/);
  assert.equal(fs.readFileSync(path.join(dir, "src/a.css"), "utf8"), ".x { display: none; }\n", "first edit not written");
  const twice = tree({ "src/a.css": ".x { display: none; }\n.x { display: none; }\n" });
  assert.throws(() => applySourcePatches(twice, [patch()]), /found 2 times/);
  assert.throws(() => applySourcePatches(tree({}), [patch()]), /missing/);
});

test("upstream shipping the fix is reported for explicit retirement, never patched twice", () => {
  const dir = tree({ "src/a.css": ".x { visibility: hidden; }\n" });
  assert.throws(() => applySourcePatches(dir, [patch()]), /PATCH_UPSTREAM_FIXED fixture-patch/);
  const marked = tree({ "src/a.css": ".x { display: none; }\n@media (max-width: 1px) {}\n" });
  assert.throws(() => applySourcePatches(marked, [patch({ fixedWhen: ["@media (max-width"] })]), /PATCH_UPSTREAM_FIXED/);
  // Retired from 2.1.0: later releases are left as upstream ships them, earlier ones keep the patch.
  const retired = patch({ retired: { fromVersion: "2.1.0", reason: "fixed upstream in 2.1.0" } });
  assert.deepEqual(patchesFor([retired], "orbty-ai.unity-fixture", "2.1.0"), { apply: [], retired: [retired] });
  assert.deepEqual(patchesFor([retired], "orbty-ai.unity-fixture", "2.0.5").apply, [retired]);
  assert.ok(compareSourceVersions("2.10.0", "2.9.9") > 0);
});

test("a rebuilt output must show the patched form; a fallback bundle is refused", () => {
  const p = patch();
  const records = [{ id: p.id, hash: patchHash(p), edits: [] }];
  assert.throws(() => verifyPatchedOutputs(tree({ "out/index.html": "<style>.x{display:none}</style>" }), [p], records), /PATCH_NOT_REBUILT/);
  verifyPatchedOutputs(tree({ "out/index.html": "<style>.x{visibility:hidden}</style>" }), [p], records);
  assert.equal(records[0].outputs[0].file, "out/index.html");
  // An insertion keeps its anchor inside the patched form.
  const insert = patch({ outputs: [{ file: "o.css", find: "#a{}", replace: "#a{}@media{}" }] });
  verifyPatchedOutputs(tree({ "o.css": "#a{}@media{}" }), [insert], [{ id: insert.id }]);
  assert.throws(() => verifyPatchedOutputs(tree({ "o.css": "#a{}" }), [insert], [{ id: insert.id }]), /PATCH_NOT_REBUILT/);
});

test("the review gate explains a revision file only by recorded renames and patches, exactly", () => {
  const renames = [{ id: "r", before: "UNITY-PENDING", after: "UNTY-PENDING" }];
  const p = patch();
  const before = Buffer.from('S("UNITY-PENDING\\0");<style>.x{display:none}</style>');
  const after = Buffer.from('S("UNTY-PENDING\\0");<style>.x{visibility:hidden}</style>');
  assert.deepEqual(explainRevisionFile(before, after, "out/index.html", renames, [p]), ["r", "fixture-patch"]);
  assert.equal(explainRevisionFile(before, after, "out/index.html", renames, []), null, "patch not recorded");
  assert.equal(explainRevisionFile(before, Buffer.concat([after, Buffer.from(" ")]), "out/index.html", renames, [p]), null);
  assert.equal(explainRevisionFile(before, after, "other.html", renames, [p]), null);
});

test("patch definitions cannot omit outputs or target legal files and symlinks", () => {
  for (const file of ["LICENSE", "NOTICE.txt", "../outside", "/tmp/outside"]) {
    assert.throws(() => loadPatches({patches:[patch({edits:[{file,find:"a",replace:"b"}]})]}), /unsafe/);
  }
  assert.throws(() => loadPatches({patches:[patch({outputs:[]})]}), /needs outputs/);
  const outside = tree({"a.css":".x { display: none; }"});
  const dir = tree({});
  fs.symlinkSync(outside, path.join(dir, "src"));
  assert.throws(() => applySourcePatches(dir,[patch()]), /symlink/);
  assert.equal(fs.readFileSync(path.join(outside,"a.css"),"utf8"),".x { display: none; }");
});

test("patched plugin requires a successful build, and bundle-only anchors do not count", () => {
 assert.throws(() => requirePatchedBuilds([patch()], []), /PATCH_NOT_REBUILT/);
 assert.throws(() => requirePatchedBuilds([patch()], [{mode:"FALLBACK"}]), /PATCH_NOT_REBUILT/);
 assert.doesNotThrow(() => requirePatchedBuilds([patch()], [{mode:"REBUILT_REPRODUCIBLE"}]));
 const dir = tree({"src/a.css":"drifted","out/index.html":".x { display: none; }"});
 assert.throws(() => applySourcePatches(dir,[patch()]), /PATCH_DRIFTED/);
});

test("unrelated upstream media queries do not falsely retire the SQLite patch", () => {
 const p = loadPatches(JSON.parse(fs.readFileSync("plugin-patches.json","utf8"))).find(p => p.id === "sqlite-browser-narrow-layout");
 const e = p.edits[0];
 const dir = tree({[e.file]: e.find + "@media (max-width: 1px) { .unrelated { color: red; } }"});
 assert.equal(applySourcePatches(dir,[p]).length,1);
 assert.ok(fs.readFileSync(path.join(dir,e.file),"utf8").includes(e.replace));
});
