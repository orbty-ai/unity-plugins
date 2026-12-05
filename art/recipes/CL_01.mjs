import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {screenshot,frame,escape,sample} from '/Users/ailtoncardozo/orca/reports/unity-plugin-art/renderer.mjs';
const require=createRequire('/Users/ailtoncardozo/orca/tmp/unity-plugin-sync-study/package.json');
const {createHighlighter}=await import(require.resolve('shiki'));
const root='/Users/ailtoncardozo/orca/reports/unity-plugin-art';
const catalog='/Users/ailtoncardozo/orca/tmp/unity-plugin-art-catalog/plugins';
const rows=JSON.parse(fs.readFileSync(root+'/inventory.json')).filter(r=>r.cluster==='CL_01');
const highlighter=await createHighlighter({themes:[],langs:['typescript']});
for(const r of rows){
 try {
 const dir=path.join(catalog,r.short), manifest=JSON.parse(fs.readFileSync(dir+'/unity-plugin.json'));
 const id=path.basename(r.original,'.png');
 const entry=manifest.contributes.themes.find(t=>t.id===id || path.basename(t.path,'.json')===id);
 if(!entry) throw Error('No contributed theme matching '+id);
 const source=path.join(dir,entry.path), theme=JSON.parse(fs.readFileSync(source));
 const name='theme-'+r.id;
 await highlighter.loadTheme({name,type:theme.base==='light'?'light':'dark',colors:{'editor.foreground':theme.tokens['--foreground'],'editor.background':theme.tokens['--editor-surface']||theme.tokens['--background']},tokenColors:theme.tokenColors||[]});
 const code=highlighter.codeToHtml(sample,{lang:'typescript',theme:name});
 const body='<section><aside><b>EXPLORER</b><br>project<br> &nbsp; src<br> &nbsp; &nbsp; summary.ts<br> &nbsp; README.md</aside><main><div>summary.ts</div>'+code+'</main></section>';
 const html=frame(body,theme.tokens,entry.title+' · Theme preview','main pre{padding:24px;background:var(--editor-surface,var(--background))!important}');
 const out=path.join(root,r.file); await screenshot(html,out,r.width,r.height);
 Object.assign(r,{alt:`${entry.title} theme preview showing a TypeScript editor and file explorer.`,method:'Deterministic theme preview using contributed theme tokens and TextMate syntax highlighting via Shiki.',source_paths:[dir+'/unity-plugin.json',source],status:'CANDIDATE',reason:'Pending coordinator verification',sha256:crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex')});
 } catch(e){Object.assign(r,{status:'NEEDS_OWNER',reason:String(e),method:'Generation failed',source_paths:[]});}
 fs.writeFileSync(root+'/CL_01/results.json',JSON.stringify(rows,null,2)+'\n');
}
