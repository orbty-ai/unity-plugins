import { test } from "node:test";
import assert from "node:assert/strict";
import { admitNewUpstreamRelease } from "./upstream-admission.mjs";

const upstreamCatalog = {
  plugins: [{
    id: "upstream.catppuccin-theme",
    source: { kind: "git", path: "plugins/catppuccin-theme" },
    releases: [
      { version: "1.1.0", commit: "a".repeat(40), contentHash: "1".repeat(64) },
      { version: "1.0.0", commit: "b".repeat(40), contentHash: "2".repeat(64) },
    ],
  }],
};
const release = { version: "1.1.0", commit: "c".repeat(40), contentHash: "3".repeat(64) };
const provenance = {
  record: { ...release },
  source: { path: "plugins/catppuccin-theme" },
  upstream: { commit: "a".repeat(40), contentHash: "1".repeat(64) },
};
const baselinePlugin = { releases: [{ version: "1.0.0" }] };
const args = (over = {}) => ({ pluginId: "mirror.catppuccin-theme", release, provenance, upstreamCatalog, baselinePlugin, ...over });

test("admits a new upstream release that is exactly what upstream lists", () => {
  assert.deepEqual(admitNewUpstreamRelease(args()), {
    id: "mirror.catppuccin-theme", version: "1.1.0", upstreamId: "upstream.catppuccin-theme",
    upstreamCommit: "a".repeat(40), upstreamContentHash: "1".repeat(64),
  });
  assert.equal(admitNewUpstreamRelease(args({ baselinePlugin: undefined })).version, "1.1.0");
});
test("refuses a release whose upstream evidence does not match", () => {
  const refuse = (over, why) => assert.throws(() => admitNewUpstreamRelease(args(over)), why);
  refuse({ provenance: undefined }, /no provenance/);
  refuse({ provenance: { ...provenance, mirrorRevision: { sourceVersion: "1.0.0" } } }, /mirror revision/);
  refuse({ provenance: { ...provenance, record: { ...release, commit: "d".repeat(40) } } }, /does not record this release/);
  refuse({ provenance: { ...provenance, record: { ...release, version: "1.0.9" } } }, /does not record this release/);
  refuse({ provenance: { ...provenance, record: { ...release, contentHash: "5".repeat(64) } } }, /does not record this release/);
  refuse({ baselinePlugin: { releases: [{ version: "1.1.0" }] } }, /already listed/);
  refuse({ provenance: { ...provenance, source: { path: "plugins/other" } } }, /does not list its source path/);
  refuse({ release: { ...release, version: "1.2.0" }, provenance: { ...provenance, record: { ...release, version: "1.2.0" } } }, /does not list this version/);
  refuse({ provenance: { ...provenance, upstream: { ...provenance.upstream, commit: "e".repeat(40) } } }, /differs from what the sync converted/);
  refuse({ provenance: { ...provenance, upstream: { ...provenance.upstream, contentHash: "4".repeat(64) } } }, /differs from what the sync converted/);
});
