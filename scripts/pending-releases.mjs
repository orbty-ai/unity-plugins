// Releases that are new upstream enter the mirror only through one reviewed pull request each (SYNC.md, "New
// upstream releases"). The scheduled sync converts such a release but does not list it: it reports it as
// PENDING_REVIEW and writes a machine-readable record. A separate, read-only job converts it alone on top of the
// validated catalog and uploads the result; a person's session then opens or updates the pull request with
// scripts/pending-release-pr.mjs. Only an explicit admission list (`<DESTINATION>_SYNC_ADMIT`, comma-separated
// `<mirror id>@<version>`) lets sync list such a release; nothing admits by pattern.
export const PENDING_STATUS = "PENDING_REVIEW";
export const RECORD_SCHEMA = 1;
const KEY = /^[a-z0-9][a-z0-9.-]*@\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const HEX40 = /^[0-9a-f]{40}$/, HEX64 = /^[0-9a-f]{64}$/;

export const pendingKey = (id, version) => `${id}@${version}`;

/** Parses the admission list; refuses anything but exact keys (no wildcard, no blanks). */
export function parseAdmit(value) {
  if (value === undefined || value === "") return new Set();
  const keys = value.split(",").map((s) => s.trim());
  for (const k of keys) if (!KEY.test(k)) throw Error("Invalid admission key: " + JSON.stringify(k));
  return new Set(keys);
}

/**
 * A converted upstream release is new when its source version is not listed for its mirror plugin. A mirror
 * revision of a listed version is not new (its source version is listed); the derived Runner is handled apart.
 */
export function isNewUpstreamRelease({ listedVersions, sourceVersion }) {
  return !listedVersions.has(sourceVersion);
}

/** The record the worker turns into a pull request. */
export function pendingRecord({ id, version, upstreamPlugin, upstreamRelease, mirrorPath, upstreamHead }) {
  const record = {
    schema: RECORD_SCHEMA,
    key: pendingKey(id, version),
    id,
    version,
    mirrorPath,
    upstream: {
      id: upstreamPlugin.id,
      repository: upstreamPlugin.source.url,
      path: upstreamPlugin.source.path,
      head: upstreamHead,
      commit: upstreamRelease.commit,
      contentHash: upstreamRelease.contentHash,
      catalogEntry: upstreamRelease,
    },
  };
  validatePendingRecord(record);
  return record;
}

export function validatePendingRecord(r) {
  const fail = (why) => { throw Error("Invalid pending record " + (r?.key ?? "") + ": " + why); };
  if (r?.schema !== RECORD_SCHEMA) fail("schema");
  if (!KEY.test(r.key ?? "") || r.key !== pendingKey(r.id, r.version)) fail("key");
  if (typeof r.mirrorPath !== "string" || !/^plugins\/[a-z0-9][a-z0-9-]*$/.test(r.mirrorPath)) fail("mirrorPath");
  const u = r.upstream ?? {};
  if (!HEX40.test(u.commit ?? "") || !HEX64.test(u.contentHash ?? "")) fail("upstream commit or content hash");
  if (u.head !== undefined && !HEX40.test(u.head)) fail("upstream head");
  if (typeof u.path !== "string" || !u.path.startsWith("plugins/")) fail("upstream path");
  const e = u.catalogEntry ?? {};
  if (e.version !== r.version || e.commit !== u.commit || e.contentHash !== u.contentHash) fail("catalog entry differs from the record");
  return r;
}

export const branchName = (key) => "upstream-release/" + key.replace("@", "-");

// Files a per-release pull request may change besides the release's own plugin tree and assets.
export const generatedFiles = (naming) => new Set([
  naming.catalog, naming.marketplace, "provenance.json", "legacy-pins.json", "licence-status.json",
  "sync-report.json", "art/NOTICE.md",
]);

/**
 * Checks a per-release result against the base it must extend: every base release unchanged, exactly the one
 * pending release added, and no change outside its plugin tree, catalog assets and `generated` files.
 */
export function checkPendingResult({ record, baseCatalog, headCatalog, changedPaths, generated }) {
  const errors = [];
  const index = (cat) => new Map(cat.plugins.flatMap((p) => p.releases.map((r) => [pendingKey(p.id, r.version), { p, r }])));
  const base = index(baseCatalog), head = index(headCatalog);
  const withoutPlugins = ({plugins, ...rest}) => rest;
  if (JSON.stringify(withoutPlugins(baseCatalog)) !== JSON.stringify(withoutPlugins(headCatalog))) errors.push('catalog metadata changed');
  for (const p of headCatalog.plugins)
    if (!baseCatalog.plugins.some(x => x.id === p.id) && p.id !== record.id) errors.push('unexpected plugin: ' + p.id);
  for (const plugin of baseCatalog.plugins) {
    const now = headCatalog.plugins.find(p => p.id === plugin.id);
    const metadata = ({ releases, ...rest }) => rest;
    if (!now || JSON.stringify(metadata(now)) !== JSON.stringify(metadata(plugin))) errors.push("plugin metadata changed: " + plugin.id);
  }
  for (const [k, { r }] of base) {
    const now = head.get(k)?.r;
    if (!now) errors.push("listed release missing: " + k);
    else if (JSON.stringify(now) !== JSON.stringify(r)) errors.push("listed release changed: " + k);
  }
  const added = [...head.keys()].filter((k) => !base.has(k));
  if (added.length !== 1 || added[0] !== record.key) errors.push("added releases: " + JSON.stringify(added));
  const entry = head.get(record.key);
  if (entry && entry.p.source?.path !== record.mirrorPath) errors.push("mirror path differs: " + entry.p.source?.path);
  const assets = new Set(releaseImages(entry?.r).map(x => x.path));
  for (const f of changedPaths) {
    if (f.startsWith(record.mirrorPath + "/") || assets.has(f) || generated.has(f)) continue;
    errors.push("change outside the release: " + f);
  }
  return { added, errors };
}

/** Fills the pull request template; every placeholder must be supplied. */
export function renderTemplate(template, values) {
  const out = template.replace(/\{\{([A-Z_]+)\}\}/g, (m, name) => {
    if (!(name in values)) throw Error("Template value missing: " + name);
    return String(values[name]);
  });
  return out;
}

export function releaseImages(release) {
  return [release?.images?.cover, release?.images?.icon, ...(release?.images?.screenshots ?? [])].filter(Boolean);
}

export function checkUpstreamRecord(record, catalog, repository) {
  validatePendingRecord(record);
  const p = catalog.plugins.find(p => p.id === record.upstream.id);
  const r = p?.releases.find(r => r.version === record.version);
  if (record.upstream.repository !== repository || p?.source?.url !== repository ||
      p?.source?.path !== record.upstream.path || !r ||
      JSON.stringify(r) !== JSON.stringify(record.upstream.catalogEntry))
    throw Error("REFUSED: record differs from pinned upstream catalog");
}

/**
 * Fetches the record's pinned upstream head. GitHub serves any commit of a fork network through the
 * upstream URL, so the head must also be reachable from the upstream default branch.
 */
export function fetchUpstreamHead(git, url, head) {
  git("fetch", "--quiet", url, head);
  git("fetch", "--quiet", url, "HEAD");
  const tip = git("rev-parse", "FETCH_HEAD");
  try { git("merge-base", "--is-ancestor", head, tip); }
  catch { throw Error("REFUSED: pinned upstream head is not on the upstream default branch"); }
  return head;
}
