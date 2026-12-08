import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { names } from './identity.mjs';
import { checkUpstreamRecord, pendingRecord } from './pending-releases.mjs';

test('record checked against independently fetched catalog, not its own entry', () => {
  const url = 'https://github.com/official/plugins.git';
  const plugin = { id: 'upstream.example', source: { url, path: 'plugins/example' }, releases: [{ version: '1.0.0', commit: 'a'.repeat(40), contentHash: 'b'.repeat(64) }] };
  const record = pendingRecord({ id: 'mirror.example', version: '1.0.0', upstreamPlugin: plugin, upstreamRelease: plugin.releases[0], mirrorPath: plugin.source.path, upstreamHead: 'c'.repeat(40) });
  checkUpstreamRecord(record, { plugins: [plugin] }, url);
  for (const mutate of [r => { r.upstream.commit = r.upstream.catalogEntry.commit = 'd'.repeat(40); }, r => { r.upstream.repository = 'https://evil.invalid'; }, r => { r.upstream.path = 'plugins/other'; }, r => { r.upstream.id = 'invented'; }]) {
    const changed = structuredClone(record); mutate(changed);
    assert.throws(() => checkUpstreamRecord(changed, { plugins: [plugin] }, url), /pinned upstream catalog/);
  }
});

test('trusted publish verifier refuses swapped release, source, tree and locks; legacy releases unchanged', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-lock-test-'));
  const git = (...a) => execFileSync('git', a, { cwd: tmp, encoding: 'utf8' }).trim();
  const write = (f, v) => fs.writeFileSync(path.join(tmp, f), typeof v === 'string' ? v : JSON.stringify(v));
  const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
  const verify = (base) => execFileSync(process.execPath, [path.resolve('scripts/reviewed-releases.mjs'), base, 'HEAD'], { cwd: tmp, encoding: 'utf8', stdio: 'pipe' });
  try {
    git('init', '-q'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.invalid');
    fs.mkdirSync(path.join(tmp, 'plugins/example'), { recursive: true });
    write('plugins/example/data.txt', 'reviewed');
    const pin = commit();
    const release = { version: '1.0.0', commit: pin, contentHash: 'a'.repeat(64) };
    const source = { path: 'plugins/example', url: 'https://mirror.invalid' };
    const catalog = { plugins: [{ id: 'example', source, releases: [release] }] };
    const locks = { 'example@1.0.0': { source, release, tree: git('rev-parse', pin + ':plugins/example') } };
    write(names.catalog, catalog); write('reviewed-releases.json', locks);
    write('provenance.json', { releases: {} }); write('derived-runner-release.json', {});
    const base = commit();
    assert.match(verify(base), /Verified reviewed releases: 1/);
    assert.throws(() => execFileSync(process.execPath, [path.resolve('scripts/reviewed-releases.mjs'), base, 'HEAD'], {
      cwd: tmp, env: { ...process.env, VALIDATED_HEAD: 'f'.repeat(40) }, stdio: 'pipe',
    }), /Validated bundle head differs/);
    const cases = [
      () => { const c = structuredClone(catalog); c.plugins[0].releases.push({ ...release, version: '9.9.9' }); write(names.catalog, c); },
      () => { const c = structuredClone(catalog); c.plugins[0].releases[0].contentHash = 'f'.repeat(64); write(names.catalog, c); },
      () => { const c = structuredClone(catalog); c.plugins[0].source.url = 'https://evil.invalid'; write(names.catalog, c); },
      () => { write('reviewed-releases.json', {}); },
      () => { write('plugins/example/data.txt', 'swapped'); const swapped = commit(); const c = structuredClone(catalog); c.plugins[0].releases[0].commit = swapped; write(names.catalog, c); },
    ];
    for (const mutate of cases) {
      git('reset', '--hard', base); mutate(); commit();
      assert.throws(() => verify(base), /Reviewed (release differs|locks changed)|Unreviewed upstream release/);
    }
    git('reset', '--hard', base); write('reviewed-releases.json', {}); const legacy = commit();
    const c = structuredClone(catalog); c.plugins[0].releases[0].contentHash = 'f'.repeat(64); write(names.catalog, c); commit();
    assert.match(verify(legacy), /Verified reviewed releases: 0/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
