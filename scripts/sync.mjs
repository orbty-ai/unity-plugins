import {bundlePlugins,captureBundle} from "./bundle-components.mjs";
import {writeArtNotice} from "./art-notice.mjs";
import {applyNotices} from "./mirror-notices.mjs";
import {mirrorVersion} from "./mirror-version.mjs";
import {PENDING_STATUS, isNewUpstreamRelease, parseAdmit, pendingKey, pendingRecord} from "./pending-releases.mjs";
import {applySourcePatches, loadPatches, patchesFor, requirePatchedBuilds, verifyPatchedOutputs} from "./plugin-patches.mjs";
import fs from "node:fs";
import {isLegal, legalSnapshot, verifyLegal} from "./legal-integrity.mjs";
import { assetReplacement, catalogOverrides } from "./plugin-asset-replacements.mjs";
import { applyReplacement } from "./art-replacements.mjs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { promisify, isDeepStrictEqual } from "node:util";
import { runBuild } from "./sandbox-build.mjs";
import c from "../vendor/contracts.cjs";
import { legacyMarketplace } from "./legacy-marketplace.mjs";
import upstreamHasher from "../vendor/upstream-hash.cjs";
import { names as naming } from "./identity.mjs";
import { vendorLayout } from "./vendor-layout.mjs";
const { loadGenericRename, textOf } = await import(vendorLayout().renameModule);
const exec = promisify(execFile),
  root = process.cwd(),
  mapper = loadGenericRename();
const official = `https://github.com/${naming.upstreamRepository}.git`,
  destination = `https://github.com/${naming.repository}.git`;
// Fixture overrides for the sync tests: <DESTINATION>_SYNC_FIXTURE_UPSTREAM and _KILLS.
const fixtureUpstream = naming.destination.upper + "_SYNC_FIXTURE_UPSTREAM",
  fixtureKills = naming.destination.upper + "_SYNC_FIXTURE_KILLS";
// New upstream releases (pending-releases.mjs): listed only when named in <DESTINATION>_SYNC_ADMIT; otherwise
// reported PENDING_REVIEW and recorded in the file <DESTINATION>_SYNC_PENDING_OUT names (outside the checkout).
const admit = parseAdmit(process.env[naming.destination.upper + "_SYNC_ADMIT"]),
  pendingOut = process.env[naming.destination.upper + "_SYNC_PENDING_OUT"],
  pending = [];
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const write = (p, v) => fs.writeFileSync(p, JSON.stringify(v, null, 2) + "\n");
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 100 * 1024 * 1024 }).trim();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), naming.temp("plugin-sync")));
const report = { plugins: [], omittedImages: [], upstream: null };
const currentCatalog = fs.existsSync(naming.catalog) ? read(naming.catalog) : { plugins: [] };
const previous = fs.existsSync("provenance.json") ? read("provenance.json") : { releases: {} };
const provenance = { releases: { ...previous.releases } };
const hostVersion = read("vendor/sources.json").hostVersion;
const cleanError = (e) =>
  String(e.message)
    .replaceAll(temp, "<workdir>")
    .replace(/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/g, "<stage>");
const artReview = read("image-review.json");
const imageTextByHash = new Map();
const artReplacements = read("art-replacements.json");
const assetReplacements = read("plugin-asset-replacements.json");
const derivedRunner = read("derived-runner-release.json");
const bundleAudits=new Map();
const pluginPatches=loadPatches(read("plugin-patches.json"));
const noticeTable=read("added-notices.json");
for(const entry of Object.values(noticeTable))if(sha(fs.readFileSync(entry.path))!==entry.sha256)throw Error("Notice table bytes changed");
const allocatedVersions=new Map(currentCatalog.plugins.map(p=>[p.id,new Set(p.releases.map(r=>r.version))]));
const replacementHashes = new Set(Object.values(artReplacements).map(x => x.sha256));
const revision =
  sha(fs.readFileSync(new URL(import.meta.url))) +
  ":" + sha(fs.readFileSync(new URL("./sandbox-build.mjs", import.meta.url))) +
  ":" +
  mapper.version +
  ":" +
  read("vendor/sources.json").bundleHash +
  ":" +
  sha(fs.readFileSync("image-review.json")) + ":" +
  sha(fs.readFileSync("art-replacements.json")) + ":" +
  sha(fs.readFileSync("scripts/art-replacements.mjs")) + ":" +
  sha(fs.readFileSync("plugin-asset-replacements.json")) + ":" +
  sha(fs.readFileSync("derived-runner-release.json")) + ":" +
  sha(fs.readFileSync("scripts/plugin-asset-replacements.mjs")) + ":" + sha(fs.readFileSync("scripts/legal-integrity.mjs"))+":"+sha(fs.readFileSync("added-notices.json"))+":"+sha(fs.readFileSync("scripts/mirror-notices.mjs"))+":"+sha(fs.readFileSync("scripts/mirror-version.mjs"))+":"+sha(fs.readFileSync("scripts/bundle-components.mjs"))+":"+sha(fs.readFileSync("rename-revisions.json"))+":"+sha(fs.readFileSync("plugin-patches.json"))+":"+sha(fs.readFileSync("scripts/plugin-patches.mjs"))+":"+sha(fs.readFileSync("scripts/identity.mjs"))+":"+sha(fs.readFileSync("mirror-identity.json"))+":"+sha(fs.readFileSync("mirror-identity.schema.json"));
const legal = isLegal;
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
      // A fixed-width format identifier (a NUL-terminated signature, a PNG chunk name) the mapping
      // would widen or reshape fails the release: the shared vocabulary needs a reviewed fixedWidth entry.
      const text = textOf(rel, b);
      const widened = text === null ? [] : mapper.fixedWidthViolations(text, rel);
      if (widened.length)
        throw Error(
          "Fixed-width identifier changes shape in " + rel + ": " +
            widened.slice(0, 3).map((v) => `${v.literal} -> ${v.mapped} (${v.error})`).join(", "),
        );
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
          (catalogArtPaths.has(relPath) && !artReview.approved.includes(digest) && !replacementHashes.has(digest)
            ? "Unreviewed catalog artwork; omitted pending owner review"
            : null);
        let stdout = "";
        if (!reviewReason && !artReview.approved.includes(digest) && !replacementHashes.has(digest)) {
          if (!imageTextByHash.has(digest))
            // Every image is read in parallel; one OpenMP thread per tesseract process keeps parallel
            // instances (and parallel syncs) from oversubscribing the CPU with spin-waiting threads.
            imageTextByHash.set(digest, exec("tesseract", [p, "stdout", "--psm", "11"], {
              maxBuffer: 4 * 1024 * 1024,
              env: { ...process.env, OMP_THREAD_LIMIT: "1" },
            }).then(result => result.stdout));
          stdout = await imageTextByHash.get(digest);
        }
        if (reviewReason || naming.originWord.test(stdout)) {
          const rel = path.relative(dir, p).replaceAll("\\", "/");
          removed.push(rel);
          report.omittedImages.push({
            plugin: id,
            path: artOrigins[rel] ?? rel,
            shows:
              reviewReason ??
              stdout
                .split("\n")
                .filter((s) => naming.originSubstring.test(s))
                .join(" / "),
          });
          await fsp.unlink(p);
        }
      }),
  );
  const manifest = read(path.join(dir, naming.manifest));
  for (const field of ["cover", "icon"])
    if (removed.includes(manifest[field]?.path)) delete manifest[field];
  if (manifest.screenshots)
    manifest.screenshots = manifest.screenshots.filter((i) => !removed.includes(i.path));
  write(path.join(dir, naming.manifest), manifest);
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
    let instrumented=null;
    try {
      const script=path.join(cwd,"build.mjs");
      if(bundlePlugins.has(path.basename(dir)) && fs.existsSync(script)) {
        const original=fs.readFileSync(script,"utf8");
        const results=[...original.matchAll(/const ([A-Za-z_$][\w$]*) = await build\(/g)].map(m=>m[1]);
        if(results.length) {instrumented={script,original};fs.appendFileSync(script,"\nwriteFileSync(path.join(HERE, "+JSON.stringify(naming.bundleMeta)+"), JSON.stringify({outputs:Object.assign({}, ...["+results.join(",")+"].map(r=>r.metafile?.outputs??{}))}));\n");}
      }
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
      if(bundlePlugins.has(path.basename(dir)))bundleAudits.set(dir,captureBundle(cwd,dir,legalBytes.get("THIRD_PARTY_NOTICES.txt")?.toString()??""));
      if(instrumented)fs.writeFileSync(instrumented.script,instrumented.original);
      await fsp.rm(path.join(cwd,naming.bundleMeta),{force:true});
      await fsp.rm(path.join(cwd, "node_modules"), { recursive: true, force: true });
      for (const [rel, bytes] of legalBytes) await fsp.writeFile(path.join(dir, rel), bytes);
      results.push({ path: path.relative(dir, cwd), mode: "REBUILT_REPRODUCIBLE" });
    } catch (e) {
      bundleAudits.delete(dir);
      if (e.fatalSandboxCleanup) throw e;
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
async function convert(plugin, release, derived = null) {
  const outputVersion = derived?.version ?? release.version;
  const key = [plugin.id, outputVersion, release.commit, release.contentHash, revision].join(":");
  const existing = provenance.releases[key];
  if (existing) {
    if (existing.legalSnapshot) {
      const prefix=mapper.mapPath(existing.source.path);
      const names=git("ls-tree","-r","--name-only",existing.record.commit,"--",prefix).split("\n").filter(Boolean);
      const entries=names.filter(legal).map(n=>[n.slice(prefix.length+1),execFileSync("git",["show",existing.record.commit+":"+n],{cwd:root})]);
      const manifest=JSON.parse(git("show",existing.record.commit+":"+prefix+"/"+naming.manifest));
      verifyLegal(existing.legalSnapshot,entries,manifest.license,existing.addedNotices);
    }
    report.plugins.push(existing.report);
    report.omittedImages.push(...(existing.omittedArt ?? []));
    return existing;
  }
  if (plugin.source.url !== official)
    throw Error("Unconfigured source repository: " + plugin.source.url);
  if (!/^[a-f0-9]{40}$/.test(release.commit) || !/^plugins\/[a-z0-9-]+$/.test(plugin.source.path))
    throw Error("Unsafe pin/path");
  console.log("CONVERT", plugin.id, release.version);
  const dir = path.join(temp, crypto.randomUUID());
  await fsp.mkdir(dir);
  const archive = execFileSync(
    "git",
    ["-C", path.join(temp, "upstream"), "archive", release.commit, plugin.source.path],
    { maxBuffer: 100 * 1024 * 1024 },
  );
  execFileSync("tar", ["-x", "-C", dir], { input: archive });
  const tree = path.join(dir, plugin.source.path);
  const originalHash = await upstreamHasher.hashPluginTree(tree);
  if (!originalHash.ok || originalHash.hash !== release.contentHash)
    throw Error("Pinned upstream contentHash mismatch");
  const originalLicense = read(path.join(tree, naming.originManifest)).license;
  const originalLegal = new Map(
    (await files(tree)).filter(legal).map((p) => [mapper.mapPath(path.relative(tree, p)), fs.readFileSync(p)]),
  );
  const legalEvidence=legalSnapshot([...originalLegal],originalLicense);
  console.log("TRANSFORM", plugin.id, release.version);
  const originalFiles = new Map((await files(tree)).map(p => [mapper.mapPath(path.relative(tree,p)), sha(fs.readFileSync(p))]));
  await transform(tree);
  if(derived) {
    const applied=[];
    for(const [target,originalHash] of originalFiles) {
      const bytes=assetReplacement({originalHash,plugin:derived.plugin,target,replacements:assetReplacements,root});
      if(bytes) { await fsp.writeFile(path.join(tree,target),bytes); applied.push(originalHash); }
    }
    if(!isDeepStrictEqual(applied.sort(), [...derived.assetHashes].sort())) throw Error('Derived runtime assets missing or changed; owner review required');
    const file=path.join(tree,naming.manifest), manifest=read(file);
    manifest.version=derived.version; manifest.description=derived.description; write(file,manifest);
  }
  const id = mapper.mapText(plugin.id);
  const record = mapJSON(release);
  if(derived) record.version=derived.version;
  const mappedPluginPath = mapper.mapPath(plugin.source.path);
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
    if (!original.path.startsWith(plugin.source.path + "/")) {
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
  const replacedManifestArt = new Map();
  // Only exact reviewed original hashes for this plugin may receive local destination art.
  for (const file of await files(tree)) {
    if (!/\.png$/i.test(file)) continue;
    const bytes = await fsp.readFile(file);
    const originalDigest = sha(bytes);
    const replacement = applyReplacement({ bytes, plugin: id, replacements: artReplacements, root });
    if (!replacement) continue;
    await fsp.writeFile(file, replacement.bytes);
    const rel = path.relative(tree, file).replaceAll("\\", "/");
    replacedManifestArt.set(rel, replacement);
    for (const image of [record.images?.cover, record.images?.icon, ...(record.images?.screenshots ?? [])].filter(Boolean)) {
      if (image.path === mappedPluginPath + "/" + rel && image.sha256 === originalDigest) {
        image.sha256 = replacement.sha256;
        image.width = replacement.width;
        image.height = replacement.height;
        image.alt = replacement.alt;
      }
    }
  }
  if (replacedManifestArt.size) {
    const manifestFile = path.join(tree, naming.manifest);
    const manifest = read(manifestFile);
    for (const image of [manifest.cover, manifest.icon, ...(manifest.screenshots ?? [])].filter(Boolean)) {
      const replacement = replacedManifestArt.get(image.path);
      if (replacement) { image.alt = replacement.alt; delete image.caption; }
    }
    write(manifestFile, manifest);
  }
  const omitted = await removeArt(tree, id, declaredArt, artOrigins);
  // Reviewed mirror-side source patches (plugin-patches.json): all or nothing, before the rebuild.
  const patchPlan=patchesFor(pluginPatches,id,release.version);
  const patchRecords=applySourcePatches(tree,patchPlan.apply);
  if(patchRecords.length)console.log("PATCHED", plugin.id, release.version, patchRecords.map(r=>r.id).join(","));
  console.log("BUILD", plugin.id, release.version);
  const builds = await build(tree);
  console.log("BUILT", plugin.id, release.version);
  requirePatchedBuilds(patchPlan.apply, builds);
  verifyPatchedOutputs(tree,patchPlan.apply,patchRecords);
  const noticeResult=applyNotices(tree,path.basename(plugin.source.path),await files(tree),noticeTable,root,patchPlan.apply.map(p=>p.notice));
  if(bundlePlugins.has(path.basename(plugin.source.path))) {
    let audit=bundleAudits.get(tree);
    if(!audit) {const lock=(await files(tree)).find(p=>path.basename(p)==="package-lock.json");audit=lock?captureBundle(path.dirname(lock),tree):{schemaVersion:1,status:"UNCLEAR",gap:"No lockfile or original build linkage evidence",components:[],candidates:[],additional:[]};}
    const extra=audit.additional.join("\n\n---\n\n");delete audit.additional;
    audit.shippedFiles=(await files(tree)).filter(p=>/\.(html|wasm|woff2?|js|css)$/.test(p)&&!p.includes("/build/")).map(p=>({path:path.relative(tree,p),sha256:sha(fs.readFileSync(p))}));
    audit.licenceBanners=audit.shippedFiles.filter(f=>/\.(html|js|css)$/.test(f.path)).map(f=>({path:f.path,banners:(fs.readFileSync(path.join(tree,f.path),"utf8").match(/\/\*![\s\S]*?\*\//g)??[]).map(text=>({text,sha256:sha(Buffer.from(text))}))})).filter(f=>f.banners.length);
    if(extra) {const name=naming.additionalLicenses;if(fs.existsSync(path.join(tree,name)))throw Error("Additional licence collision");fs.writeFileSync(path.join(tree,name),extra);noticeResult.added[name]=sha(Buffer.from(extra));}
    audit.upstream={version:release.version,commit:release.commit,contentHash:release.contentHash};
    write(path.join(tree,"bundle-components.json"),audit);
  }
  const manifest = read(path.join(tree, naming.manifest));
  verifyLegal(legalEvidence,await Promise.all((await files(tree)).filter(legal).map(async p=>[path.relative(tree,p),await fsp.readFile(p)])),manifest.license,noticeResult.added);
  if (JSON.stringify(manifest.license) !== JSON.stringify(originalLicense))
    throw Error("Build changed manifest license");
  for (const [rel, bytes] of originalLegal)
    if (!bytes.equals(await fsp.readFile(path.join(tree, rel))))
      throw Error("Build changed legal file: " + rel);
  c.manifest.pluginManifestSchema.parse(manifest);
  // Unknown product-shaped residues fail closed, while legal bytes and third-party identities stay intact.
  for (const file of await files(tree)) {
    const rel = path.relative(tree, file);
    if (legal(rel) || rel==="bundle-components.json") continue;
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
  let hashed = await c.hash.hashPluginTree(tree);
  let mirrorRevision=null;
  const listed=currentCatalog.plugins.find(p=>p.id===id)?.releases.find(r=>r.version===record.version);
  if(listed && listed.contentHash!==hashed.hash) {
    if(derived)throw Error("Existing derived release bytes changed");
    let reused=false;
    for(const candidate of currentCatalog.plugins.find(p=>p.id===id)?.releases??[]) {
      const evidence=Object.values(previous.releases).find(p=>p.id===id&&p.record.commit===candidate.commit&&p.record.version===candidate.version&&p.upstream.commit===release.commit&&p.upstream.contentHash===release.contentHash&&p.mirrorRevision);
      if(!evidence)continue;
      manifest.version=candidate.version;write(path.join(tree,naming.manifest),manifest);
      const candidateHash=await c.hash.hashPluginTree(tree);
      if(candidateHash.ok&&candidateHash.hash===candidate.contentHash){record.version=candidate.version;hashed=candidateHash;mirrorRevision=evidence.mirrorRevision;reused=true;break;}
    }
    if(!reused) {
      const used=allocatedVersions.get(id)??new Set(); allocatedVersions.set(id,used);
      const version=mirrorVersion(release.version,used); used.add(version);
      mirrorRevision={sourceVersion:release.version,base:listed,policy:naming.revisionPolicy,noticeSetHash:sha(fs.readFileSync("added-notices.json")),mappingVersion:mapper.version,renameRevisionsHash:sha(fs.readFileSync("rename-revisions.json")),...(patchRecords.length?{patches:patchRecords.map(r=>({id:r.id,hash:r.hash}))}:{})};
      manifest.version=version;record.version=version;write(path.join(tree,naming.manifest),manifest);
      hashed=await c.hash.hashPluginTree(tree);
    }
  }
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
    legalSnapshot: legalEvidence,
    addedNotices: noticeResult.added,
    mirrorRevision,
    // Differs from upstream beyond the rename: the reviewed patches by id and hash, with file hashes.
    ...(patchRecords.length?{patches:patchRecords}:{}),
    ...(patchPlan.retired.length?{retiredPatches:patchPlan.retired.map(p=>p.id)}:{}),
    bundleStatus:fs.existsSync(path.join(tree,"bundle-components.json"))?read(path.join(tree,"bundle-components.json")):null,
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
      version: record.version,
      status: "CONVERTED_UNTESTED_RUNTIME",
      builds,
      omittedImages: omitted,
      ...(patchRecords.length?{patches:patchRecords.map(r=>r.id)}:{}),
      ...(patchPlan.retired.length?{retiredPatches:patchPlan.retired.map(p=>p.id)}:{}),
    },
  };
}
try {
  git("clone", "--quiet", process.env[fixtureUpstream] ?? official, path.join(temp, "upstream"));
  report.upstream = git("-C", path.join(temp, "upstream"), "rev-parse", "HEAD");
  const catalog = read(path.join(temp, "upstream", naming.originCatalog));
  const response = process.env[fixtureKills] ? null : await fetch(naming.bindings.upstreamRevocations, {
    signal: AbortSignal.timeout(30000),
  });
  if (response && !response.ok) throw Error("Upstream revocations unavailable: " + response.status);
  const upstreamKills = process.env[fixtureKills] ? read(process.env[fixtureKills]) : await response.json();
  if (
    upstreamKills.version !== 1 ||
    !Array.isArray(upstreamKills.plugins) ||
    !upstreamKills.generatedAt
  )
    throw Error("Invalid upstream revocations");
  const results = await Promise.all(
    catalog.plugins.map(async (plugin) => {
      const isRunner = mapper.mapText(plugin.id)===derivedRunner.plugin;
      const frozen = currentCatalog.plugins.find(p=>p.id===derivedRunner.plugin);
      const preserve = record => {
        const p=Object.values(previous.releases).find(p=>p.id===derivedRunner.plugin && p.record.version===record.version && p.record.commit===record.commit && p.record.contentHash===record.contentHash);
        if(!p)throw Error('Missing immutable Runner provenance');
        const r=structuredClone(p); delete r.tree; delete r.catalogArt; r.record=structuredClone(record); report.plugins.push(r.report); report.omittedImages.push(...(r.omittedArt??[])); return r;
      };
      if(isRunner && frozen) {
        const releases=frozen.releases.map(preserve);
        const source=plugin.releases.find(r=>r.version===derivedRunner.sourceVersion && r.commit===derivedRunner.sourceCommit && r.contentHash===derivedRunner.sourceContentHash);
        if(!source)throw Error('Pinned Runner base unavailable');
        if(!releases.some(r=>r.record.version===derivedRunner.version)) releases.unshift(await convert(plugin,source,derivedRunner));
        for(const release of plugin.releases) if(!frozen.releases.some(r=>r.version===release.version))
          report.plugins.push({id:plugin.id,version:release.version,status:'SKIPPED',reason:'New Runner source requires exact-hash mascot review and a new version'});
        return {plugin,releases};
      }
      const mappedId = mapper.mapText(plugin.id);
      const listedVersions = new Set((currentCatalog.plugins.find((p) => p.id === mappedId)?.releases ?? []).map((r) => r.version));
      const releases = await Promise.all(
        plugin.releases.map(async (release) => {
          try {
            const converted = await convert(plugin, release);
            if (isNewUpstreamRelease({ listedVersions, sourceVersion: release.version }) && !admit.has(pendingKey(mappedId, converted.record.version))) {
              // Converted and checked, but not listed: a release new upstream needs its own reviewed pull request.
              pending.push(pendingRecord({ id: mappedId, version: converted.record.version, upstreamPlugin: plugin, upstreamRelease: release, mirrorPath: mapper.mapPath(plugin.source.path), upstreamHead: report.upstream }));
              report.plugins.push({ id: mappedId, version: converted.record.version, status: PENDING_STATUS, reason: "New upstream release: listed only after its own reviewed pull request is merged" });
              return null;
            }
            return converted;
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
      const converted=releases.filter(Boolean);
      const old=currentCatalog.plugins.find(p=>p.id===mapper.mapText(plugin.id));
      for(const record of old?.releases??[]) {
        if(converted.some(r=>r.record.version===record.version))continue;
        const p=Object.values(previous.releases).find(p=>p.id===old.id && p.record.version===record.version && p.record.commit===record.commit && p.record.contentHash===record.contentHash);
        if(!p)throw Error("Missing immutable provenance: "+old.id);
        const kept=structuredClone(p);delete kept.tree;delete kept.catalogArt;kept.record=structuredClone(record);converted.push(kept);report.plugins.push(kept.report);
      }
      return { plugin, releases: converted };
    }),
  );
  const output = {
    catalogVersion: 2,
    name: `${naming.destination.visibleName} Official Plugins`,
    owner: naming.owner,
    plugins: [],
  };
  for (const { plugin, releases } of results) {
    const emitted = [];
    for (const r of releases) {
      if (r.tree) {
        // A cache revision must not move immutable pins whose converted record/bytes did not change.
        const withoutCommit = ({commit, images, ...record}) => record;
        const currentRecord = currentCatalog.plugins.find(p => p.id === r.id)?.releases.find(p => p.version === r.record.version);
        const stable = Object.values(previous.releases).find(p =>
          p.id === r.id && p.record.commit === currentRecord?.commit &&
          p.upstream?.commit === r.upstream.commit &&
          p.upstream?.contentHash === r.upstream.contentHash &&
          isDeepStrictEqual(withoutCommit(p.record), withoutCommit(r.record)));
        if (stable) {
          delete r.tree;
          delete r.catalogArt;
          r.record = {...structuredClone(currentRecord), images: r.record.images};
          provenance.releases[r.key] = r;
          report.plugins.push(r.report);
        }
      }
      if (r.tree) {
        for (const art of r.catalogArt) {
          await fsp.mkdir(path.dirname(art.target), { recursive: true });
          await fsp.copyFile(art.local, art.target);
          git("add", "--", art.target);
        }
        delete r.catalogArt;
        const dest = path.join(root, mapper.mapPath(plugin.source.path));
        await fsp.rm(dest, { recursive: true, force: true });
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.cp(r.tree, dest, { recursive: true });
        git("add", "--", mapper.mapPath(plugin.source.path));
        if (git("diff", "--cached", "--name-only"))
          git("commit", "-m", "Mirror " + r.id + " " + r.record.version);
        r.record.commit = git("rev-parse", "HEAD");
        delete r.tree;
        provenance.releases[r.key] = r;
        report.plugins.push(r.report);
      }
      const overlays=catalogOverrides(r.record,r.id,artReplacements,root);
      if(r.id===derivedRunner.plugin && r.record.version===derivedRunner.version && Object.keys(derivedRunner.catalogImages).length) {
        r.record.images=structuredClone(derivedRunner.catalogImages);
        for(const image of [r.record.images.cover,...(r.record.images.screenshots??[])].filter(Boolean)) {
          const entry=Object.values(artReplacements).find(e=>e.plugin===r.id && e.catalogOnly && e.sha256===image.sha256);
          if(!entry)throw Error('Unreviewed Runner catalog image');
          const bytes=fs.readFileSync(entry.path);
          if(sha(bytes)!==image.sha256)throw Error('Runner catalog image hash mismatch');
          overlays.push({local:entry.path,target:image.path});
        }
      }
      for(const art of overlays) {
        await fsp.mkdir(path.dirname(art.target),{recursive:true}); await fsp.copyFile(art.local,art.target); git('add','--',art.target);
      }
      if(provenance.releases[r.key]) provenance.releases[r.key].record=structuredClone(r.record);
      emitted.push(r.record);
    }
    if (emitted.length)
      output.plugins.push({
        ...mapJSON(plugin),
        source: {
          kind: "git",
          url: destination,
          ref: "main",
          path: mapper.mapPath(plugin.source.path),
        },
        releases: emitted,
      });
  }
  // Revalidate every emitted pin, including legacy releases and Runner bypasses.
  for(const plugin of output.plugins)for(const release of plugin.releases) {
    const p=Object.values(provenance.releases).find(p=>p.id===plugin.id&&p.record.version===release.version&&p.record.commit===release.commit&&p.record.contentHash===release.contentHash);
    if(!p)throw Error("Missing legal provenance");
    const upstreamRepo=path.join(temp,"upstream");
    let snapshot=p.legalSnapshot;
    const exists=await exec("git",["-C",upstreamRepo,"cat-file","-e",p.upstream.commit]).then(()=>true,()=>false);
    if(exists) {
      const names=git("-C",upstreamRepo,"ls-tree","-r","--name-only",p.upstream.commit,"--",p.source.path).split("\n").filter(Boolean);
      const entries=names.filter(legal).map(n=>[n.slice(p.source.path.length+1),execFileSync("git",["-C",upstreamRepo,"show",p.upstream.commit+":"+n],{maxBuffer:100*1024*1024})]);
      const manifest=JSON.parse(git("-C",upstreamRepo,"show",p.upstream.commit+":"+p.source.path+"/"+naming.originManifest));
      snapshot=legalSnapshot(entries,manifest.license);
      if(p.legalSnapshot&&!isDeepStrictEqual(snapshot,p.legalSnapshot))throw Error("Stored legal evidence differs from upstream");
      p.legalSnapshot=snapshot;
    }
    if(!snapshot)throw Error("Upstream legal evidence unavailable");
    const names=git("ls-tree","-r","--name-only",release.commit,"--",plugin.source.path).split("\n").filter(Boolean);
    const entries=names.filter(legal).map(n=>[n.slice(plugin.source.path.length+1),execFileSync("git",["show",release.commit+":"+n],{maxBuffer:100*1024*1024})]);
    const manifest=JSON.parse(git("show",release.commit+":"+plugin.source.path+"/"+naming.manifest));
    verifyLegal(snapshot,entries,manifest.license,p.addedNotices??{});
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
  write(naming.catalog, output);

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
  write(naming.catalog, output);

  report.omittedImages = [
    ...new Map(
      report.omittedImages.map((i) => [i.plugin + ":" + i.path + ":" + i.shows, i]),
    ).values(),
  ];
  report.plugins.sort((a, b) => a.id.localeCompare(b.id) || a.version.localeCompare(b.version));
  report.omittedImages.sort((a, b) => (a.plugin + a.path).localeCompare(b.plugin + b.path));
  write("sync-report.json", report);
  const rootExportParents = legacyMarketplace(output);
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
  const scope="This license applies only to original "+naming.owner+" contributions. Mirrored plugins, third-party components and artwork remain subject to their respective licenses and copyright notices. No ownership of third-party material is claimed.";
  const rootLicense=fs.readFileSync("LICENSE","utf8");if(!rootLicense.startsWith(scope))fs.writeFileSync("LICENSE",scope+"\n\n"+rootLicense);
  write("licence-status.json",{releases:output.plugins.flatMap(plugin=>plugin.releases.map(release=>{const p=Object.values(provenance.releases).find(p=>p.id===plugin.id&&p.record.version===release.version&&p.record.commit===release.commit);return {plugin:plugin.id,version:release.version,commit:release.commit,status:p?.bundleStatus?.status??(bundlePlugins.has(path.basename(plugin.source.path))?"UNCLEAR_LEGACY_PIN":"NOT_APPLICABLE"),gap:p?.bundleStatus?.gap??(bundlePlugins.has(path.basename(plugin.source.path))?"Immutable legacy release predates bundle inventory":null)};}))});
  git("add","LICENSE","licence-status.json");
  writeArtNotice(output,provenance,artReplacements,derivedRunner,path.join(temp,"upstream"));
  git("add","art/NOTICE.md");
  git(
    "add",
    "legacy-pins.json",
    naming.catalog,
    naming.marketplace,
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
        `Update ${naming.destination.visibleName} catalog and root exports`,
      );
      git("update-ref", "HEAD", commit, previousHead);
    } else git("commit", "-m", `Update ${naming.destination.visibleName} catalog and provenance`);
  }
  if (pendingOut) {
    pending.sort((a, b) => a.key.localeCompare(b.key));
    fs.writeFileSync(pendingOut, JSON.stringify({ schema: 1, upstreamHead: report.upstream, releases: pending }, null, 2) + "\n");
  }
  for (const k of admit) if (!output.plugins.some((p) => p.releases.some((r) => pendingKey(p.id, r.version) === k))) console.log("ADMITTED_NOT_LISTED", k);
  console.log(
    JSON.stringify({
      pending: pending.map((r) => r.key),
      published: output.plugins.length,
      skipped: report.plugins.filter((p) => p.status === "SKIPPED").length,
    }),
  );
} finally {
  await fsp.rm(temp, { recursive: true, force: true });
}
