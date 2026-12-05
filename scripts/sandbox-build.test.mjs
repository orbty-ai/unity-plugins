import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runBuild } from './sandbox-build.mjs';
test('upstream build cannot see runner credentials or persist outside staging', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sandbox-proof-'));
  process.env.UNITY_TEST_SECRET = 'sentinel-not-a-secret';
  try {
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({scripts:{build:'node probe.cjs'}}));
    await fs.writeFile(path.join(root, 'probe.cjs'), `
      const fs = require('node:fs'), assert = require('node:assert/strict');
      for (const key of ['UNITY_TEST_SECRET','GH_TOKEN','GITHUB_TOKEN','ACTIONS_RUNTIME_TOKEN']) assert.equal(process.env[key], undefined);
      for (const p of ['/var/run/docker.sock','/home/runner/work','/github/home']) assert.equal(fs.existsSync(p), false);
      assert.throws(() => fs.writeFileSync('/runner-persistence', 'bad'));
      fs.writeFileSync('/plugin/result', 'isolated');
    `);
    await runBuild(root, 'npm', ['run', 'build'], {cwd:root,maxBuffer:1024*1024});
    assert.equal(await fs.readFile(path.join(root,'result'),'utf8'),'isolated');
  } finally {
    delete process.env.UNITY_TEST_SECRET;
    await fs.rm(root,{recursive:true,force:true});
  }
});
