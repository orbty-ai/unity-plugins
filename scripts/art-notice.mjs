import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {digest} from './legal-integrity.mjs';
import { names as naming } from './identity.mjs';
const product=naming.destination.visibleName, holder=naming.bindings.artworkHolder, icon=naming.destination.upper+'_APP_ICON';
const git=(...a)=>execFileSync('git',a,{maxBuffer:100*1024*1024,stdio:['ignore','pipe','pipe']});
export function writeArtNotice(catalog,provenance,replacements,runner,upstreamRepo) {
  const rows=new Map();
  const add=(hash,origin,holder,license)=>{
    const row=rows.get(hash)??{origin:new Set(),holder,license};row.origin.add(origin);rows.set(hash,row);
  };
  const known=new Map(Object.values(replacements).map(r=>[r.sha256,r]));
  for(const plugin of catalog.plugins)for(const release of plugin.releases) {
    const p=Object.values(provenance.releases).find(p=>p.id===plugin.id&&p.record.commit===release.commit&&p.record.version===release.version);
    const names=git('ls-tree','-r','--name-only',release.commit,plugin.source.path).toString().trim().split('\n').filter(n=>/\.(png|svg|jpe?g|gif|webp|ico|icns|avif)$/i.test(n));
    for(const name of names) {
      const hash=digest(git('show',release.commit+':'+name));
      let unchanged=false;
      const source=p.source.path+name.slice(plugin.source.path.length);
      try {unchanged=digest(git("-C",upstreamRepo,"show",p.upstream.commit+":"+source))===hash;}catch{}
      const origin=`${known.has(hash)?naming.destination.upper+"_RENDER_OR_CAPTURE":unchanged?"UPSTREAM_IDENTICAL":"UNCLEAR_ORIGIN"}: ${plugin.id}@${release.version}:${name} (mirror ${release.commit}; upstream ${p?.upstream.commit??'UNKNOWN'})`;
      const replacement=known.get(hash);
      add(hash,origin,replacement?product+' rendering; depicted third-party material belongs to its authors':'Not independently established','See plugin and component notices; no independent artwork grant established');
    }
    for(const image of [release.images?.cover,release.images?.icon,...(release.images?.screenshots??[])].filter(Boolean)) {
      const hash=digest(fs.readFileSync(image.path));if(hash!==image.sha256)throw Error('Catalog art hash mismatch');
      add(hash,`${plugin.id}@${release.version}:${image.path}`,known.has(hash)?product+' rendering/capture; depicted third-party material belongs to its authors':'Not independently established','No separate artwork licence asserted');
    }
  }
  for(const [kind,hash] of [['source icon.icns',runner.artwork.icnsSha256],['intermediate 1024px raster used to generate Runner pixels',runner.artwork.sha256]])
    add(hash,`${kind}; ${runner.artwork.repository}@${runner.artwork.commit}:${runner.artwork.source}`,holder+'; original artwork; owner confirmation 2026-12-05','Owner confirmed original artwork and use; no additional licence inferred');
  const runtime=Object.values(JSON.parse(fs.readFileSync('plugin-asset-replacements.json'))).find(r=>r.target==='src/game.js'&&r.plugin===runner.plugin);
  if(runtime) {
    const bytes=fs.readFileSync(runtime.path);if(digest(bytes)!==runtime.sha256)throw Error('Runner artwork container changed');
    add(runtime.sha256,`${runtime.path} -> Runner ${runner.version}:src/game.js`,'Embedded '+product+' icon only: '+holder+', owner confirmation 2026-12-05; surrounding game retains upstream authorship','Preserved MIT applies to game code; no claim to third-party artwork');
    const match=bytes.toString().match(new RegExp('const '+icon+' = new Uint8Array\\(\\[([\\d,\\s]+)\\]\\)'));
    if(!match)throw Error('Runner embedded icon not found');
    add(digest(Buffer.from(match[1].split(',').map(Number))),'Runner src/game.js:'+icon+'; exact shipped RGBA bytes',holder+'; original artwork; owner confirmation 2026-12-05','Derived from confirmed original '+product+' icon');
  }
  fs.mkdirSync('art',{recursive:true});
  fs.writeFileSync('art/NOTICE.md','This file records provenance and permissions for artwork shipped by the '+product+' plugin catalog. Software licenses do not by themselves establish ownership of depicted third-party logos or screenshots.\n\nGenerated from every listed plugin pin and catalog image. A preserved image is not evidence of independent authorship. '+product+' renders/captures do not transfer ownership of depicted palettes, logos or icons.\n\n| ID / SHA-256 | ORIGIN | HOLDER / EVIDENCE | LICENCE |\n|---|---|---|---|\n'+[...rows].sort(([a],[b])=>a.localeCompare(b)).map(([h,r])=>`| ${h} | ${[...r.origin].sort().join('<br>')} | ${r.holder} | ${r.license} |`).join('\n')+'\n');
}
