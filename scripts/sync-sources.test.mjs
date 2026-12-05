import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configuredSource, validateInputPin } from './sync-sources.mjs';
test('community accepts pinned root trees without changing third-party identity', () => {
  const config = configuredSource('community');
  const plugin = { id: 'canhta.orcaffein', source: { url: config.inputRepository } };
  const pin = { commit: 'a'.repeat(40), contentHash: 'b'.repeat(64) };
  assert.deepEqual(validateInputPin(config, plugin, pin), { commit: pin.commit, path: '' });
  assert.equal(plugin.id, 'canhta.orcaffein');
  assert.throws(() => validateInputPin(config, { ...plugin, source: { url: 'https://example.com/repo' } }, pin));
  for (const path of ['../escape', '/absolute', 'a/../b', '--output=x', '--worktree-attributes', 'a\\b']) {
    assert.throws(() => validateInputPin(config, { ...plugin, source: { ...plugin.source, path } }, pin));
  }
  assert.throws(() => configuredSource('__proto__'));
});
