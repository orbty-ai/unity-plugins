import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import hasher from '../vendor/upstream-hash.cjs';
const root = process.cwd();
const git = (cwd, ...args) => (console.error("FIXTURE_GIT", args[0]), execFileSync('git', args, {cwd,timeout:120000,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim());
const read = async p => JSON.parse(await fs.readFile(p,'utf8'));
const write = (p,v) => fs.writeFile(p, JSON.stringify(v,null,2)+'\n');
test('new plugin, release, failure isolation, revocation and idempotence', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'sync-fixtures-'));
  try {
    const upstream=path.join(temp,'upstream'), mirror=path.join(temp,'mirror'), kills=path.join(temp,'kills.json');
    git(temp,'clone','--quiet','https://github.com/stablyai/orca-plugins.git',upstream);
    git(temp,'clone','--quiet',root,mirror);
    for(const repo of [upstream,mirror]) { git(repo,'config','user.name','Fixture'); git(repo,'config','user.email','fixture@example.test'); }
    const catalog=await read(path.join(upstream,'orca-catalog.json'));
    const original=catalog.plugins.find(p=>p.source.path==='plugins/midnight-theme');
    const plugin=structuredClone(original);
    plugin.id='stablyai.orca-review-fixture'; plugin.source.path='plugins/review-fixture';
    delete plugin.images;
    const tree=path.join(upstream,plugin.source.path);
    await fs.cp(path.join(upstream,original.source.path),tree,{recursive:true});
    const manifest=await read(path.join(tree,'orca-plugin.json'));
    manifest.id='orca-review-fixture'; delete manifest.cover; delete manifest.icon; delete manifest.screenshots;
    plugin.releases=[];
    for(const version of ['0.0.1','0.0.2']) {
      manifest.version=version; await write(path.join(tree,'orca-plugin.json'),manifest);
      git(upstream,'add','.'); git(upstream,'commit','-qm',version);
      const hash=await hasher.hashPluginTree(tree); assert.ok(hash.ok);
      const release={...original.releases[0],version,commit:git(upstream,'rev-parse','HEAD'),contentHash:hash.hash};
      delete release.images; plugin.releases.unshift(release);
    }
    const broken=structuredClone(plugin); broken.id='stablyai.orca-broken-fixture'; broken.releases[0].contentHash='0'.repeat(64); broken.releases=broken.releases.slice(0,1);
    const corrupt=structuredClone(plugin);corrupt.id='stablyai.orca-review-legal-fixture';corrupt.source.path='plugins/review-legal-fixture';
    const corruptTree=path.join(upstream,corrupt.source.path);
    await fs.cp(tree,corruptTree,{recursive:true});
    await write(path.join(corruptTree,'orca-plugin.json'),{...manifest,id:'orca-review-legal-fixture'});
    await fs.mkdir(path.join(corruptTree,'scripts'),{recursive:true});
    await fs.writeFile(path.join(corruptTree,'scripts/build.mjs'),"import fs from 'node:fs'; fs.writeFileSync('LICENSE', 'corrupted by build');\n");
    git(upstream,'add','.');git(upstream,'commit','-qm','corrupt legal fixture');
    const corruptHash=await hasher.hashPluginTree(corruptTree);assert.ok(corruptHash.ok);
    corrupt.releases=[{...plugin.releases[0],commit:git(upstream,'rev-parse','HEAD'),contentHash:corruptHash.hash}];
    await write(path.join(upstream,'orca-catalog.json'),{...catalog,plugins:[plugin,broken,corrupt]});
    git(upstream,'add','.');git(upstream,'commit','-qm','fixture catalog');
    await write(kills,{version:1,generatedAt:new Date().toISOString(),plugins:[]});
    const pendingOut=path.join(temp,'pending.json');
    const admitted=['0.0.1','0.0.2'].map(v=>'orbty-ai.unity-review-fixture@'+v).join(',');
    const run=(admit=admitted)=> (console.error("FIXTURE_SYNC"),execFileSync(process.execPath,['scripts/sync.mjs'],{cwd:mirror,env:{...process.env,UNITY_SYNC_FIXTURE_UPSTREAM:upstream,UNITY_SYNC_FIXTURE_KILLS:kills,UNITY_SYNC_ADMIT:admit,UNITY_SYNC_PENDING_OUT:pendingOut},timeout:120000,maxBuffer:8*1024*1024,stdio:"inherit"}));
    // New upstream releases are converted but never listed without an explicit admission: they are reported
    // PENDING_REVIEW and recorded for their pull requests; failing releases stay SKIPPED.
    run('');
    assert.equal((await read(path.join(mirror,'unity-catalog.json'))).plugins.length,0);
    const pendingReport=(await read(path.join(mirror,'sync-report.json'))).plugins.filter(p=>p.status==='PENDING_REVIEW');
    assert.deepEqual(pendingReport.map(p=>p.version).sort(),['0.0.1','0.0.2']);
    const records=(await read(pendingOut)).releases;
    assert.deepEqual(records.map(r=>r.key),['orbty-ai.unity-review-fixture@0.0.1','orbty-ai.unity-review-fixture@0.0.2']);
    for(const r of records){const u=plugin.releases.find(x=>x.version===r.version);assert.equal(r.upstream.commit,u.commit);assert.equal(r.upstream.contentHash,u.contentHash);assert.equal(r.mirrorPath,'plugins/review-fixture');}
    run();
    assert.deepEqual((await read(pendingOut)).releases,[]);
    const output=await read(path.join(mirror,'unity-catalog.json'));
    assert.equal(output.plugins.length,1);assert.equal(output.plugins[0].releases.length,2);
    assert.equal(output.plugins[0].id,'orbty-ai.unity-review-fixture');
    assert.ok((await read(path.join(mirror,'sync-report.json'))).plugins.some(p=>p.status==='SKIPPED'));
    assert.ok((await read(path.join(mirror,'sync-report.json'))).plugins.some(p=>p.id===corrupt.id && p.status==='SKIPPED' && p.reason.includes('legal file')));
    const head=git(mirror,'rev-parse','HEAD');run();assert.equal(git(mirror,'rev-parse','HEAD'),head);
    const branch=git(upstream,'branch','--show-current');
    git(upstream,'checkout','--orphan','rewritten');git(upstream,'add','.');git(upstream,'commit','-qm','rewritten history');
    git(upstream,'branch','-D',branch);git(upstream,'reflog','expire','--expire=now','--all');git(upstream,'gc','--prune=now');
    // Already verified immutable mirror pins remain installable even when the
    // source loses historical objects; no unverified new release is admitted.
    run();assert.deepEqual((await read(path.join(mirror,'unity-catalog.json'))).plugins,output.plugins);
    await write(kills,{version:1,generatedAt:new Date().toISOString(),plugins:[{pluginKey:plugin.id,reason:'fixture revocation'}]});
    run();assert.equal((await read(path.join(mirror,'unity-catalog.json'))).plugins.length,0);
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
});
