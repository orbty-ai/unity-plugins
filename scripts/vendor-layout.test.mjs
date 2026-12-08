import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { vendorLayout } from "./vendor-layout.mjs";
import { names } from "./identity.mjs";

const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const vendor = path.join(repo, "vendor");
const dirUrl = (dir) => pathToFileURL(dir + path.sep);

test("current vendor: layout equals the paths this mirror's identity used to derive", () => {
  const layout = vendorLayout();
  assert.equal(layout.syncDirectory, names.appSyncDirectory);
  assert.equal(layout.productIdentity, names.appProductIdentity);
  assert.equal(layout.renameModule.href, new URL("../" + names.vendorRename, import.meta.url).href);
  assert.ok(fs.existsSync(layout.renameVocabulary) && fs.existsSync(layout.productIdentityFile));
});

test("renamed vendor: sync engine and product identity found where vendor.mjs recorded them", async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "vendor-layout-"));
  try {
    const sync = names.appSyncDirectory.split("/")[1];
    const product = names.appProductIdentity.split("/")[2];
    const spec = JSON.parse(fs.readFileSync(path.join(vendor, "sources.json"), "utf8"));
    const move = (rel) =>
      rel.replace(`scripts/${sync}/upstream-sync/`, "scripts/lumen/upstream-sync/").replace(`src/shared/${product}/branding/`, "src/shared/cedro/branding/");
    const files = {};
    for (const rel of Object.keys(spec.files)) {
      let bytes = fs.readFileSync(path.join(vendor, rel));
      // A renamed app carries a vocabulary that names its moved product identity (app data, not mirror code).
      if (rel.endsWith("port/generic-rename.json")) {
        const vocabulary = JSON.parse(bytes);
        vocabulary.identity = move(vocabulary.identity);
        bytes = Buffer.from(JSON.stringify(vocabulary, null, 2) + "\n");
      }
      fs.mkdirSync(path.dirname(path.join(temp, move(rel))), { recursive: true });
      fs.writeFileSync(path.join(temp, move(rel)), bytes);
      files[move(rel)] = createHash("sha256").update(bytes).digest("hex");
    }
    fs.writeFileSync(path.join(temp, "sources.json"), JSON.stringify({ ...spec, files }));
    const layout = vendorLayout(dirUrl(temp));
    assert.equal(layout.syncDirectory, "scripts/lumen/upstream-sync/");
    assert.equal(layout.productIdentity, "src/shared/cedro/branding/product-identity.json");
    assert.ok(fs.existsSync(layout.renameVocabulary) && fs.existsSync(layout.productIdentityFile));
    // The relocated engine loads from there, as sync.mjs, pending-release-pr.mjs and review-evidence.mjs do.
    const { loadGenericRename, textOf } = await import(layout.renameModule);
    const mapper = loadGenericRename();
    assert.equal(typeof mapper, "object");
    assert.equal(JSON.parse(fs.readFileSync(layout.productIdentityFile, "utf8")).name, JSON.parse(fs.readFileSync(vendorLayout().productIdentityFile, "utf8")).name);
    assert.equal(typeof textOf, "function");
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("refuses a vendor record with a missing or ambiguous location", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "vendor-layout-"));
  try {
    const at = (files) => {
      fs.writeFileSync(path.join(temp, "sources.json"), JSON.stringify({ files: Object.fromEntries(files.map((f) => [f, "0"])) }));
      return () => vendorLayout(dirUrl(temp));
    };
    const rename = (d) => `scripts/${d}/upstream-sync/port/generic-rename.mjs`;
    const identity = (d) => `src/shared/${d}/branding/product-identity.json`;
    assert.throws(at([identity("cedro")]), /sync engine needs exactly one .* found 0/);
    assert.throws(at([rename("cedro"), rename("lumen"), identity("cedro")]), /sync engine needs exactly one .* found 2/);
    assert.throws(at([rename("cedro")]), /product identity needs exactly one .* found 0/);
    assert.throws(at([rename("a/b"), identity("cedro")]), /sync engine .* found 0/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("AGNOSTIC: no script locates vendored app files through the mirror identity root", () => {
  const derived = /\b(?:vendorRename|appSyncDirectory|appProductIdentity)\b/;
  const offenders = fs
    .readdirSync(path.join(repo, "scripts"))
    .filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs") && f !== "identity.mjs")
    .filter((f) => derived.test(fs.readFileSync(path.join(repo, "scripts", f), "utf8")));
  assert.deepEqual(offenders, []);
  // Nor a fixed vendored app directory, tests included (identity.test.mjs pins the identity's own values).
  const literal = /vendor\/(?:scripts\/[^/"'`$]+\/upstream-sync|src\/shared\/[^/"'`$]+\/branding)\//;
  const fixed = fs
    .readdirSync(path.join(repo, "scripts"))
    .filter((f) => f.endsWith(".mjs") && f !== "identity.mjs" && f !== "identity.test.mjs")
    .filter((f) => literal.test(fs.readFileSync(path.join(repo, "scripts", f), "utf8")));
  assert.deepEqual(fixed, []);
});
