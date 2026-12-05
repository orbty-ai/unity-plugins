import {legalSnapshot, verifyLegal} from "./legal-integrity.mjs";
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
  const expected=keys(baseline); if(!expected.includes('orbty-ai.unity-runner@1.2.4'))expected.push('orbty-ai.unity-runner@1.2.4');
  for(const key of expected)assert.ok(keys(catalog).includes(key),'Listed release missing: '+key);
}
const derived=JSON.parse(await fs.readFile('derived-runner-release.json','utf8'));
const assetReplacements=JSON.parse(await fs.readFile('plugin-asset-replacements.json','utf8'));
const provenance=Object.values(JSON.parse(await fs.readFile('provenance.json','utf8')).releases);
const replacements=JSON.parse(await fs.readFile('art-replacements.json','utf8'));
const artHashes=new Set(Object.values(replacements).flatMap(x=>[x.sha256,x.catalogOverride?.sha256].filter(Boolean)));
const baselineReplacements=JSON.parse(git('show','origin/main:art-replacements.json'));
const artPlugins=new Set(Object.entries(replacements).filter(([hash,entry])=>JSON.stringify(entry)!==JSON.stringify(baselineReplacements[hash])).map(([,entry])=>entry.plugin));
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
        assert.ok(artwork.approved.includes(image.sha256) || artHashes.has(image.sha256));
        assert.ok(!artwork.omitted[image.sha256]);
      }
      const p=provenance.find(p=>p.id===plugin.id && p.record.commit===release.commit && p.record.contentHash===release.contentHash);
      assert.ok(p,`Missing provenance ${plugin.id}@${release.version}`);
      const old=baseline.plugins.find(x=>x.id===plugin.id)?.releases.find(x=>x.version===release.version);
      if(old) {
        assert.equal(release.contentHash,old.contentHash,'Listed release body mutated');
        assert.equal(release.commit,old.commit,'Listed release pin mutated');
        const strip=({images,...rest})=>rest;
        assert.deepEqual(strip(release),strip(old),'Listed release metadata mutated');
      } else if(p.mirrorRevision) {
        assert.equal(p.mirrorRevision.policy,'next-patch-unity');
        const base=baseline.plugins.find(x=>x.id===plugin.id)?.releases.find(x=>x.version===p.mirrorRevision.sourceVersion);
        assert.ok(base);assert.deepEqual(base,p.mirrorRevision.base);
        assert.match(release.version,/^\d+\.\d+\.\d+-unity\.\d+$/);
        const paths=git('diff','--name-only',base.commit,release.commit,'--',plugin.source.path).toString().trim().split('\n').filter(Boolean);
        for(const name of paths) {
          const rel=name.slice(plugin.source.path.length+1);
          assert.ok(rel==='unity-plugin.json' || rel==='bundle-components.json' || rel.endsWith('.tmLanguage.json') || rel in p.addedNotices,'Unjustified revision path: '+rel);
          if(rel==='unity-plugin.json' || rel.endsWith('.tmLanguage.json')) {
            const before=JSON.parse(git('show',base.commit+':'+name)),after=JSON.parse(git('show',release.commit+':'+name));
            if(rel==='unity-plugin.json'){assert.equal(after.version,release.version);delete before.version;delete after.version;}
            else {const stem=path.basename(rel,'.tmLanguage.json');assert.equal(after.comment,[before.comment,`Modified from the upstream grammar; see the adjacent ${stem}-LICENSE.txt for the source revision and description of changes.`].filter(Boolean).join('\n'));delete before.comment;delete after.comment;}
            assert.deepEqual(after,before,'Non-notice semantic change: '+rel);
          }
        }
        changes.push({id:plugin.id,version:release.version,paths,reason:'mirror notices'});
      } else {
        assert.equal(plugin.id,derived.plugin,'Unexpected new plugin release');
        assert.equal(release.version,derived.version);
        const base=baseline.plugins.find(x=>x.id===plugin.id).releases.find(x=>x.version===derived.sourceVersion);
        const paths=git('diff','--name-only',base.commit,release.commit,'--',plugin.source.path).toString().trim().split('\n').filter(Boolean);
        for(const changed of paths) {
          const rel=changed.slice(plugin.source.path.length+1);
          if(rel==='unity-plugin.json') {
            const before=JSON.parse(git('show',base.commit+':'+changed)),after=JSON.parse(git('show',release.commit+':'+changed));
            assert.equal(after.version,derived.version);assert.equal(after.description,derived.description);
            delete before.version;delete before.description;delete after.version;delete after.description;
            assert.deepEqual(after,before);
          } else {
            const bytes=git('show',release.commit+':'+changed),hash=crypto.createHash('sha256').update(bytes).digest('hex');
            assert.ok(Object.entries(assetReplacements).some(([original,r])=>derived.assetHashes.includes(original) && r.plugin===plugin.id && r.target===rel && r.sha256===hash),'Unreviewed runtime file: '+changed);
          }
        }
        assert.deepEqual(paths.map(p=>p.slice(plugin.source.path.length+1)).sort(),['panel/index.html','src/game.js','unity-plugin.json']);
        changes.push({id:plugin.id,version:release.version,before:base.contentHash,after:release.contentHash,paths});
      }
      const names=git('-C',path.join(temp,'upstream'),'ls-tree','-r','--name-only',p.upstream.commit,p.source.path).toString().trim().split('\n');
      const originalLegal=[];
      for(const source of names.filter(n=>/(?:licen[cs]e|notice|copying|authors|copyright)/i.test(path.basename(n)))) {
        const relative=source.slice(p.source.path.length+1);
        const original=git('-C',path.join(temp,'upstream'),'show',`${p.upstream.commit}:${source}`);
        const converted=git('show',`${release.commit}:${plugin.source.path}/${relative}`);
        originalLegal.push([relative,original]);
        assert.deepEqual(converted,original,`${plugin.id}: ${relative}`);
      }
      const original=JSON.parse(git('-C',path.join(temp,'upstream'),'show',`${p.upstream.commit}:${p.source.path}/orca-plugin.json`));
      const converted=JSON.parse(git('show',`${release.commit}:${plugin.source.path}/unity-plugin.json`));
      assert.deepEqual(converted.license,original.license);
      const mirrorNames=git('ls-tree','-r','--name-only',release.commit,plugin.source.path).toString().trim().split('\n').filter(Boolean);
      const entries=mirrorNames.filter(n=>/(?:licen[cs]e|notice|copying|authors|copyright)/i.test(path.basename(n))).map(n=>[n.slice(plugin.source.path.length+1),git('show',release.commit+':'+n)]);
      verifyLegal(legalSnapshot(originalLegal,original.license),entries,converted.license,p.addedNotices??{});
      verified.push(`${plugin.id}@${release.version}`);
    }
  }
  const markup=path.resolve('plugins/image-markup');
  await runBuild(markup,'node',['--test','build/test/container.test.mjs'],{cwd:markup,maxBuffer:4*1024*1024});
  console.log(JSON.stringify({verified,contentChanges:changes,pngRoundTrip:'PASS'},null,2));
  if (process.env.REVIEW_REQUIRE_IDENTICAL === "true") assert.ok(changes.every(x=>x.id===derived.plugin || x.reason==='mirror notices'),'Only approved-art plugins may change');
} finally { await fs.rm(temp,{recursive:true,force:true}); }
