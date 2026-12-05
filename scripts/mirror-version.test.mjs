import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import c from '../vendor/contracts.cjs';
import {compareAppVersions} from '../evidence/app/app-version.ts';
import {mirrorVersion} from './mirror-version.mjs';
test('real Unity parser and release selector accept revision; real updater comparator orders next stable above it',()=>{
  const version=mirrorVersion('1.0.0',new Set());
  assert.equal(version,'1.0.1-unity.1');
  assert.ok(compareAppVersions(version,'1.0.0')>0);
  assert.ok(compareAppVersions('1.0.1',version)>0);
  const manifest=JSON.parse(fs.readFileSync('plugins/nord-theme/unity-plugin.json'));
  c.manifest.pluginManifestSchema.parse({...manifest,version});
  const catalog=JSON.parse(fs.readFileSync('unity-catalog.json'));
  const release={...catalog.plugins[0].releases[0],version};
  assert.equal(c.catalog.selectPluginCatalogRelease([release],'1.5.2').version,version);
  assert.equal(mirrorVersion('1.0.0',new Set([version])),'1.0.1-unity.2');
});
