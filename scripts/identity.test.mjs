import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadMirrorNames, mirrorNames, names, upstreamHashSource } from "./identity.mjs";
import { mirrorVersion } from "./mirror-version.mjs";
import { vendorLayout } from "./vendor-layout.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.join(here, "..");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const preset = read(path.join(root, "mirror-identity.json"));
const fixture = (name) => read(path.join(here, "identity-fixtures", name + ".json"));
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Every word that names an identity or an organisation of a document.
function brandTokens(document) {
  const identities = [...document.originIdentities, document.destinationIdentity];
  const words = identities.flatMap((i) => [i.visibleName, i.identifierRoot, i.internalName]);
  const b = document.bindings;
  for (const repo of [b.repository, b.upstreamRepository, b.appRepository]) words.push(repo.split("/")[0]);
  words.push(b.owner, ...b.artworkHolder.split(/[\s/]+/).filter((w) => w.length > 2));
  return [...new Set(words.map((w) => w.toLowerCase()))];
}
const tokenPattern = (tokens) =>
  new RegExp(`(?<![A-Za-z0-9])(?:${tokens.map(escape).join("|")})(?![A-Za-z0-9])`, "i");

// Every derived string, bindings excluded (bindings are the input, not the derivation).
function derivedStrings(n) {
  const out = [];
  for (const [key, value] of Object.entries(n)) {
    if (key === "bindings") continue;
    if (typeof value === "string") out.push(value);
    else if (typeof value === "function") out.push(value("purpose"));
    else if (value instanceof RegExp) out.push(value.source);
    else if (value && typeof value === "object") out.push(...Object.values(value).filter((v) => typeof v === "string"));
  }
  return out;
}

test("AGNOSTIC: no mirror script names a product, an organisation or an attribution", () => {
  const pattern = tokenPattern(brandTokens(preset));
  const offenders = [];
  for (const file of fs.readdirSync(here).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))) {
    fs.readFileSync(path.join(here, file), "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (pattern.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
  }
  assert.deepEqual(offenders, []);
});

test("SCOPE: no script that imports the identity redeclares its binding (a shadowed name silently reads an array)", () => {
  for (const file of fs.readdirSync(here).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))) {
    const text = fs.readFileSync(path.join(here, file), "utf8");
    const imported = /import \{\s*names as (\w+)/.exec(text)?.[1];
    if (!imported) continue;
    assert.ok(!new RegExp(`(?:const|let|var)\\s+${imported}\\b|\\(\\s*${imported}\\s*\\)\\s*=>|\\b${imported}\\s*=>|function\\s*\\w*\\s*\\([^)]*\\b${imported}\\s*[,)=]`).test(text), file + " redeclares " + imported);
  }
});

test("PRESET: the current identities give exactly the names the scripts used as literals", () => {
  const n = loadMirrorNames();
  const expected = {
    manifest: "unity-plugin.json",
    originManifest: "orca-plugin.json",
    catalog: "unity-catalog.json",
    originCatalog: "orca-catalog.json",
    marketplace: "unity-marketplace.json",
    treeFormat: "unity-plugin-tree-v1",
    originTreeFormat: "orca-plugin-tree-v1",
    versionLabel: "unity",
    revisionPolicy: "next-patch-unity",
    modificationsNotice: "UNITY_MODIFICATIONS_NOTICE.txt",
    additionalLicenses: "UNITY_ADDITIONAL_LICENSES.txt",
    bundleMeta: ".unity-bundle-meta.json",
    appSyncDirectory: "scripts/unity/upstream-sync/",
    appProductIdentity: "src/shared/unity/branding/product-identity.json",
    appCheckoutDefault: "../unity-plugin-sync",
    vendorRename: "vendor/scripts/unity/upstream-sync/port/generic-rename.mjs",
    sourceCondition: "unity-source",
    pluginIdPrefix: "orbty-ai.unity-",
    owner: "orbty-ai",
    repository: "orbty-ai/unity-plugins",
    upstreamRepository: "stablyai/orca-plugins",
    appRepository: "orbty-ai/unity",
  };
  for (const [key, value] of Object.entries(expected)) assert.equal(n[key], value, key);
  assert.equal(n.destination.stateDirectory, ".weunity");
  assert.equal(n.origin.stateDirectory, ".orca");
  assert.equal(n.destination.visibleName + " Official Plugins", "Unity Official Plugins");
  assert.equal(n.destination.upper + "_APP_ICON", "UNITY_APP_ICON");
  assert.equal(n.destination.upper + "_RENDER_OR_CAPTURE", "UNITY_RENDER_OR_CAPTURE");
  assert.equal(n.destination.upper + "_SYNC_FIXTURE_UPSTREAM", "UNITY_SYNC_FIXTURE_UPSTREAM");
  assert.equal(n.temp("plugin-sync"), "unity-plugin-sync-");
  assert.equal(n.temp("build"), "unity-build-");
  assert.equal(n.bindings.upstreamRevocations, "https://orca.dev/plugins/kill-list.json");
  assert.equal(n.bindings.heavySlot, "/tmp/unity-heavy-slot");
  assert.equal(n.bindings.artworkHolder, "orbty-ai / ZENTEK");
  // The OCR residue checks answer like the earlier literal expressions on every probe.
  const probes = ["Orca", "orca-plugins", "ORCA", "orcas", "Torca", "my orca app", "Unity", "", "x orca", "orca_build", "porca9"];
  for (const probe of probes) {
    assert.equal(n.originWord.test(probe), /(?:^|[^a-z])orca(?=[^a-z]|$)/i.test(probe), probe);
    assert.equal(n.originSubstring.test(probe), /orca/i.test(probe), probe);
  }
  assert.equal(mirrorVersion("2.0.1", new Set(["2.0.2-unity.1"])), "2.0.2-unity.2");
});

test("PRESET: the destination agrees with the vendored product identity, the origin with the vendored vocabulary", () => {
  const product = read(vendorLayout(new URL("../vendor/", import.meta.url)).productIdentityFile);
  assert.equal(product.name, preset.destinationIdentity.productIdentity.name);
  assert.equal(product.stateDirectory, preset.destinationIdentity.productIdentity.stateDirectory);
  const vocabulary = read(vendorLayout(new URL("../vendor/", import.meta.url)).renameVocabulary);
  assert.equal(vocabulary.upstreamIdentity.name, preset.originIdentities[0].visibleName);
  assert.equal(vocabulary.upstreamIdentity.sourceRepo.split("/")[0], names.upstreamRepository.split("/")[0]);
});

test("PRESET: the upstream verifier source equals the earlier literal replacement, byte for byte", () => {
  const source = fs.readFileSync(path.join(root, "vendor/src/main/plugins/artifacts/plugin-content-hash.ts"), "utf8");
  const earlier = source.replaceAll("unity-plugin-tree-v1", "orca-plugin-tree-v1").replaceAll("'.weunity'", "'.orca'");
  assert.notEqual(earlier, source);
  assert.equal(upstreamHashSource(source, names), earlier);
});

for (const set of ["set-a", "set-b"]) {
  test(`FICTITIOUS ${set}: every derived name comes from that set and none from the current product`, () => {
    const document = fixture(set);
    const n = mirrorNames(document);
    const d = document.destinationIdentity.identifierRoot;
    const o = document.originIdentities[0].identifierRoot;
    const current = tokenPattern(brandTokens(preset));
    for (const value of derivedStrings(n)) assert.ok(!current.test(value), `${set} leaks a current name: ${value}`);
    assert.equal(n.manifest, `${d}-plugin.json`);
    assert.equal(n.originManifest, `${o}-plugin.json`);
    assert.equal(n.catalog, `${d}-catalog.json`);
    assert.equal(n.revisionPolicy, `next-patch-${d}`);
    assert.equal(n.modificationsNotice, `${d.toUpperCase()}_MODIFICATIONS_NOTICE.txt`);
    assert.equal(n.pluginIdPrefix, `example.${d}-`);
    assert.equal(n.destination.stateDirectory, document.destinationIdentity.productIdentity.stateDirectory);
    assert.equal(n.origin.stateDirectory, document.originIdentities[0].productIdentity.stateDirectory);
    assert.equal(mirrorVersion("1.2.3", new Set([`1.2.4-${d}.1`]), n.versionLabel), `1.2.4-${d}.2`);
    // Every origin identity, the historical one too, is a residue; the destination is not.
    for (const origin of document.originIdentities) {
      assert.ok(n.originWord.test(`made with ${origin.visibleName}`), origin.id);
      assert.ok(n.originWord.test(`${origin.identifierRoot}-plugin`), origin.id);
    }
    assert.ok(!n.originWord.test(`made with ${document.destinationIdentity.visibleName}`));
    assert.deepEqual(n.originRoots, document.originIdentities.map((i) => i.identifierRoot));
  });

  test(`FICTITIOUS ${set}: the upstream verifier turns the destination tree back into the origin's, and refuses another product`, () => {
    const document = fixture(set);
    const n = mirrorNames(document);
    const destination = document.destinationIdentity.productIdentity.stateDirectory;
    const origin = document.originIdentities[0].productIdentity.stateDirectory;
    const source = `const ignored = ['${destination}', '.git']\nhash.update('${n.treeFormat}\\0')\n`;
    assert.equal(upstreamHashSource(source, n), `const ignored = ['${origin}', '.git']\nhash.update('${n.originTreeFormat}\\0')\n`);
    const real = fs.readFileSync(path.join(root, "vendor/src/main/plugins/artifacts/plugin-content-hash.ts"), "utf8");
    assert.throws(() => upstreamHashSource(real, n), /does not carry/);
  });
}

test("REFUSALS: malformed documents and name collisions never yield names", () => {
  const base = () => structuredClone(fixture("set-a"));
  const cases = [
    ["RENAME mode", (d) => (d.executionMode = "RENAME"), /SYNC/],
    ["no origin", (d) => (d.originIdentities = []), /origin/],
    ["bad visible name", (d) => (d.destinationIdentity.visibleName = "boreal"), /visibleName/],
    ["unknown role", (d) => (d.destinationIdentity.role = "OTHER"), /role/],
    ["product name differs", (d) => (d.destinationIdentity.productIdentity.name = "Other"), /productIdentity.name/],
    ["no state directory", (d) => delete d.originIdentities[0].productIdentity.stateDirectory, /stateDirectory/],
    ["origin equals destination", (d) => (d.originIdentities[0].identifierRoot = d.destinationIdentity.identifierRoot), /share identifierRoot/],
    ["no owner", (d) => delete d.bindings.owner, /bindings.owner/],
    ["bad repository", (d) => (d.bindings.repository = "not a repository"), /bindings.repository/],
  ];
  for (const [name, mutate, error] of cases) {
    const d = base();
    mutate(d);
    assert.throws(() => mirrorNames(d), error, name);
  }
});

test("ROLES: core SYNC roles are enforced", () => {
 for (const mutate of [d => d.destinationIdentity.role = "UPSTREAM", d => d.originIdentities[0].role = "DESTINATION", d => d.originIdentities[0].role = "HISTORICAL"]) {
 const d = JSON.parse(fs.readFileSync(new URL("../mirror-identity.json", import.meta.url), "utf8")); mutate(d); assert.throws(() => mirrorNames(d), /SYNC requires/);
 }
});
