// Mirror-side source patches (plugin-patches.json, documented in PATCHES.md). A patch is a reviewed,
// exact text edit of a converted plugin's source, applied after the generic rename and before the
// rebuild, plus the exact change it must produce in each rebuilt output. Nothing is guessed: an edit
// whose anchor is not found exactly once fails the release (SKIPPED, reported), and so does a rebuilt
// output that does not show the patched form. A patch is retired explicitly (`retired.fromVersion`),
// never silently dropped.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { isLegal } from "./legal-integrity.mjs";

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const count = (text, needle) => text.split(needle).length - 1;

/** Numeric x.y.z comparison of upstream source versions (prerelease ignored). */
export function compareSourceVersions(a, b) {
  const parse = (v) => {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
    if (!m) throw Error("Unsupported version: " + v);
    return m.slice(1).map(Number);
  };
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

export const patchHash = (patch) => sha(JSON.stringify(patch));

export function loadPatches(spec) {
  const ids = new Set();
  for (const p of spec.patches) {
    if (!/^[a-z0-9-]+$/.test(p.id ?? "") || ids.has(p.id)) throw Error("Bad or duplicate patch id: " + p.id);
    ids.add(p.id);
    for (const key of ["plugin", "fromVersion", "reason", "notice"])
      if (typeof p[key] !== "string" || !p[key]) throw Error(`Patch ${p.id} needs ${key}`);
    compareSourceVersions(p.fromVersion, p.fromVersion);
    if (!Array.isArray(p.edits) || !p.edits.length) throw Error(`Patch ${p.id} needs edits`);
    if (!Array.isArray(p.outputs) || !p.outputs.length) throw Error(`Patch ${p.id} needs outputs`);
    for (const e of [...p.edits, ...(p.outputs ?? [])]) {
      if (!e.file || e.file.includes("..") || e.file.includes("\\") || path.isAbsolute(e.file) || isLegal(e.file)) throw Error(`Patch ${p.id}: unsafe file ${e.file}`);
      if (typeof e.find !== "string" || !e.find || typeof e.replace !== "string" || e.find === e.replace)
        throw Error(`Patch ${p.id}: ${e.file} needs distinct find/replace`);
    }
    if (p.retired) {
      if (!p.retired.reason) throw Error(`Patch ${p.id}: retirement needs a reason`);
      compareSourceVersions(p.retired.fromVersion, p.fromVersion);
    }
  }
  return spec.patches;
}

/** The patches for one upstream release: those to apply, and those retired for it (reported). */
export function patchesFor(patches, pluginId, version) {
  const apply = [], retired = [];
  for (const p of patches) {
    if (p.plugin !== pluginId || compareSourceVersions(version, p.fromVersion) < 0) continue;
    if (p.retired && compareSourceVersions(version, p.retired.fromVersion) >= 0) retired.push(p);
    else apply.push(p);
  }
  return { apply, retired };
}

export class PatchError extends Error {}

export function requirePatchedBuilds(patches, builds) {
  if (patches.length && (!builds.length || builds.some(b => b.mode !== "REBUILT_REPRODUCIBLE")))
    throw new PatchError("PATCH_NOT_REBUILT: patched release requires successful reproducible builds");
}

function safeTarget(tree, rel) {
  if (path.isAbsolute(rel) || rel.includes("..") || rel.includes("\\") || isLegal(rel))
    throw new PatchError(`PATCH_DRIFTED unsafe target: ${rel}`);
  let current = tree;
  for (const component of rel.split("/")) {
    current = path.join(current, component);
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink())
      throw new PatchError(`PATCH_DRIFTED symlink target: ${rel}`);
  }
  return current;
}

/** Applies every edit, all or nothing; returns per-file hashes for provenance. */
export function applySourcePatches(tree, patches) {
  const planned = new Map(), records = [];
  for (const p of patches) {
    const edits = [];
    for (const e of p.edits) {
      const file = safeTarget(tree, e.file);
      const text = planned.get(file) ?? (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
      if (text === null) throw new PatchError(`PATCH_DRIFTED ${p.id}: ${e.file} is missing`);
      // Upstream already shipping the patched form (or a declared sign of its own fix) is reported, never
      // patched twice: the patch has to be retired explicitly.
      if (text.includes(e.replace) || (p.fixedWhen ?? []).some((s) => text.includes(s)))
        throw new PatchError(`PATCH_UPSTREAM_FIXED ${p.id}: ${e.file} already has the fix upstream; retire the patch (PATCHES.md)`);
      const found = count(text, e.find);
      if (found !== 1) throw new PatchError(`PATCH_DRIFTED ${p.id}: ${e.file} anchor found ${found} times, expected exactly 1`);
      const after = text.replace(e.find, () => e.replace);
      planned.set(file, after);
      edits.push({ file: e.file, before: sha(text), after: sha(after) });
    }
    records.push({ id: p.id, hash: patchHash(p), edits });
  }
  for (const [file, text] of planned) fs.writeFileSync(file, text);
  return records;
}

/** After the rebuild: every declared output shows the patched form exactly once, never the original. */
export function verifyPatchedOutputs(tree, patches, records) {
  for (const p of patches) {
    const record = records.find((r) => r.id === p.id);
    record.outputs = [];
    for (const o of p.outputs ?? []) {
      const file = safeTarget(tree, o.file);
      const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      // The original form is gone (or, for an insertion, is the one anchor inside the patched form).
      if (count(text, o.replace) !== 1 || count(text, o.find) !== (o.replace.includes(o.find) ? 1 : 0))
        throw new PatchError(`PATCH_NOT_REBUILT ${p.id}: ${o.file} does not show the patched form; nothing published`);
      record.outputs.push({ file: o.file, sha256: sha(text) });
    }
  }
  return records;
}

/**
 * Review gate: `after` must equal `before` with the reviewed renames applied and then, for this
 * file, each recorded patch's edit or output replaced exactly once. Returns what explained it.
 */
export function explainRevisionFile(before, after, rel, renames, patches) {
  let text = Buffer.from(before).toString("latin1");
  const used = [];
  for (const r of renames) {
    if (!text.includes(r.before)) continue;
    text = text.replaceAll(r.before, r.after);
    used.push(r.id);
  }
  for (const p of patches) {
    for (const e of [...p.edits, ...(p.outputs ?? [])].filter((e) => e.file === rel)) {
      const find = Buffer.from(e.find).toString("latin1"), replace = Buffer.from(e.replace).toString("latin1");
      if (count(text, find) !== 1) return null;
      text = text.replace(find, () => replace);
      used.push(p.id);
    }
  }
  return used.length && text === Buffer.from(after).toString("latin1") ? used : null;
}
