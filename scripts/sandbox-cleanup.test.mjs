import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {runBuild} from './sandbox-build.mjs';
test('output overflow cannot leave a build modifying staging', async () => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'sandbox-cleanup-'));
  try {
    await assert.rejects(runBuild(root,'node',['-e',
      "const fs=require('node:fs');setInterval(()=>fs.writeFileSync('/plugin/marker',String(Date.now())),5);process.stdout.write('x'.repeat(1000000));"
    ],{cwd:root,maxBuffer:1024}));
    const read=()=>fs.readFile(path.join(root,'marker'),'utf8').catch(()=>null);
    const before=await read();await delay(200);assert.equal(await read(),before);
  } finally {await fs.rm(root,{recursive:true,force:true});}
});
