import fs from 'node:fs';
import path from 'node:path';
import {digest,isLegal} from './legal-integrity.mjs';
import { names as naming } from './identity.mjs';
export const bundlePlugins=new Set(['excalidraw','spreadsheet','docx','sqlite-browser']);
export function captureBundle(cwd,tree,preservedNotice) {
  const metaPath=path.join(cwd,naming.bundleMeta);
  const meta=fs.existsSync(metaPath)?JSON.parse(fs.readFileSync(metaPath)):null;
  const lock=JSON.parse(fs.readFileSync(path.join(cwd,'package-lock.json')));
  const notices=preservedNotice ?? (fs.existsSync(path.join(tree,'THIRD_PARTY_NOTICES.txt'))?fs.readFileSync(path.join(tree,'THIRD_PARTY_NOTICES.txt'),'utf8'):'');
  const components=new Map(), additional=[];
  const safePackageRead=(file)=>{
    const base=path.join(cwd,"node_modules"), rel=path.relative(base,path.resolve(file));
    if(rel.startsWith("..")||path.isAbsolute(rel))throw Error("Package path escape");
    let current=base;for(const part of ["",...rel.split(path.sep)]){current=path.join(current,part);if(fs.lstatSync(current).isSymbolicLink())throw Error("Package symlink refused");}
    return fs.readFileSync(file);
  };
  const linked=new Set(Object.values(meta?.outputs??{}).flatMap(o=>Object.entries(o.inputs??{}).filter(([,v])=>v.bytesInOutput>0).map(([p])=>p)));
  for(const source of [...linked].sort()) {
    const normalized=source.replaceAll('\\','/');
    const start=normalized.indexOf('node_modules/'),last=normalized.lastIndexOf('node_modules/');
    const match=normalized.slice(last).match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\/(.+)$/);
    if(!match)continue;
    const [,name,rel]=match,packageKey=normalized.slice(start,last)+'node_modules/'+name,pkg=path.join(cwd,packageKey);
    if(!fs.existsSync(path.join(pkg,'package.json')))continue;
    const manifest=JSON.parse(safePackageRead(path.join(pkg,'package.json')));
    const locked=lock.packages?.[packageKey];
    if(locked?.version!==manifest.version)throw Error('Bundle package differs from lock: '+name);
    let component=components.get(packageKey);
    if(!component) {
      const licenses=fs.readdirSync(pkg).filter(isLegal).filter(p=>fs.statSync(path.join(pkg,p)).isFile()).map(p=>({path:p,text:safePackageRead(path.join(pkg,p)).toString()}));
      component={name,packagePath:packageKey,version:manifest.version,files:[],license:manifest.license??null,status:licenses.length?'NOTICE_VERIFIED':'UNCLEAR',gap:licenses.length?null:'Locked package contains no root licence text; nested and dual-licence grants require review',noticeFiles:licenses.map(l=>l.path)};
      for(const l of licenses)if(!notices.includes(l.text.trim()))additional.push(`${name}@${manifest.version}\nSource: npm package ${name} at locked version ${manifest.version}, ${l.path}\n\n${l.text}`);
      components.set(packageKey,component);
    }
    const file=path.join(pkg,rel);
    if(fs.existsSync(file))component.files.push({path:packageKey+'/'+rel,sha256:digest(safePackageRead(file)),evidence:'esbuild metafile bytesInOutput > 0'});
    const mapFile=file+".map";
    if(fs.existsSync(mapFile)) {
      const bytes=safePackageRead(mapFile), map=JSON.parse(bytes);
      (component.sourceMaps??=[]).push({path:packageKey+"/"+rel+".map",sha256:digest(bytes),sources:(map.sources??[]).map((source,i)=>({source,sha256:typeof map.sourcesContent?.[i]==="string"?digest(Buffer.from(map.sourcesContent[i])):null,status:"UNCLEAR",gap:"Source map proves presence in the prebundle source map, not retained bytes after outer tree shaking or exact nested package version"}))});
    }
    if(/(?:^|\/)dist\//.test(rel)) {component.status='UNCLEAR';component.gap='Prebundled distribution is linked; its nested dependencies, fonts and WASM are not fully identified by the outer metafile';}
  }
  const candidates=Object.entries(lock.packages??{}).filter(([p])=>p.includes('node_modules/')).map(([p,v])=>({name:p.split('node_modules/').at(-1),version:v.version,status:components.has(p)?'LINKED':'UNCLEAR',gap:components.has(p)?null:'Lock entry only; not proof of inclusion or exclusion from prebundled code'}));
  return {schemaVersion:1,status:'UNCLEAR',gap:meta?'Outer JS linking identified; nested prebundles, embedded fonts and WASM still require reconciliation':'Build did not expose a metafile; lock entries alone do not establish shipped components',components:[...components.values()],candidates,additional};
}
