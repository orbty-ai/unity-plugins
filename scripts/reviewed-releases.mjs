// Run from the trusted checkout, never from downloaded Git objects.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { names } from './identity.mjs';
export const lockFile = 'reviewed-releases.json';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 100 * 1024 * 1024 }).trim();
const json = (ref, file) => JSON.parse(git('show', `${ref}:${file}`));
export function releaseLock(plugin, release) {
  return { source: plugin.source, release, tree: git('rev-parse', `${release.commit}:${plugin.source.path}`) };
}
export function verifyReviewedReleases(base, candidate) {
  if (process.env.VALIDATED_HEAD !== undefined)
    assert.equal(git('rev-parse', candidate), process.env.VALIDATED_HEAD, 'Validated bundle head differs');
  const locks = json(base, lockFile);
  assert.deepEqual(json(candidate, lockFile), locks, 'Reviewed locks changed in artifact');
  const catalog = json(candidate, names.catalog);
  const baseline = json(base, names.catalog);
  for (const p of catalog.plugins) for (const r of p.releases) {
    const old = baseline.plugins.find(x => x.id === p.id);
    if (old?.releases.some(x => x.version === r.version)) continue;
    // Existing automatic mirror revisions and the explicitly configured derived release keep
    // their existing gate. A new upstream version cannot be smuggled into the publish artifact.
    const provenance = Object.values(json(candidate, 'provenance.json').releases).find(x => x.id === p.id && x.record.commit === r.commit && x.record.contentHash === r.contentHash);
    const revision = provenance?.mirrorRevision;
    const derived = json(base, 'derived-runner-release.json');
    const prior = old?.releases.find(x => x.version === revision?.sourceVersion);
    const allowedRevision = prior && revision.policy === names.revisionPolicy &&
      JSON.stringify(prior) === JSON.stringify(revision.base) &&
      new RegExp('^\\d+\\.\\d+\\.\\d+-' + names.versionLabel + '\\.\\d+$').test(r.version);
    assert.ok(allowedRevision || (p.id === derived.plugin && r.version === derived.version), 'Unreviewed upstream release: ' + p.id + '@' + r.version);
  }
  for (const [key, lock] of Object.entries(locks)) {
    const p = catalog.plugins.find(p => p.id + '@' + lock.release.version === key);
    const r = p?.releases.find(r => r.version === lock.release.version);
    assert.ok(r, 'Reviewed release missing: ' + key);
    assert.deepEqual(releaseLock(p, r), lock, 'Reviewed release differs: ' + key);
    git('merge-base', '--is-ancestor', r.commit, candidate);
  }
  return Object.keys(locks).length;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log('Verified reviewed releases: ' + verifyReviewedReleases(process.argv[2] ?? 'HEAD', process.argv[3] ?? 'FETCH_HEAD'));
