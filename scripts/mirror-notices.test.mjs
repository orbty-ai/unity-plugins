import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {applyNotices} from './mirror-notices.mjs';
test('derives Apache grammar coverage and preserves existing comments and notice bytes',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mirror-notices-'));
  try {
    const grammar=path.join(dir,'example.tmLanguage.json'),notice=path.join(dir,'example-LICENSE.txt');
    fs.writeFileSync(grammar,JSON.stringify({comment:'Original attribution',patterns:[]}));
    fs.writeFileSync(notice,'Source revision 123\nApache License\nFull preserved fixture text');
    const before=fs.readFileSync(notice);
    const result=applyNotices(dir,'example',[grammar,notice],{},dir);
    assert.deepEqual(fs.readFileSync(notice),before);
    assert.equal(JSON.parse(fs.readFileSync(grammar)).comment,'Original attribution\nModified from the upstream grammar; see the adjacent example-LICENSE.txt for the source revision and description of changes.');
    assert.deepEqual(result.changes,['example.tmLanguage.json']);
    assert.ok(result.added['UNITY_MODIFICATIONS_NOTICE.txt']);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
