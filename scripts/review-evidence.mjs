import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { runBuild } from './sandbox-build.mjs';
const git=(...a)=>execFileSync('git',a,{maxBuffer:100*1024*1024});
const catalog=JSON.parse(await fs.readFile('unity-catalog.json','utf8'));
const baseline=JSON.parse(git('show','origin/main:unity-catalog.json'));
if (process.env.REVIEW_REQUIRE_IDENTICAL === 'true') {
  const keys=c=>c.plugins.flatMap(p=>p.releases.map(r=>p.id+'@'+r.version)).sort();
  assert.deepEqual(keys(catalog),keys(baseline),'A baseline plugin/release was dropped or unexpectedly added');
}
const provenance=Object.values(JSON.parse(await fs.readFile('provenance.json','utf8')).releases);
const artwork=JSON.parse(await fs.readFile('image-review.json','utf8'));
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'review-evidence-'));
const changes=[], verified=[];
try {
  git('clone','--quiet','https://github.com/stablyai/orca-plugins.git',path.join(temp,'upstream'));
  for(const plugin of catalog.plugins) {
    assert.ok(plugin.id.startsWith('orbty-ai.unity-'));
    for(const release of plugin.releases) {
      for(const image of [release.images?.cover,release.images?.icon,...(release.images?.screenshots??[])].filter(Boolean)) {
        const bytes=await fs.readFile(image.path);
        assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),image.sha256);
        assert.ok(artwork.approved.includes(image.sha256));
        assert.ok(!artwork.omitted[image.sha256]);
      }
      const p=provenance.find(p=>p.id===plugin.id && p.record.commit===release.commit && p.record.contentHash===release.contentHash);
      assert.ok(p,`Missing provenance ${plugin.id}@${release.version}`);
      const old=baseline.plugins.find(x=>x.id===plugin.id)?.releases.find(x=>x.version===release.version);
      if(old?.contentHash!==release.contentHash) changes.push({id:plugin.id,version:release.version,before:old?.contentHash,after:release.contentHash});
      const names=git('-C',path.join(temp,'upstream'),'ls-tree','-r','--name-only',p.upstream.commit,p.source.path).toString().trim().split('\n');
      for(const source of names.filter(n=>/(?:licen[cs]e|notice|copying|authors)/i.test(path.basename(n)))) {
        const relative=source.slice(p.source.path.length+1);
        const original=git('-C',path.join(temp,'upstream'),'show',`${p.upstream.commit}:${source}`);
        const converted=git('show',`${release.commit}:${plugin.source.path}/${relative}`);
        assert.deepEqual(converted,original,`${plugin.id}: ${relative}`);
      }
      const original=JSON.parse(git('-C',path.join(temp,'upstream'),'show',`${p.upstream.commit}:${p.source.path}/orca-plugin.json`));
      const converted=JSON.parse(git('show',`${release.commit}:${plugin.source.path}/unity-plugin.json`));
      assert.deepEqual(converted.license,original.license);
      verified.push(`${plugin.id}@${release.version}`);
    }
  }
  const markup=path.resolve('plugins/image-markup');
  await runBuild(markup,'node',['--test','build/test/container.test.mjs'],{cwd:markup,maxBuffer:4*1024*1024});
  console.log(JSON.stringify({verified,contentChanges:changes,pngRoundTrip:'PASS'},null,2));
  if (process.env.REVIEW_REQUIRE_IDENTICAL === "true") assert.equal(changes.length,0,'Converted release bytes differ from main; review before publication');
} finally { await fs.rm(temp,{recursive:true,force:true}); }
