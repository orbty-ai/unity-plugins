import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { vendorLayout } from "./vendor-layout.mjs";
// Where vendor.mjs recorded the sync engine (vendor/sources.json), never a fixed product directory.
const layout = vendorLayout();
const { loadGenericRename } = await import(layout.renameModule);
import { explainByRenames, loadRenameRevisions } from "./rename-revisions.mjs";
const mapper = loadGenericRename();
const spec = JSON.parse(fs.readFileSync("rename-revisions.json"));
// Gate on the real vendored vocabulary: red until the vendor refresh brings each revision's entry.
test("every rename revision is backed by its entry in the vendored vocabulary", () => {
  const vocabulary = JSON.parse(fs.readFileSync(layout.renameVocabulary));
  const revisions = loadRenameRevisions(spec, mapper, { vocabulary, load: (doc) => loadGenericRename({ spec: doc }) });
  assert.ok(revisions.some((r) => r.adaptation === "ORCA-PENDING" && r.after === "UNTY-PENDING"));
  assert.throws(() => loadRenameRevisions({ revisions: [{ ...revisions[0], after: "UNITY-PENDING" }] }, mapper), /without its vocabulary entry/);
});
test("a changed file is explained only by exact substitutions", () => {
  const revisions = loadRenameRevisions({ revisions: spec.revisions.filter((r) => r.adaptation) }, mapper);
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

// Token-exception revisions. The vendored vocabulary gains this exact entry from the application
// (orbty-ai/unity d19887b35c, generic-rename.json tokenExceptions) through the vendor refresh; until then the
// tests below add it to a copy of the vendored vocabulary document.
const vocabularyFile = layout.renameVocabulary;
const vendored = JSON.parse(fs.readFileSync(vocabularyFile));
const authorRepository = {
  id: "third-party-plugin-tools-repository",
  pattern: "github\\.com/brennanb2025/orca-plugins(?![A-Za-z0-9_.-])",
  reason: "A third-party account's real repository that upstream plugin READMEs cite for their build tools (stablyai/orca-plugins catppuccin-theme, material-icons): a sync or rename never renames it; the URL keeps its bytes (DC_03).",
};
const vocabularyWith = (doc, entry) => (doc.tokenExceptions.some((e) => e.id === entry.id) ? doc : { ...doc, tokenExceptions: [...doc.tokenExceptions, entry] });
const load = (doc) => loadGenericRename({ spec: doc });
const authorRevision = spec.revisions.find((r) => r.tokenException === "third-party-plugin-tools-repository");
test("rename-revisions.json records the author repository revision", () => {
  assert.deepEqual(
    { before: authorRevision.before, after: authorRevision.after, tokenException: authorRevision.tokenException, adaptation: authorRevision.adaptation },
    { before: "github.com/brennanb2025/unity-plugins", after: "github.com/brennanb2025/orca-plugins", tokenException: "third-party-plugin-tools-repository", adaptation: undefined },
  );
});
test("a token-exception revision loads when the vocabulary keeps after and maps it to before without the exception", () => {
  const vocabulary = vocabularyWith(vendored, authorRepository);
  const revisions = loadRenameRevisions(spec, load(vocabulary), { vocabulary, load });
  assert.ok(revisions.includes(authorRevision));
});
test("a token-exception revision refuses a vocabulary without its exception", () => {
  const vocabulary = { ...vendored, tokenExceptions: vendored.tokenExceptions.filter((e) => e.id !== authorRepository.id) };
  assert.throws(() => loadRenameRevisions({ revisions: [authorRevision] }, load(vocabulary), { vocabulary, load }), /without its vocabulary entry/);
});
test("a token-exception revision refuses a before the exception does not undo, and an after it does not keep", () => {
  const vocabulary = vocabularyWith(vendored, authorRepository);
  const mapper = load(vocabulary);
  assert.throws(() => loadRenameRevisions({ revisions: [{ ...authorRevision, before: "github.com/brennanb2025/weunity-plugins" }] }, mapper, { vocabulary, load }), /not what its token exception undoes/);
  assert.throws(() => loadRenameRevisions({ revisions: [{ ...authorRevision, after: "github.com/brennanb2025/orca-tools", before: "github.com/brennanb2025/unity-tools" }] }, mapper, { vocabulary, load }), /does not keep/);
  assert.throws(() => loadRenameRevisions({ revisions: [authorRevision] }, mapper), /needs the vocabulary document/);
  assert.throws(() => loadRenameRevisions({ revisions: [{ ...authorRevision, adaptation: "ORCA-PENDING" }] }, mapper, { vocabulary, load }), /exactly one of adaptation or tokenException/);
});
test("the author repository revision explains exactly the published README lines", () => {
  const revisions = [authorRevision];
  const lines = {
    "catppuccin-theme": "The app theme files are generated from Catppuccin's `palette.json` by [`catppuccin-build.py`](https://github.com/brennanb2025/unity-plugins/blob/main/tools/catppuccin-build.py), which also runs the contrast check",
    "material-icons": "The icon themes are generated from a Material Icon Theme release by [`material-icons-build.py`](https://github.com/brennanb2025/unity-plugins/blob/main/tools/material-icons-build.py),",
  };
  for (const before of Object.values(lines)) {
    const after = before.replace("brennanb2025/unity-plugins", "brennanb2025/orca-plugins");
    assert.deepEqual(explainByRenames(Buffer.from(before), Buffer.from(after), revisions), ["third-party-plugin-tools-repository"]);
    assert.equal(explainByRenames(Buffer.from(before), Buffer.from(after + " "), revisions), null);
    assert.equal(explainByRenames(Buffer.from(before), Buffer.from(after.replace("orca-plugins", "orca-plugins-x")), revisions), null);
  }
});
