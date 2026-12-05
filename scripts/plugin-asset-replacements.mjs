import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
// Identity binds the *original* upstream bytes, plugin and path. Never pattern-replace art.
export function assetReplacement({originalHash,plugin,target,replacements,root}) {
 const entry=replacements[originalHash];
 if(!entry || entry.plugin!==plugin || entry.target!==target) return null;
 if(!/^art\/[a-z0-9.-]+\/[a-zA-Z0-9_.-]+$/.test(entry.path)) throw Error('Unsafe runtime art path');
 const bytes=fs.readFileSync(path.join(root,entry.path));
 if(sha(bytes)!==entry.sha256) throw Error('Runtime art payload hash mismatch');
 return bytes;
}
export function catalogOverrides(record,plugin,replacements,root) {
 const copies=[];
 for(const image of [record.images?.cover,record.images?.icon,...(record.images?.screenshots??[])].filter(Boolean)) {
  const replacement=Object.values(replacements).find(e=>e.plugin===plugin && e.sha256===image.sha256 && e.catalogOverride);
  if(!replacement)continue;
  const entry=replacement.catalogOverride;
  if(!/^art\/[a-z0-9.-]+\/[a-zA-Z0-9_.-]+\.png$/.test(entry.path))throw Error('Unsafe catalog art path');
  const local=path.join(root,entry.path), bytes=fs.readFileSync(local);
  if(sha(bytes)!==entry.sha256)throw Error('Catalog override hash mismatch');
  Object.assign(image,{path:'assets/'+entry.sha256+'.png',sha256:entry.sha256,width:entry.width,height:entry.height,alt:entry.alt});
  copies.push({local,target:image.path});
 }
 return copies;
}
