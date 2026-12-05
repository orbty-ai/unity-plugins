import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {assetReplacement,catalogOverrides} from './plugin-asset-replacements.mjs';
const replacements=JSON.parse(fs.readFileSync('plugin-asset-replacements.json'));
test('runtime assets bind original hash, plugin, target and reviewed output',()=>{
 for(const [originalHash,r] of Object.entries(replacements)) {
  const args={originalHash,plugin:r.plugin,target:r.target,replacements,root:process.cwd()};
  assert.equal(crypto.createHash('sha256').update(assetReplacement(args)).digest('hex'),r.sha256);
  for(const change of [{originalHash:'0'.repeat(64)},{plugin:'wrong'},{target:'different.js'}])assert.equal(assetReplacement({...args,...change}),null);
  assert.throws(()=>assetReplacement({...args,replacements:{[originalHash]:{...r,sha256:'0'.repeat(64)}}}),/hash mismatch/);
  assert.throws(()=>assetReplacement({...args,replacements:{[originalHash]:{...r,path:'../outside'}}}),/Unsafe/);
 }
});
test('catalog overlays preserve package pins and reject unsafe sources',()=>{
 const record={version:'1.0.0',commit:'a'.repeat(40),contentHash:'b'.repeat(64),images:{cover:{sha256:'c'.repeat(64)}}};
 const before=structuredClone(record);
 assert.deepEqual(catalogOverrides(record,'other',{},process.cwd()),[]);assert.deepEqual(record,before);
 assert.throws(()=>catalogOverrides(record,'p',{key:{plugin:'p',sha256:record.images.cover.sha256,catalogOverride:{path:'../outside'}}},process.cwd()),/Unsafe/);
});
