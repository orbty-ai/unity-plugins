// End to end through scripts/sync.mjs with a local upstream: a mirror patch applies, a drifted target
// and an upstream fix are SKIPPED and reported while the listed release stays, retirement is explicit,
// and a rerun changes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import hasher from '../vendor/upstream-hash.cjs';
const root = process.cwd();
const git = (cwd, ...args) => execFileSync('git', args, {cwd,timeout:120000,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const read = async p => JSON.parse(await fs.readFile(p,'utf8'));
const write = (p,v) => fs.writeFile(p, JSON.stringify(v,null,2)+'\n');
test('mirror patch: applies, drift and upstream fix are skipped and reported, retirement, idempotence', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'sync-patch-fixtures-'));
  try {
    const upstream=path.join(temp,'upstream'), mirror=path.join(temp,'mirror'), kills=path.join(temp,'kills.json');
    git(temp,'clone','--quiet','https://github.com/stablyai/orca-plugins.git',upstream);
    git(temp,'clone','--quiet',root,mirror);
    for(const repo of [upstream,mirror]) { git(repo,'config','user.name','Fixture'); git(repo,'config','user.email','fixture@example.test'); }
    const catalog=await read(path.join(upstream,'orca-catalog.json'));
    const original=catalog.plugins.find(p=>p.source.path==='plugins/midnight-theme');
    const plugin=structuredClone(original);
    plugin.id='stablyai.orca-patch-fixture'; plugin.source.path='plugins/patch-fixture'; delete plugin.images; plugin.releases=[];
    const tree=path.join(upstream,plugin.source.path);
    await fs.cp(path.join(upstream,original.source.path),tree,{recursive:true});
    const manifest=await read(path.join(tree,'orca-plugin.json'));
    manifest.id='orca-patch-fixture'; delete manifest.cover; delete manifest.icon; delete manifest.screenshots;
    const release=async (version,css)=>{
      manifest.version=version; await write(path.join(tree,'orca-plugin.json'),manifest);
      await fs.writeFile(path.join(tree,'patch-target.css'),css);
      git(upstream,'add','.'); git(upstream,'commit','-qm',version);
      const hash=await hasher.hashPluginTree(tree); assert.ok(hash.ok);
      const r={...original.releases[0],version,commit:git(upstream,'rev-parse','HEAD'),contentHash:hash.hash}; delete r.images;
      plugin.releases.unshift(r);
      await write(path.join(upstream,'orca-catalog.json'),{...catalog,plugins:[plugin]});
      git(upstream,'add','.'); git(upstream,'commit','-qm','catalog '+version);
    };
    await write(path.join(tree,"package.json"),{name:"patch-fixture",version:"1.0.0",scripts:{build:"node build.cjs"}});
    await write(path.join(tree,"package-lock.json"),{name:"patch-fixture",version:"1.0.0",lockfileVersion:3,packages:{"":{name:"patch-fixture",version:"1.0.0"}}});
    await fs.writeFile(path.join(tree,"build.cjs"),"require(\"node:fs\").copyFileSync(\"patch-target.css\",\"patch-output.css\");");
    const patchDef={id:'fixture-hint',plugin:'orbty-ai.unity-patch-fixture',fromVersion:'0.0.1',reason:'fixture',notice:'fixture-hint: patch-target.css keeps the hint in place.',
      outputs:[{file:"patch-output.css",find:".hint[hidden] { display: none; }",replace:".hint[hidden] { visibility: hidden; }"}],
      edits:[{file:'patch-target.css',find:'.hint[hidden] { display: none; }',replace:'.hint[hidden] { visibility: hidden; }'}]};
    const setPatches=async patches=>{await write(path.join(mirror,'plugin-patches.json'),{about:'fixture',patches});git(mirror,'add','plugin-patches.json');git(mirror,'commit','-qm','fixture patches');};
    await setPatches([patchDef]);
    await write(kills,{version:1,generatedAt:new Date().toISOString(),plugins:[]});
    const run=()=>execFileSync(process.execPath,['scripts/sync.mjs'],{cwd:mirror,env:{...process.env,UNITY_SYNC_FIXTURE_UPSTREAM:upstream,UNITY_SYNC_FIXTURE_KILLS:kills,UNITY_SYNC_ADMIT:['0.0.1','0.0.2','0.0.3'].map(v=>'orbty-ai.unity-patch-fixture@'+v).join(',')},timeout:120000,maxBuffer:8*1024*1024,stdio:['ignore','ignore','inherit']});
    const state=async()=>({catalog:await read(path.join(mirror,'unity-catalog.json')),report:await read(path.join(mirror,'sync-report.json')),provenance:await read(path.join(mirror,'provenance.json'))});
    const shown=(commit,file)=>git(mirror,'show',`${commit}:plugins/patch-fixture/${file}`);

    // 1. The patch applies; provenance and the plugin's mirror notice name it.
    await release('0.0.1','.hint[hidden] { display: none; }\n');
    run();
    let s=await state();
    const listed=s.catalog.plugins[0].releases.find(r=>r.version==='0.0.1');
    assert.equal(shown(listed.commit,'patch-target.css'),'.hint[hidden] { visibility: hidden; }');
    assert.match(shown(listed.commit,'UNITY_MODIFICATIONS_NOTICE.txt'),/differs from the upstream release beyond the identifier rename[\s\S]*fixture-hint/);
    const prov=Object.values(s.provenance.releases).find(p=>p.id==='orbty-ai.unity-patch-fixture'&&p.record.commit===listed.commit);
    assert.deepEqual(prov.patches.map(p=>p.id),['fixture-hint']);
    assert.ok(s.report.plugins.find(p=>p.version==='0.0.1').patches.includes('fixture-hint'));

    // 2. A drifted target: the new release is SKIPPED and reported; the listed one stays.
    await release('0.0.2','.hint[hidden] { display: none !important; }\n');
    run(); s=await state();
    assert.match(s.report.plugins.find(p=>p.version==='0.0.2').reason,/PATCH_DRIFTED fixture-hint/);
    assert.deepEqual(s.catalog.plugins[0].releases.map(r=>r.version),['0.0.1']);
    assert.deepEqual(s.catalog.plugins[0].releases[0],listed);

    // 3. Upstream ships the fix: reported for explicit retirement, never patched twice.
    await release('0.0.3','.hint[hidden] { visibility: hidden; }\n');
    run(); s=await state();
    assert.match(s.report.plugins.find(p=>p.version==='0.0.3').reason,/PATCH_UPSTREAM_FIXED fixture-hint/);
    assert.deepEqual(s.catalog.plugins[0].releases.map(r=>r.version),['0.0.1']);

    // 4. Retired from 0.0.3: 0.0.3 is published as upstream ships it, 0.0.1 keeps its patched pin.
    await setPatches([{...patchDef,retired:{fromVersion:'0.0.3',reason:'fixed upstream in 0.0.3'}}]);
    run(); s=await state();
    const v3=s.catalog.plugins[0].releases.find(r=>r.version==='0.0.3');
    assert.ok(v3); assert.equal(shown(v3.commit,'patch-target.css'),'.hint[hidden] { visibility: hidden; }');
    assert.throws(()=>shown(v3.commit,'UNITY_MODIFICATIONS_NOTICE.txt'));
    assert.deepEqual(s.report.plugins.find(p=>p.version==='0.0.3').retiredPatches,['fixture-hint']);
    assert.deepEqual(s.catalog.plugins[0].releases.find(r=>r.version==='0.0.1'),listed);

    // 5. Idempotence: a rerun makes no commit.
    const head=git(mirror,'rev-parse','HEAD'); run(); assert.equal(git(mirror,'rev-parse','HEAD'),head);
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
});
