import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {captureBundle} from './bundle-components.mjs';
test('distinguishes linked bytes from lock candidates and copies exact locked package licence',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bundle-evidence-'));
  const write=(p,v)=>{fs.mkdirSync(path.dirname(path.join(dir,p)),{recursive:true});fs.writeFileSync(path.join(dir,p),typeof v==='string'?v:JSON.stringify(v));};
  try {
    write('package-lock.json',{packages:{'node_modules/example':{version:'1.2.3'},'node_modules/unused':{version:'9.9.9'}}});
    write('node_modules/example/package.json',{name:'example',version:'1.2.3',license:'MIT'});
    write('node_modules/example/index.js','export const x=1;');write('node_modules/example/LICENSE','Full exact fixture licence\n');
    write('.unity-bundle-meta.json',{outputs:{bundle:{inputs:{'node_modules/example/index.js':{bytesInOutput:4},'node_modules/unused/index.js':{bytesInOutput:0}}}}});
    const audit=captureBundle(dir,dir,'');assert.equal(audit.components.length,1);
    assert.equal(audit.components[0].name,'example');assert.equal(audit.components[0].version,'1.2.3');
    assert.equal(audit.components[0].files[0].sha256.length,64);assert.ok(audit.additional[0].endsWith('Full exact fixture licence\n'));
    assert.equal(audit.candidates.find(p=>p.name==='unused').status,'UNCLEAR');
    write('package-lock.json',{packages:{'node_modules/example':{version:'1.2.3'},'node_modules/example/node_modules/example':{version:'0.8.0'}}});
    write('node_modules/example/node_modules/example/package.json',{name:'example',version:'0.8.0'});
    write('node_modules/example/node_modules/example/index.js','export const older=1;');
    write('node_modules/example/node_modules/example/LICENSE','Older version licence');
    write('.unity-bundle-meta.json',{outputs:{bundle:{inputs:{'node_modules/example/index.js':{bytesInOutput:4},'node_modules/example/node_modules/example/index.js':{bytesInOutput:5}}}}});
    const nested=captureBundle(dir,dir,'');assert.deepEqual(nested.components.map(c=>c.version).sort(),['0.8.0','1.2.3']);
    write('node_modules/example/package.json',{name:'example',version:'2.0.0'});assert.throws(()=>captureBundle(dir,dir),/differs from lock/);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
