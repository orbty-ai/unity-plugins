// Opens or updates the reviewed pull request for each release that is new upstream (SYNC.md, "New upstream
// releases"). Run by a person's session (gh signed in), never by Actions, from a clean clone of this repository:
//
//   node scripts/pending-release-pr.mjs --run <workflow run id> [--dry-run]
//   node scripts/pending-release-pr.mjs --dir <folder with one sub-folder per pending artifact> [--dry-run]
//
// The run's `pending-releases` artifact holds one folder per release with record.json (pending-releases.mjs), release.bundle (the validated catalog with only that
// release added) and evidence.json (the review gate's output for it). Only Git objects are consumed; nothing from
// the artifact is executed. A result that does not extend the current main exactly by that release is refused.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { names as naming } from "./identity.mjs";
import { branchName, checkPendingResult, generatedFiles, renderTemplate, validatePendingRecord } from "./pending-releases.mjs";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const dryRun = args.includes("--dry-run"), run = opt("--run"), base = opt("--base") ?? "main";
const repo = opt("--repo") ?? naming.repository;
if (!run === !opt("--dir")) throw Error("Pass exactly one of --run <id> or --dir <folder>");
const sh = (cmd, a, o = {}) => execFileSync(cmd, a, { encoding: "utf8", maxBuffer: 1 << 28, ...o }).trim();
const git = (...a) => sh("git", a);

if (sh("git", ["status", "--porcelain"])) throw Error("Run from a clean clone of " + repo);
let dir = opt("--dir");
if (run) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pending-release-"));
  sh("gh", ["run", "download", run, "-R", repo, "-n", "pending-releases", "-D", dir]);
}
const runUrl = run ? `https://github.com/${repo}/actions/runs/${run}` : "local (--dir)";
const template = fs.readFileSync(new URL("../.github/upstream-release-pr.md", import.meta.url), "utf8");
// --base-rev <commit> checks against a local commit instead of the fetched base (for dry runs of a branch).
let baseSha = opt("--base-rev");
if (baseSha) { if (!dryRun) throw Error("--base-rev only with --dry-run"); baseSha = git("rev-parse", baseSha); }
else { git("fetch", "--quiet", "origin", base); baseSha = git("rev-parse", "FETCH_HEAD"); }
const results = [];
for (const name of fs.readdirSync(dir).sort()) {
  const folder = path.join(dir, name);
  if (!fs.existsSync(path.join(folder, "record.json"))) continue;
  const record = validatePendingRecord(JSON.parse(fs.readFileSync(path.join(folder, "record.json"), "utf8")));
  const result = { key: record.key, branch: branchName(record.key) };
  results.push(result);
  try {
    const bundle = path.join(folder, "release.bundle");
    git("bundle", "verify", "--quiet", bundle);
    const ref = "refs/pending/" + result.branch;
    git("fetch", "--quiet", "--force", bundle, "HEAD:" + ref);
    const head = git("rev-parse", ref);
    try { git("merge-base", "--is-ancestor", baseSha, head); }
    catch { throw Error(`STALE: built on an older ${base}; the next scheduled run rebuilds it`); }
    const show = (rev, file) => JSON.parse(git("show", `${rev}:${file}`));
    const changedPaths = git("diff", "--name-only", baseSha, head).split("\n").filter(Boolean);
    const check = checkPendingResult({ record, baseCatalog: show(baseSha, naming.catalog), headCatalog: show(head, naming.catalog), changedPaths, generated: generatedFiles(naming) });
    if (check.errors.length) throw Error("REFUSED: " + check.errors.join("; "));
    const plugin = show(head, naming.catalog).plugins.find((p) => p.releases.some((r) => `${p.id}@${r.version}` === record.key));
    const release = plugin.releases.find((r) => `${plugin.id}@${r.version}` === record.key);
    const prov = Object.values(show(head, "provenance.json").releases).find((x) => x.id === plugin.id && x.record.commit === release.commit && x.record.contentHash === release.contentHash);
    if (!prov || prov.mirrorRevision || prov.upstream.commit !== record.upstream.commit || prov.upstream.contentHash !== record.upstream.contentHash)
      throw Error("REFUSED: provenance does not match the record");
    const evidence = fs.existsSync(path.join(folder, "evidence.json")) ? fs.readFileSync(path.join(folder, "evidence.json"), "utf8").trim() : "(missing)";
    const body = renderTemplate(template, {
      KEY: record.key, ID: record.id, VERSION: record.version, MIRROR_PATH: record.mirrorPath,
      UPSTREAM_ID: record.upstream.id, UPSTREAM_REPOSITORY: record.upstream.repository, UPSTREAM_PATH: record.upstream.path,
      UPSTREAM_COMMIT: record.upstream.commit, UPSTREAM_CONTENT_HASH: record.upstream.contentHash, UPSTREAM_HEAD: record.upstream.head ?? "(not recorded)",
      CATALOG_ENTRY: JSON.stringify(record.upstream.catalogEntry, null, 2),
      MIRROR_COMMIT: release.commit, MIRROR_CONTENT_HASH: release.contentHash, HEAD: head, BASE: baseSha, BASE_NAME: base, RUN: runUrl,
      CHANGED_FILES: changedPaths.map((f) => "- `" + f + "`").join("\n"), EVIDENCE: evidence,
    });
    const title = `Upstream release ${record.key}`;
    Object.assign(result, { head, changed: changedPaths.length });
    if (dryRun) {
      const out = path.join(dir, name + ".pr.md");
      fs.writeFileSync(out, body);
      Object.assign(result, { status: "DRY_RUN", body: out });
      continue;
    }
    let remote = "";
    try { remote = git("ls-remote", "--heads", "origin", result.branch).split(/\s+/)[0] ?? ""; } catch {}
    git("push", "--quiet", `--force-with-lease=refs/heads/${result.branch}:${remote}`, "origin", `${head}:refs/heads/${result.branch}`);
    const bodyFile = path.join(dir, name + ".pr.md");
    fs.writeFileSync(bodyFile, body);
    const open = JSON.parse(sh("gh", ["pr", "list", "-R", repo, "--head", result.branch, "--state", "open", "--json", "number"]));
    if (open.length) {
      sh("gh", ["pr", "edit", String(open[0].number), "-R", repo, "--body-file", bodyFile]);
      Object.assign(result, { status: "UPDATED", pr: open[0].number });
    } else {
      const url = sh("gh", ["pr", "create", "-R", repo, "--base", base, "--head", result.branch, "--title", title, "--body-file", bodyFile]);
      Object.assign(result, { status: "OPENED", pr: url });
    }
  } catch (e) {
    Object.assign(result, { status: "REFUSED", reason: String(e.message).slice(0, 600) });
  }
}
console.log(JSON.stringify(results, null, 2));
if (!results.length) throw Error("No pending release artifacts found");
if (results.some((r) => r.status === "REFUSED")) process.exitCode = 1;
