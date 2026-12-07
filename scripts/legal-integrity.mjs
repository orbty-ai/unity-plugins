import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { names as naming } from './identity.mjs';
export const isLegal = p => /licen[cs]e|notice|copying|authors|copyright/i.test(path.basename(p));
export const digest = b => crypto.createHash('sha256').update(b).digest('hex');
export const ownedNames = new Set(['THIRD_PARTY_NOTICES.txt', naming.modificationsNotice, naming.additionalLicenses]);
export function legalSnapshot(entries, license) {
  return {...(license===undefined?{}:{license}), files:Object.fromEntries(entries.filter(([p])=>isLegal(p)).map(([p,b])=>[p,digest(b)]))};
}
export function verifyLegal(snapshot, entries, license, additions = {}) {
  assert.deepEqual(license,snapshot.license,'Manifest license changed');
  const actual=legalSnapshot(entries,license).files;
  for(const [name,hash] of Object.entries(snapshot.files)) assert.equal(actual[name],hash,'Upstream legal file altered or dropped: '+name);
  for(const [name,hash] of Object.entries(additions)) {
    assert.ok(ownedNames.has(name),'Unrecognized mirror notice: '+name);
    assert.ok(!(name in snapshot.files),'Mirror notice shadows upstream: '+name);
    assert.equal(actual[name],hash,'Mirror notice altered or dropped: '+name);
  }
  assert.deepEqual(Object.keys(actual).sort(),[...Object.keys(snapshot.files),...Object.keys(additions)].sort(),'Unrecorded legal file');
}
