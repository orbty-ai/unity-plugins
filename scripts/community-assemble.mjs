import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import c from '../vendor/contracts.cjs';
const git = (...args) => execFileSync('git', args, {encoding:'utf8',maxBuffer:128*1024*1024}).trim();
const readObject = (head, name) => JSON.parse(git('show', `${head}:${name}`));
const parents = [];
const shards = {};
const plugins = [], statuses = [], omittedImages = [];
for (const name of fs.readdirSync('artifacts').sort()) {
  const bundle = path.join('artifacts', name, 'shard.bundle');
  git('bundle','verify',bundle);
  git('fetch',bundle,'HEAD');
  const head = git('rev-parse','FETCH_HEAD');
  parents.push(head);
  shards[name.replace('shard-', '')] = head;
  const catalog = readObject(head,'unity-catalog.json');
  const report = readObject(head,'sync-report.json');
  plugins.push(...catalog.plugins);
  statuses.push(...report.plugins);
  omittedImages.push(...report.omittedImages);
}
if (parents.length !== Number(process.env.SHARD_COUNT)) throw Error('Missing shards');
if (new Set(plugins.map(p=>p.id)).size !== plugins.length) throw Error('Duplicate plugin');
for (const plugin of plugins) for (const release of plugin.releases) {
  git('cat-file','-e',release.commit+'^{commit}');
  const ref = 'refs/tags/releases/'+crypto.createHash('sha256').update(plugin.id+'@'+release.version+':'+release.contentHash).digest('hex');
  git('update-ref',ref,release.commit);
}
const snapshot = { catalogVersion:2, name:'Unity Community Plugins',owner:'orbty-ai',plugins:plugins.sort((a,b)=>a.id.localeCompare(b.id)) };
const parsed = c.catalog.pluginCatalogSchema.parse(snapshot);
if(parsed.plugins.length !== plugins.length) throw Error('Dropped catalog entries');
c.provenance.validateMarketplaceProvenance({source:{url:'https://github.com/orbty-ai/unity-community-plugins.git'}},{marketplace:parsed});
const bytes = JSON.stringify(snapshot,null,2)+'\n';
fs.writeFileSync('community-snapshot.json',bytes);
fs.writeFileSync('community-snapshot.sha256',crypto.createHash('sha256').update(bytes).digest('hex')+'\n');
fs.writeFileSync('community-report.json',JSON.stringify({plugins:statuses,omittedImages},null,2)+'\n');
fs.writeFileSync('community-shards.json',JSON.stringify(shards,null,2)+'\n');
git('add','community-snapshot.json','community-snapshot.sha256','community-report.json','community-shards.json');
const before = git('rev-parse','HEAD');
// Shard bookkeeping can change while the validated snapshot remains identical.
if (git('diff','--cached','--name-only','--','community-snapshot.json','community-report.json')) {
  const next = git('commit-tree',git('write-tree'),'-p',before,...parents.flatMap(p=>['-p',p]),'-m','Publish validated community snapshot');
  git('update-ref','HEAD',next,before);
}
git('gc');
const packed = Number(git('count-objects','-v').match(/size-pack: (\d+)/)[1])*1024;
if(packed > 800*1024*1024) throw Error('Mirror exceeds 800 MiB packed safety budget: '+packed);
console.log(JSON.stringify({plugins:plugins.length,packedBytes:packed}));
git('bundle','create','/tmp/community.bundle','HEAD','--tags');
