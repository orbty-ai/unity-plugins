import { configuredSource, validateInputPin } from "./sync-sources.mjs";
import { communityMapper } from "./community-mapper.mjs";
const community = process.env.UNITY_SYNC_SOURCE === "community";
const config = configuredSource(process.env.UNITY_SYNC_SOURCE);
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import { runBuild } from "./sandbox-build.mjs";
import c from "../vendor/contracts.cjs";
import { legacyMarketplace } from "./legacy-marketplace.mjs";
import upstreamHasher from "../vendor/upstream-hash.cjs";
import {
  loadGenericRename,
  textOf,
} from "../vendor/scripts/unity/upstream-sync/port/generic-rename.mjs";
const exec = promisify(execFile),
  root = process.cwd(),
  mapper = community ? communityMapper() : loadGenericRename();
// Bound conversion staging resources; test runner concurrency is unchanged.
let activeConversions = 0;
const conversionQueue = [];
async function scheduledConvert(plugin, release) {
  if (!community) return convert(plugin, release);
  if (activeConversions >= 4) await new Promise(resolve => conversionQueue.push(resolve));
  activeConversions++;
  try { return await convert(plugin, release); }
  finally { activeConversions--; conversionQueue.shift()?.(); }
}
const official = config.catalog, destination = config.destination;
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const write = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + "\n");
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 100 * 1024 * 1024 }).trim();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "unity-plugin-sync-"));
const report = { plugins: [], omittedImages: [], upstream: null };
const previous = fs.existsSync("provenance.json") ? read("provenance.json") : { releases: {} };
const provenance = { releases: { ...previous.releases } };
const hostVersion = read("vendor/sources.json").hostVersion;
const cleanError = (e) =>
  String(e.message)
    .replaceAll(temp, "<workdir>")
    .replace(/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/g, "<stage>");
const artReview = read("image-review.json");
const imageTextByHash = new Map();
const revision =
  (community ? sha(fs.readFileSync(new URL(import.meta.url))) : "82e9d5649cc6b9bae2771ae659a0406f81b074e733e139c129ff788281ca92f0") +
  ":" + (community ? sha(fs.readFileSync(new URL("./sandbox-build.mjs", import.meta.url))) : "966cb4f13b23244649fa8402ded537d8a8778deafa2e20f645299d6bc733135c") +
  ":" +
  mapper.version +
  ":" +
  read("vendor/sources.json").bundleHash +
  ":" +
  sha(fs.readFileSync("image-review.json"));
const legal = (p) => /(?:licen[cs]e|notice|copying|authors)/i.test(path.basename(p));
async function files(dir) {
  return (
    await Promise.all(
      (await fsp.readdir(dir, { withFileTypes: true }))
        .filter((e) => e.name !== "node_modules")
        .map(async (e) => {
          const p = path.join(dir, e.name);
          if (e.isSymbolicLink()) throw Error("Symlink refused: " + p);
          return e.isDirectory() ? files(p) : [p];
        }),
    )
  ).flat();
}
function mapJSON(value, key) {
  if (community && ["id", "publisher", "repository", "ownerId", "name", "author", "authors", "maintainers", "homepage", "bugs", "funding"].includes(key)) return value;
  if (community && ['description', 'alt'].includes(key) && typeof value === 'string') return mapper.mapText(value).replace(/\bOrca\b/g, 'Unity');
  if (community && key === "engines" && value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k,v]) => [k === "orca" ? "weunity" : k,v]));
  if (key === "license") return value;
  if (Array.isArray(value)) return value.map((v) => mapJSON(v));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [mapper.mapText(k), mapJSON(v, k)]),
    );
  return typeof value === "string" ? mapper.mapText(value) : value;
}
async function transform(dir) {
  const all = await files(dir);
  const moves = [];
  for (const file of all) {
    const rel = path.relative(dir, file).replaceAll("\\", "/");
    const b = await fsp.readFile(file);
    let transformed = b;
    if (!legal(rel)) {
      if (rel.endsWith(".json")) {
        try {
          transformed = Buffer.from(JSON.stringify(mapJSON(JSON.parse(b))) + "\n");
        } catch (e) {
          if (e instanceof SyntaxError) transformed = mapper.mapBytes(rel, b).bytes;
          else throw e;
        }
      } else transformed = mapper.mapBytes(rel, b).bytes;
    }
    moves.push({ from: file, to: path.join(dir, mapper.mapPath(rel)), bytes: transformed });
  }
  const destinations = new Set();
  for (const m of moves) {
    if (destinations.has(m.to)) throw Error("Rename collision " + m.to);
    destinations.add(m.to);
  }
  for (const m of moves) {
    await fsp.mkdir(path.dirname(m.to), { recursive: true });
    await fsp.writeFile(m.to, m.bytes);
    if (m.from !== m.to) await fsp.unlink(m.from);
  }
}
async function removeArt(dir, id, catalogArtPaths, artOrigins) {
  const removed = [];
  await Promise.all(
    (await files(dir))
      .filter((p) => /\.(png|jpe?g|webp)$/i.test(p))
      .map(async (p) => {
        const digest = sha(await fsp.readFile(p));
        const relPath = path.relative(dir, p).replaceAll("\\", "/");
        const reviewReason =
          artReview.omitted[digest] ??
          (catalogArtPaths.has(relPath) && !artReview.approved.includes(digest)
            ? "Unreviewed catalog artwork; omitted pending owner review"
            : null);
        let stdout = "";
        if (!reviewReason && !artReview.approved.includes(digest)) {
          if (!imageTextByHash.has(digest))
            imageTextByHash.set(digest, exec("tesseract", [p, "stdout", "--psm", "11"], {
              maxBuffer: 4 * 1024 * 1024,
            }).then(result => result.stdout));
          stdout = await imageTextByHash.get(digest);
        }
        if (reviewReason || /(?:^|[^a-z])orca(?=[^a-z]|$)/i.test(stdout)) {
          const rel = path.relative(dir, p).replaceAll("\\", "/");
          removed.push(rel);
          report.omittedImages.push({
            plugin: id,
            path: artOrigins[rel] ?? rel,
            shows:
              reviewReason ??
              stdout
                .split("\n")
                .filter((s) => /orca/i.test(s))
                .join(" / "),
          });
          await fsp.unlink(p);
        }
      }),
  );
  const manifest = read(path.join(dir, "unity-plugin.json"));
  for (const field of ["cover", "icon"])
    if (removed.includes(manifest[field]?.path)) delete manifest[field];
  if (manifest.screenshots)
    manifest.screenshots = manifest.screenshots.filter((i) => !removed.includes(i.path));
  write(path.join(dir, "unity-plugin.json"), manifest);
  return removed.sort();
}
async function build(dir) {
  const packages = (await files(dir)).filter(
    (p) => path.basename(p) === "package.json" && read(p).scripts?.build,
  );
  const results = [];
  for (const p of packages) {
    const cwd = path.dirname(p),
      backup = path.join(temp, "backup-" + crypto.randomUUID());
    await fsp.cp(dir, backup, { recursive: true });
    const legalBytes = new Map(
      (await files(dir)).filter(legal).map((p) => [path.relative(dir, p), fs.readFileSync(p)]),
    );
    try {
      if (!fs.existsSync(path.join(cwd, "package-lock.json")))
        throw Error("No npm lockfile; reproducible install unavailable");
      await runBuild(dir, "npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], {
        cwd,
        maxBuffer: 8 * 1024 * 1024,
      });
      await runBuild(dir, "npm", ["run", "build"], { cwd, maxBuffer: 16 * 1024 * 1024 });
      const built = new Map(
        (await files(dir))
          .filter((p) => !p.includes("/node_modules/"))
          .map((p) => [path.relative(dir, p), sha(fs.readFileSync(p))]),
      );
      await runBuild(dir, "npm", ["run", "build"], { cwd, maxBuffer: 16 * 1024 * 1024 });
      if ((await files(dir)).length !== built.size)
        throw Error("Build is not reproducible: file set changed");
      for (const [rel, hash] of built)
        if (sha(fs.readFileSync(path.join(dir, rel))) !== hash)
          throw Error("Build is not reproducible: " + rel);
      await fsp.rm(path.join(cwd, "node_modules"), { recursive: true, force: true });
      for (const [rel, bytes] of legalBytes) await fsp.writeFile(path.join(dir, rel), bytes);
      results.push({ path: path.relative(dir, cwd), mode: "REBUILT_REPRODUCIBLE" });
    } catch (e) {
      if (e.fatalSandboxCleanup) throw e;
      if (community) throw e;
      await fsp.rm(dir, { recursive: true, force: true });
      await fsp.cp(backup, dir, { recursive: true });
      results.push({
        path: path.relative(dir, cwd),
        mode: "TRANSFORMED_COMMITTED_BUNDLE",
        reason: String(e.message).slice(0, 1500),
      });
    }
  }
  if (!packages.length && fs.existsSync(path.join(dir, "scripts/build.mjs"))) {
    await runBuild(dir, "node", ["scripts/build.mjs"], { cwd: dir, maxBuffer: 4 * 1024 * 1024 });
    const before = await c.hash.hashPluginTree(dir);
    await runBuild(dir, "node", ["scripts/build.mjs"], { cwd: dir, maxBuffer: 4 * 1024 * 1024 });
    const after = await c.hash.hashPluginTree(dir);
    if (!before.ok || !after.ok || before.hash !== after.hash)
      throw Error("Standalone build not reproducible");
    results.push({ path: "scripts/build.mjs", mode: "REBUILT_REPRODUCIBLE" });
  }
  return results;
}
async function convert(plugin, release) {
  const key = [plugin.id, release.version, release.commit, release.contentHash, revision].join(":");
  const existing = provenance.releases[key];
  if (existing) {
    report.plugins.push(existing.report);
    report.omittedImages.push(...(existing.omittedArt ?? []));
    return existing;
  }
  if (community) validateInputPin(config, plugin, release);
  if (plugin.source.url !== config.inputRepository)
    throw Error("Unconfigured source repository: " + plugin.source.url);
  if (!/^[a-f0-9]{40}$/.test(release.commit) || (!community && !/^plugins\/[a-z0-9-]+$/.test(plugin.source.path)))
    throw Error("Unsafe pin/path");
  console.log("CONVERT", plugin.id, release.version);
  const dir = path.join(temp, crypto.randomUUID());
  await fsp.mkdir(dir);
  let sourceRepo = path.join(temp, "upstream");
  const originalSource = { ...plugin.source };
  if (community) {
    sourceRepo = path.join(temp, "source-" + crypto.randomUUID());
    git("init", "--bare", sourceRepo);
    git("-C", sourceRepo, "fetch", "--depth=1", "--no-tags", config.inputRepository, release.commit);
  }
  const archive = execFileSync(
    "git",
    ["-C", sourceRepo, "archive", release.commit, ...(originalSource.path ? [originalSource.path] : [])],
    { maxBuffer: 100 * 1024 * 1024 },
  );
  const extract = community ? path.join(dir, "stage") : dir;
  await fsp.mkdir(extract, { recursive: true });
  execFileSync("tar", ["-x", "-C", extract], { input: archive });
  const tree = path.join(extract, originalSource.path ?? "");
  if (community) { const total = (await files(tree)).reduce((sum,p) => sum + fs.statSync(p).size, 0); if (total > 20*1024*1024) throw Error("Source exceeds per-release 20 MiB mirror budget"); }
  const originalHash = await upstreamHasher.hashPluginTree(tree);
  if (!originalHash.ok || originalHash.hash !== release.contentHash)
    throw Error("Pinned upstream contentHash mismatch");
  const originalLicense = read(path.join(tree, "orca-plugin.json")).license;
  const originalLegal = new Map(
    (await files(tree)).filter(legal).map((p) => [mapper.mapPath(path.relative(tree, p)), fs.readFileSync(p)]),
  );
  console.log("TRANSFORM", plugin.id, release.version);
  await transform(tree);
  const id = community ? plugin.id : mapper.mapText(plugin.id);
  const record = mapJSON(release);
  const mappedPluginPath = community ? "plugins/" + plugin.id : (community ? "plugins/" + plugin.id : mapper.mapPath(plugin.source.path));
  const artOrigins = {};
  for (const image of [
    record.images?.cover,
    record.images?.icon,
    ...(record.images?.screenshots ?? []),
  ].filter(Boolean)) {
    const original = [
      release.images?.cover,
      release.images?.icon,
      ...(release.images?.screenshots ?? []),
    ]
      .filter(Boolean)
      .find((i) => i.sha256 === image.sha256);
    if (community || !original.path.startsWith(plugin.source.path + "/")) {
      if (original.path.includes("..") || original.path.startsWith("/"))
        throw Error("Unsafe image path");
      const bytes = execFileSync(
        "git",
        ["-C", path.join(temp, "upstream"), "show", report.upstream + ":" + original.path],
        { maxBuffer: 20 * 1024 * 1024 },
      );
      if (sha(bytes) !== image.sha256) throw Error("Upstream image hash mismatch " + original.path);
      const rel = "catalog-images/" + image.sha256 + path.extname(original.path);
      await fsp.mkdir(path.join(tree, "catalog-images"), { recursive: true });
      await fsp.writeFile(path.join(tree, rel), bytes);
      image.path = mappedPluginPath + "/" + rel;
    }
    artOrigins[image.path.slice(mappedPluginPath.length + 1)] = original.path;
  }
  const declaredArt = new Set(
    [record.images?.cover, record.images?.icon, ...(record.images?.screenshots ?? [])]
      .filter(Boolean)
      .map((i) => i.path.slice(mappedPluginPath.length + 1)),
  );
  console.log("ART", plugin.id, release.version);
  const omitted = await removeArt(tree, id, declaredArt, artOrigins);
  console.log("BUILD", plugin.id, release.version);
  const builds = await build(tree);
  console.log("BUILT", plugin.id, release.version);
  const manifest = read(path.join(tree, "unity-plugin.json"));
  if (JSON.stringify(manifest.license) !== JSON.stringify(originalLicense))
    throw Error("Build changed manifest license");
  for (const [rel, bytes] of originalLegal)
    if (!bytes.equals(await fsp.readFile(path.join(tree, rel))))
      throw Error("Build changed legal file: " + rel);
  c.manifest.pluginManifestSchema.parse(manifest);
  // Unknown product-shaped residues fail closed, while legal bytes and third-party identities stay intact.
  for (const file of await files(tree)) {
    const rel = path.relative(tree, file);
    if (legal(rel)) continue;
    const text = textOf(rel, await fsp.readFile(file));
    if (text !== null) {
      const found = mapper.residuals(text, rel).found;
      if (found.length)
        throw Error(
          "Unclassified product token in " +
            rel +
            ": " +
            found
              .slice(0, 3)
              .map((x) => x.word)
              .join(", "),
        );
    }
  }
  const hashed = await c.hash.hashPluginTree(tree);
  if (!hashed.ok) throw Error(hashed.error);
  record.contentHash = hashed.hash;
  if (record.images) {
    for (const field of ["cover", "icon"])
      if (omitted.some((p) => record.images[field]?.path === mappedPluginPath + "/" + p))
        delete record.images[field];
    if (record.images.screenshots)
      record.images.screenshots = record.images.screenshots.filter(
        (i) => !omitted.some((p) => i.path === mappedPluginPath + "/" + p),
      );
  }
  // Images only retain their upstream digest if the exact bytes still match it.
  for (const image of [
    record.images?.cover,
    record.images?.icon,
    ...(record.images?.screenshots ?? []),
  ].filter(Boolean)) {
    const p = image.path.slice(mappedPluginPath.length + 1);
    if (sha(fs.readFileSync(path.join(tree, p))) !== image.sha256)
      throw Error("Image bytes changed: " + p);
  }
  const catalogArt = [];
  for (const image of [
    record.images?.cover,
    record.images?.icon,
    ...(record.images?.screenshots ?? []),
  ].filter(Boolean)) {
    const local = path.join(tree, image.path.slice(mappedPluginPath.length + 1));
    const target = "assets/" + image.sha256 + path.extname(image.path);
    catalogArt.push({ target, local });
    image.path = target;
  }
  const inspection = await c.installer.inspectPluginInstallTree({
    rootDir: tree,
    hostVersion,
    identity: { pluginKey: id },
    release: { record, resolvedCommit: record.commit },
  });
  if (!inspection.ok) throw Error(inspection.error);
  const installed = await c.installer.installStagedPluginTree({
    pluginsDir: path.join(dir, "profile", "plugins"),
    stagingDir: tree,
    hostVersion,
    identity: { pluginKey: id },
    resolvedCommit: record.commit,
    release: record,
    source: {
      kind: "marketplace",
      marketplace: { url: destination, ref: "main", resolvedCommit: record.commit },
      plugin: { kind: "git", url: destination, ref: "main", path: mappedPluginPath },
    },
  });
  if (!installed.ok) throw Error(installed.error);

  return {
    key,
    tree,
    id,
    record,
    catalogArt,
    omittedArt: report.omittedImages.filter((i) => i.plugin === id),
    source: plugin.source,
    upstream: {
      repository: plugin.source.url,
      commit: release.commit,
      contentHash: release.contentHash,
    },
    report: {
      id,
      version: release.version,
      status: community ? "CONVERTED_VALIDATED" : "CONVERTED_UNTESTED_RUNTIME",
      builds,
      omittedImages: omitted,
    },
  };
}
try {
  git("clone", "--quiet", ...(community ? ["--depth=1", "--filter=blob:none", "--sparse"] : []), process.env.UNITY_SYNC_FIXTURE_UPSTREAM ?? official, path.join(temp, "upstream"));
  if (community && process.env.UPSTREAM_COMMIT) {
    if (!/^[a-f0-9]{40}$/.test(process.env.UPSTREAM_COMMIT)) throw Error("Invalid catalog pin");
    git("-C", path.join(temp, "upstream"), "fetch", "--depth=1", "origin", process.env.UPSTREAM_COMMIT);
    git("-C", path.join(temp, "upstream"), "checkout", "--detach", process.env.UPSTREAM_COMMIT);
  }
  report.upstream = git("-C", path.join(temp, "upstream"), "rev-parse", "HEAD");
  const catalog = read(path.join(temp, "upstream", "orca-catalog.json"));
  const response = (community || process.env.UNITY_SYNC_FIXTURE_KILLS) ? null : await fetch("https://orca.dev/plugins/kill-list.json", {
    signal: AbortSignal.timeout(30000),
  });
  if (response && !response.ok) throw Error("Upstream revocations unavailable: " + response.status);
  const upstreamKills = community ? read(path.join(temp, "upstream", "kill-list.json")) : process.env.UNITY_SYNC_FIXTURE_KILLS ? read(process.env.UNITY_SYNC_FIXTURE_KILLS) : await response.json();
  if (
    upstreamKills.version !== 1 ||
    !Array.isArray(upstreamKills.plugins) ||
    !upstreamKills.generatedAt
  )
    throw Error("Invalid upstream revocations");
  if (community) catalog.plugins = catalog.plugins.filter((p) => parseInt(sha(Buffer.from(p.id)).slice(0,8),16) % Number(process.env.SHARD_COUNT ?? 1) === Number(process.env.SHARD_INDEX ?? 0));
  const results = await Promise.all(
    catalog.plugins.map(async (plugin) => {
      const releases = await Promise.all(
        plugin.releases.map(async (release) => {
          try {
            return await scheduledConvert(plugin, release);
          } catch (e) {
            report.plugins.push({
              id: plugin.id,
              version: release.version,
              status: "SKIPPED",
              reason: cleanError(e),
            });
            return null;
          }
        }),
      );
      return { plugin, releases: releases.filter(Boolean) };
    }),
  );
  const output = {
    catalogVersion: 2,
    name: community ? "Unity Community Plugins" : "Unity Official Plugins",
    owner: "orbty-ai",
    plugins: [],
  };
  for (const { plugin, releases } of results) {
    const emitted = [];
    for (const r of releases) {
      if (r.tree) {
        for (const art of r.catalogArt) {
          await fsp.mkdir(path.dirname(art.target), { recursive: true });
          await fsp.copyFile(art.local, art.target);
          git("add", "--", art.target);
        }
        delete r.catalogArt;
        const dest = path.join(root, (community ? "plugins/" + plugin.id : mapper.mapPath(plugin.source.path)));
        await fsp.rm(dest, { recursive: true, force: true });
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.cp(r.tree, dest, { recursive: true });
        git("add", "--", (community ? "plugins/" + plugin.id : mapper.mapPath(plugin.source.path)));
        if (git("diff", "--cached", "--name-only"))
          git("commit", "-m", "Mirror " + r.id + " " + r.record.version);
        r.record.commit = git("rev-parse", "HEAD");
        delete r.tree;
        provenance.releases[r.key] = r;
        report.plugins.push(r.report);
      }
      emitted.push(r.record);
    }
    if (emitted.length)
      output.plugins.push({
        ...mapJSON(plugin),
        source: {
          kind: "git",
          url: config.mirror,
          ref: "main",
          path: (community ? "plugins/" + plugin.id : mapper.mapPath(plugin.source.path)),
        },
        releases: emitted,
      });
  }
  const parsed = c.catalog.pluginCatalogSchema.parse(output);
  if (
    parsed.plugins.length !== output.plugins.length ||
    parsed.plugins.some((p, i) => p.releases.length !== output.plugins[i].releases.length)
  )
    throw Error("Catalog parser silently dropped entries");
  c.provenance.validateMarketplaceProvenance(
    { source: { url: destination } },
    { marketplace: parsed },
  );
  write("unity-catalog.json", output);

  write("provenance.json", provenance);
  const kills = c.kill.pluginKillListSchema.parse(mapJSON(upstreamKills));
  if (
    kills.plugins.length !== upstreamKills.plugins.length ||
    c.kill.isPluginKillListTooFarInFuture(kills)
  )
    throw Error("Revocation entries were dropped or future-dated");
  write("kill-list.json", kills);
  const revoked = new Set(kills.plugins.map((p) => p.pluginKey));
  output.plugins = output.plugins.filter((p) => !revoked.has(p.id));
  write("unity-catalog.json", output);

  report.omittedImages = [
    ...new Map(
      report.omittedImages.map((i) => [i.plugin + ":" + i.path + ":" + i.shows, i]),
    ).values(),
  ];
  report.plugins.sort((a, b) => a.id.localeCompare(b.id));
  report.omittedImages.sort((a, b) => (a.plugin + a.path).localeCompare(b.plugin + b.path));
  write("sync-report.json", report);
  const rootExportParents = community ? [] : legacyMarketplace(output);
  if (community) { write("legacy-pins.json", {}); write("unity-marketplace.json", {name: output.name, owner: output.owner, plugins: []}); }
  const imagePaths = new Set(
    output.plugins.flatMap((p) =>
      p.releases.flatMap((r) =>
        [r.images?.cover, r.images?.icon, ...(r.images?.screenshots ?? [])]
          .filter(Boolean)
          .map((i) => i.path),
      ),
    ),
  );
  if (fs.existsSync("assets")) {
    for (const file of await files("assets"))
      if (!imagePaths.has(file.replaceAll("\\", "/"))) await fsp.unlink(file);
    git("add", "--", "assets");
  }
  git(
    "add",
    "legacy-pins.json",
    "unity-catalog.json",
    "unity-marketplace.json",
    "provenance.json",
    "kill-list.json",
    "sync-report.json",
  );
  if (git("diff", "--cached", "--name-only")) {
    if (rootExportParents.length) {
      const previousHead = git("rev-parse", "HEAD");
      const commit = git(
        "commit-tree",
        git("write-tree"),
        "-p",
        previousHead,
        ...rootExportParents.flatMap((p) => ["-p", p]),
        "-m",
        "Update Unity catalog and root exports",
      );
      git("update-ref", "HEAD", commit, previousHead);
    } else git("commit", "-m", "Update Unity catalog and provenance");
  }
  console.log(
    JSON.stringify({
      published: output.plugins.length,
      skipped: report.plugins.filter((p) => p.status === "SKIPPED").length,
    }),
  );
} finally {
  await fsp.rm(temp, { recursive: true, force: true });
}
