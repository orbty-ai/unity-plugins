import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { names as naming } from "./identity.mjs";
import { branchName, checkPendingResult, fetchUpstreamHead, generatedFiles, isNewUpstreamRelease, parseAdmit, pendingKey, pendingRecord, renderTemplate, validatePendingRecord } from "./pending-releases.mjs";

const A = "a".repeat(40), B = "b".repeat(40), H = "1".repeat(64);
const upstreamPlugin = { id: "upstream.catppuccin-theme", source: { kind: "git", url: "https://example.test/u.git", path: "plugins/catppuccin-theme" } };
const upstreamRelease = { version: "1.1.0", commit: A, contentHash: H, name: "Catppuccin" };
const record = () => pendingRecord({ id: "mirror.catppuccin-theme", version: "1.1.0", upstreamPlugin, upstreamRelease, mirrorPath: "plugins/catppuccin-theme", upstreamHead: B });

test("admission takes exact keys only", () => {
  assert.deepEqual([...parseAdmit(undefined)], []);
  assert.deepEqual([...parseAdmit("")], []);
  assert.deepEqual([...parseAdmit("x.y@1.1.0, x.z@1.0.2")], ["x.y@1.1.0", "x.z@1.0.2"]);
  for (const bad of ["*", "x.y@*", "x.y", "x.y@1.1", "x.y@1.1.0,", " ,x.y@1.0.0"]) assert.throws(() => parseAdmit(bad), /Invalid admission key/, bad);
});
test("a release is new only when its source version is not listed", () => {
  const listed = new Set(["1.0.0", "1.0.1-unity.1"]);
  assert.equal(isNewUpstreamRelease({ listedVersions: listed, sourceVersion: "1.1.0" }), true);
  assert.equal(isNewUpstreamRelease({ listedVersions: listed, sourceVersion: "1.0.0" }), false);
  assert.equal(isNewUpstreamRelease({ listedVersions: new Set(), sourceVersion: "0.0.1" }), true);
});
test("the record carries the upstream catalog entry and refuses inconsistent ones", () => {
  const r = record();
  assert.equal(r.key, "mirror.catppuccin-theme@1.1.0");
  assert.deepEqual(r.upstream, { id: upstreamPlugin.id, repository: upstreamPlugin.source.url, path: "plugins/catppuccin-theme", head: B, commit: A, contentHash: H, catalogEntry: upstreamRelease });
  const bad = (mut, why) => { const x = structuredClone(r); mut(x); assert.throws(() => validatePendingRecord(x), why); };
  bad((x) => { x.key = "mirror.catppuccin-theme@1.2.0"; }, /key/);
  bad((x) => { x.upstream.commit = B; }, /catalog entry differs/);
  bad((x) => { x.upstream.catalogEntry.contentHash = "2".repeat(64); }, /catalog entry differs/);
  bad((x) => { x.upstream.contentHash = "zz"; }, /content hash/);
  bad((x) => { x.mirrorPath = "../etc"; }, /mirrorPath/);
  bad((x) => { x.upstream.path = "/abs"; }, /upstream path/);
  bad((x) => { x.schema = 2; }, /schema/);
  assert.equal(branchName(r.key), "upstream-release/mirror.catppuccin-theme-1.1.0");
});
test("a per-release result must extend the base by exactly that release", () => {
  const r = record();
  const generated = generatedFiles(naming);
  const rel = (version, commit) => ({ version, commit, contentHash: H });
  const baseCatalog = { plugins: [{ id: "mirror.catppuccin-theme", source: { path: "plugins/catppuccin-theme" }, releases: [rel("1.0.0", A)] }, { id: "mirror.other", source: { path: "plugins/other" }, releases: [rel("2.0.0", A)] }] };
  const head = structuredClone(baseCatalog); head.plugins[0].releases.unshift(rel("1.1.0", B));
  const ok = ["plugins/catppuccin-theme/README.md", naming.catalog, "provenance.json", "art/NOTICE.md"];
  assert.deepEqual(checkPendingResult({ record: r, baseCatalog, headCatalog: head, changedPaths: ok, generated }), { added: [r.key], errors: [] });
  const errs = (headCatalog, changedPaths = ok) => checkPendingResult({ record: r, baseCatalog, headCatalog, changedPaths, generated }).errors;
  assert.match(errs(head, [...ok, "scripts/sync.mjs"]).join(), /outside the release: scripts\/sync\.mjs/);
  assert.match(errs(head, [...ok, "plugins/other/README.md"]).join(), /outside the release/);
  const changed = structuredClone(head); changed.plugins[1].releases[0].commit = B;
  assert.match(errs(changed).join(), /listed release changed: mirror.other@2.0.0/);
  const missing = structuredClone(head); missing.plugins[0].releases.pop();
  assert.match(errs(missing).join(), /listed release missing/);
  const two = structuredClone(head); two.plugins[1].releases.unshift(rel("2.1.0", B));
  assert.match(errs(two).join(), /added releases/);
  assert.match(errs(baseCatalog).join(), /added releases: \[\]/);
  const redirected = structuredClone(head); redirected.plugins[1].source.url = "https://evil.invalid";
  assert.match(errs(redirected).join(), /plugin metadata changed/);
  assert.match(errs(head, [...ok, 'kill-list.json']).join(), /outside the release/);
  const injected = structuredClone(head); injected.plugins.push({id:'unexpected',releases:[]});
  assert.match(errs(injected).join(), /unexpected plugin/);
  assert.match(errs(head, [...ok, "assets/unrelated.png"]).join(), /outside the release/);
  const moved = structuredClone(head); moved.plugins[0].source.path = "plugins/elsewhere";
  assert.match(errs(moved).join(), /mirror path differs/);
});
test("the pull request template is filled completely", () => {
  const template = fs.readFileSync(new URL("../.github/upstream-release-pr.md", import.meta.url), "utf8");
  const names = [...new Set([...template.matchAll(/\{\{([A-Z_]+)\}\}/g)].map((m) => m[1]))];
  const values = Object.fromEntries(names.map((n) => [n, "<" + n + ">"]));
  const body = renderTemplate(template, values);
  assert.doesNotMatch(body, /\{\{/);
  assert.match(body, /Merge with a merge commit only/);
  const { KEY, ...partial } = values;
  assert.throws(() => renderTemplate(template, partial), /Template value missing: KEY/);
  assert.equal(pendingKey("a.b", "1.0.0"), "a.b@1.0.0");
});

test("the pinned upstream head must be on the upstream default branch, not only in its fork network", async () => {
  const { execFileSync } = await import("node:child_process");
  const os = await import("node:os"), path = await import("node:path");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-head-"));
  try {
    const g = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
    const up = path.join(root, "upstream"); fs.mkdirSync(up); g(up, "init", "-q", "-b", "main");
    g(up, "commit", "-q", "--allow-empty", "-m", "listed");
    const onMain = g(up, "rev-parse", "HEAD");
    g(up, "commit", "-q", "--allow-empty", "-m", "later");
    // A fork's commit served through the upstream URL (GitHub shares objects across a fork network).
    g(up, "checkout", "-q", "-b", "fork", onMain); g(up, "commit", "-q", "--allow-empty", "-m", "fork-only catalog");
    const forkOnly = g(up, "rev-parse", "HEAD"); g(up, "checkout", "-q", "main");
    g(up, "update-ref", "refs/pull/1/head", forkOnly); g(up, "branch", "-D", "fork");
    const local = path.join(root, "local"); fs.mkdirSync(local); g(local, "init", "-q");
    const git = (...a) => g(local, ...a);
    assert.equal(fetchUpstreamHead(git, up, onMain), onMain);
    assert.throws(() => fetchUpstreamHead(git, up, forkOnly), /not on the upstream default branch/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
