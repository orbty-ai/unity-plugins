import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import c from '../vendor/contracts.cjs';
const mirror = 'https://github.com/orbty-ai/unity-community-mirror.git';
const upstream = 'https://github.com/stablyai/orca-community-plugins.git';
const git = (...args) => execFileSync('git',args,{encoding:'utf8',maxBuffer:128*1024*1024}).trim();
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'unity-community-catalog-'));
const write = (name,value) => fs.writeFileSync(name,JSON.stringify(value,null,2)+'\n');
try {
  // Read revocations independently of mirror freshness or availability.
  const up = path.join(temp,'upstream');
  git('clone','--depth=1','--filter=blob:none','--sparse',upstream,up);
  const upstreamCommit = git('-C',up,'rev-parse','HEAD');
  const docs = Object.fromEntries(['directory.json','identities.json','kill-list.json','orca-catalog.json','releases.lock.json','status.json'].map(name => [name,JSON.parse(fs.readFileSync(path.join(up,name),'utf8'))]));
  const kills = c.kill.pluginKillListSchema.parse(docs['kill-list.json']);
  if(kills.plugins.length !== docs['kill-list.json'].plugins.length || c.kill.isPluginKillListTooFarInFuture(kills)) throw Error('Invalid upstream kill list');
  const previousKills = fs.existsSync('kill-list.json') ? JSON.parse(fs.readFileSync('kill-list.json','utf8')) : null;
  if(previousKills?.generatedAt && Date.parse(kills.generatedAt) < Date.parse(previousKills.generatedAt)) throw Error('Revocation rollback');
  let catalog = JSON.parse(fs.readFileSync('unity-catalog.json','utf8'));
  let origin = {upstreamCommit, mirror:'previous-good-state'};
  const repo = path.join(temp,'mirror');
  try {
    git('clone','--filter=blob:none','--no-checkout',mirror,repo);
    const commit = git('-C',repo,'rev-parse','origin/main');
    const bytes = execFileSync('git',['-C',repo,'show',commit+':community-snapshot.json']);
    const expected = git('-C',repo,'show',commit+':community-snapshot.sha256');
    if (!/^[a-f0-9]{64}$/.test(expected) || hash(bytes)!==expected) throw Error('Snapshot hash mismatch');
    const candidate = JSON.parse(bytes);
    const parsed = c.catalog.pluginCatalogSchema.parse(candidate);
    if(parsed.plugins.length !== candidate.plugins.length || parsed.plugins.some((p,i)=>p.releases.length !== candidate.plugins[i].releases.length)) throw Error('Dropped entries');
    c.provenance.validateMarketplaceProvenance({source:{url:'https://github.com/orbty-ai/unity-community-plugins.git'}},{marketplace:parsed});
    const pins = [...new Set(candidate.plugins.flatMap(p=>p.releases.map(r=>r.commit)))];
    for(let i=0;i<pins.length;i+=50) {
      const batch=pins.slice(i,i+50);
      if(batch.some(pin=>!/^[a-f0-9]{40}$/.test(pin))) throw Error('Invalid mirror pin');
      git('-C',repo,'fetch','--depth=1','--filter=blob:none','--no-tags',mirror,...batch);
      for(const pin of batch) git('-C',repo,'cat-file','-e',pin+'^{commit}');
    }
    for(const plugin of candidate.plugins) {
      if(plugin.source.url !== mirror) throw Error('Unexpected source');
      for(const release of plugin.releases) {
        for(const img of [release.images?.cover,release.images?.icon,...(release.images?.screenshots??[])].filter(Boolean)) {
          if(!/^assets\/[a-f0-9]{64}\.(?:png|jpg|jpeg|webp)$/i.test(img.path)) throw Error('Invalid image path');
          const b=execFileSync('git',['-C',repo,'show',release.commit+':'+img.path],{maxBuffer:24*1024*1024});
          if(hash(b)!==img.sha256) throw Error('Image hash mismatch');
          fs.mkdirSync('assets',{recursive:true}); fs.writeFileSync(img.path,b);
        }
      }
    }
    catalog=candidate;
    origin={upstreamCommit,mirrorCommit:commit,snapshotHash:expected};
    fs.writeFileSync('community-report.json',execFileSync('git',['-C',repo,'show',commit+':community-report.json']));
  } catch(error) {
    console.error('Mirror refresh failed; applying upstream revocations to previous catalog:',error.message);
  }
  const revoked=new Set(kills.plugins.map(p=>p.pluginKey));
  const listed=new Set(docs['orca-catalog.json'].plugins.map(p=>p.id));
  catalog.plugins=catalog.plugins.filter(p=>!revoked.has(p.id)&&listed.has(p.id));
  write('unity-catalog.json',catalog); write('kill-list.json',kills);
  write('source-provenance.json',origin);
  for(const name of ['identities.json','status.json']) write(name,docs[name]);
  write('upstream-releases.lock.json',docs['releases.lock.json']);
  const directory=docs['directory.json'];
  const included=new Set(catalog.plugins.map(p=>p.id));
  if(Array.isArray(directory.plugins)) directory.plugins=directory.plugins.filter(p=>included.has(p.id));
  write('directory.json',directory);
  write('releases.lock.json',Object.fromEntries(catalog.plugins.map(p=>[p.id,Object.fromEntries(p.releases.map(r=>[r.version,{commit:r.commit,contentHash:r.contentHash}]))])));
  console.log(JSON.stringify({published:catalog.plugins.length,origin}));
} finally {fs.rmSync(temp,{recursive:true,force:true});}
