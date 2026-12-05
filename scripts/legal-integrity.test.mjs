import {test} from 'node:test';
import assert from 'node:assert/strict';
import {legalSnapshot,verifyLegal,digest} from './legal-integrity.mjs';
test('preserves notices including COPYRIGHT and refuses alterations, omissions and unknown additions',()=>{
  const entries=[['LICENSE',Buffer.from('MIT')],['sub/COPYRIGHT',Buffer.from('Author')]];
  const snapshot=legalSnapshot(entries,'MIT');
  verifyLegal(snapshot,entries,'MIT');
  const absent=legalSnapshot(entries,undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(absent)),absent);
  verifyLegal(absent,entries,undefined);
  assert.throws(()=>verifyLegal(absent,entries,null),/license changed/);
  assert.throws(()=>verifyLegal(snapshot,entries.slice(0,1),'MIT'),/altered or dropped/);
  assert.throws(()=>verifyLegal(snapshot,[entries[0],['sub/COPYRIGHT',Buffer.from('Other')]],'MIT'),/altered or dropped/);
  assert.throws(()=>verifyLegal(snapshot,entries,'ISC'),/license changed/);
  assert.throws(()=>verifyLegal(snapshot,[...entries,['NOTICE',Buffer.from('x')]],'MIT'),/Unrecorded/);
  const notice=Buffer.from('Added attribution');
  verifyLegal(snapshot,[...entries,['UNITY_ADDITIONAL_LICENSES.txt',notice]],'MIT',{'UNITY_ADDITIONAL_LICENSES.txt':digest(notice)});
  assert.throws(()=>verifyLegal(snapshot,entries,'MIT',{'UNITY_ADDITIONAL_LICENSES.txt':digest(notice)}),/altered or dropped/);
  verifyLegal(snapshot,entries,'MIT');
});

test("independent review: added notice mutations and arbitrary allowlist paths",()=>{
 const entries=[["LICENSE",Buffer.from("upstream unchanged")]];
 const snap=legalSnapshot(entries,"MIT"), good=Buffer.from("author attribution");
 const name="UNITY_ADDITIONAL_LICENSES.txt", additions={[name]:digest(good)};
 verifyLegal(snap,[...entries,[name,good]],"MIT",additions);
 assert.throws(()=>verifyLegal(snap,[...entries,[name,Buffer.from("changed")]],"MIT",additions),/altered or dropped/);
 assert.throws(()=>verifyLegal(snap,entries,"MIT",additions),/altered or dropped/);
 for(const bad of ["evil.js","nested/UNITY_ADDITIONAL_LICENSES.txt","../NOTICE","NOTICE"])
  assert.throws(()=>verifyLegal(snap,[...entries,[bad,good]],"MIT",{[bad]:digest(good)}),/Unrecognized mirror notice/);
 verifyLegal(snap,[...entries,[name,good]],"MIT",additions);
});
