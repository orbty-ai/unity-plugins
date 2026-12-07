import fs from 'node:fs';
import path from 'node:path';
import {digest,isLegal} from './legal-integrity.mjs';
import { names as naming } from './identity.mjs';
export function applyNotices(tree,plugin,all,table,root,patchNotes=[]) {
  const added={}, changes=[];
  const write=(name,text)=>{
    const p=path.join(tree,name);
    if(fs.existsSync(p))throw Error('Refusing to overwrite upstream notice: '+name);
    fs.writeFileSync(p,text); added[name]=digest(Buffer.from(text));
  };
  const entry=table[plugin];
  if(entry) {
    const bytes=fs.readFileSync(path.join(root,entry.path));
    if(digest(bytes)!==entry.sha256)throw Error('Added notice hash mismatch');
    write(fs.existsSync(path.join(tree,'THIRD_PARTY_NOTICES.txt'))?naming.additionalLicenses:'THIRD_PARTY_NOTICES.txt',bytes);
  }
  for(const file of all) {
    if(!file.endsWith('.tmLanguage.json'))continue;
    const stem=path.basename(file,'.tmLanguage.json');
    const notice=path.join(path.dirname(file),stem+'-LICENSE.txt');
    if(!fs.existsSync(notice)||!fs.readFileSync(notice,'utf8').includes('Apache License'))continue;
    const value=JSON.parse(fs.readFileSync(file));
    const statement=`Modified from the upstream grammar; see the adjacent ${stem}-LICENSE.txt for the source revision and description of changes.`;
    value.comment=[value.comment,statement].filter(Boolean).join('\n');
    fs.writeFileSync(file,JSON.stringify(value)+'\n');changes.push(path.relative(tree,file));
  }
  const apache=all.filter(isLegal).filter(p=>fs.readFileSync(p,'utf8').includes('Apache License'));
  const sections=[];
  if(apache.length) {
    sections.push('Modifications by the '+naming.destination.visibleName+' mirror\n\nThe conversion changes product identifiers, API names and file names. The Apache-licensed components identified in the following preserved upstream notices are redistributed in modified bundled form where included in converted bundles. This does not claim ownership of those components.\n\n'+apache.map(p=>'- '+path.relative(tree,p)+': '+((fs.readFileSync(p,'utf8').match(/^.*@[^\s]+.*Apache.*$/gm)??['Component attribution and source revision preserved in this notice']).join('; '))).join('\n')+'\n');
  }
  // Mirror-side source patches (plugin-patches.json): this release differs from upstream beyond the rename.
  if(patchNotes.length) sections.push('Mirror patches by the '+naming.destination.visibleName+' mirror\n\nThis release differs from the upstream release beyond the identifier rename. The following reviewed patches were applied to its source before it was rebuilt (see PATCHES.md in https://github.com/'+naming.repository+'):\n\n'+patchNotes.map(n=>'- '+n).join('\n')+'\n');
  if(sections.length) write(naming.modificationsNotice,sections.join('\n'));
  return {added,changes};
}
