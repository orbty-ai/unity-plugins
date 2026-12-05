import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import c from '../vendor/contracts.cjs';
const [repo, snapshotPath] = process.argv.slice(2);
const raw=JSON.parse(await fs.readFile(snapshotPath,'utf8'));
const parsed=c.catalog.pluginCatalogSchema.parse(raw);
assert.equal(parsed.plugins.length,raw.plugins.length);
c.provenance.validateMarketplaceProvenance({source:{url:'https://github.com/orbty-ai/unity-community-plugins.git'}},{marketplace:parsed});
const chosen=[];
for(const execution of ['data','sandboxed-ui','trusted-worker','declarative']) {
  const p=raw.plugins.find(p=>p.releases[0].execution===execution);
  if(p) chosen.push(p);
}
for(const p of raw.plugins) if(chosen.length<10&&!chosen.includes(p)) chosen.push(p);
assert.equal(chosen.length,10,'Need ten validated plugins');
const base=await fs.mkdtemp(path.join(os.tmpdir(),'unity-community-sample-'));
try {
  const results=await Promise.all(chosen.map(async plugin=>{
    const release=plugin.releases[0];
    const dir=path.join(base,plugin.id), stage=path.join(dir,'stage');
    await fs.mkdir(stage,{recursive:true});
    const bytes=execFileSync('git',['-C',repo,'archive',release.commit,plugin.source.path],{maxBuffer:100*1024*1024});
    execFileSync('tar',['-x','-C',stage],{input:bytes});
    const root=path.join(stage,plugin.source.path);
    c.manifest.pluginManifestSchema.parse(JSON.parse(await fs.readFile(path.join(root,'unity-plugin.json'),'utf8')));
    const result=await c.installer.installStagedPluginTree({pluginsDir:path.join(dir,'profile'),stagingDir:root,hostVersion:'1.5.2',identity:{pluginKey:plugin.id},resolvedCommit:release.commit,release,source:{kind:'marketplace',marketplace:{url:'https://github.com/orbty-ai/unity-community-plugins.git',ref:'main',resolvedCommit:release.commit},plugin:plugin.source}});
    assert.ok(result.ok,plugin.id+': '+result.error);
    assert.equal(result.contentHash,release.contentHash);
    return {id:plugin.id,execution:release.execution,status:'PARSER_PROVENANCE_MANIFEST_INSTALLER_PASS'};
  }));
  console.log(JSON.stringify(results,null,2));
} finally {await fs.rm(base,{recursive:true,force:true});}
