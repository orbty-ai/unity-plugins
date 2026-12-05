import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import {createRequire} from 'node:module';
import {screenshot,frame,escape,sample} from '/Users/ailtoncardozo/orca/reports/unity-plugin-art/renderer.mjs';
const req=createRequire('/Users/ailtoncardozo/orca/tmp/unity-plugin-sync-study/package.json'); const {codeToHtml}=await import(req.resolve('shiki'));
const root='/Users/ailtoncardozo/orca/reports/unity-plugin-art', dir=path.join(root,'CL_02'), source='/Users/ailtoncardozo/orca/tmp/unity-plugin-art-catalog/plugins';
const selected={A006:'dracula',A007:'dusk',A008:'dusk',A009:'ember',A010:'github-light',A018:'gruvbox-dark',A022:'midnight',A023:'midnight',A029:'nord',A030:'nord',A031:'nord',A032:'oled',A042:'solarized-light',A043:'solarized-dark',A044:'solarized-dark'};
const keys=['black','red','green','yellow','blue','magenta','cyan','white','brightBlack','brightRed','brightGreen','brightYellow','brightBlue','brightMagenta','brightCyan','brightWhite'];
const rows=JSON.parse(fs.readFileSync(path.join(root,'inventory.json'))).filter(r=>r.cluster==='CL_02');
for(const r of rows){try {
 const base=path.join(source,r.short), manifest=path.join(base,'unity-plugin.json'), m=JSON.parse(fs.readFileSync(manifest));
 const terminalOnly=r.id==='A043'||r.id==='A044', variants=terminalOnly?m.contributes.terminalThemes:m.contributes.themes, v=variants.find(x=>x.id===selected[r.id]);
 if(!v) throw Error('Selected variant absent from manifest: '+selected[r.id]);
 const p=path.join(base,v.path), data=JSON.parse(fs.readFileSync(p)), sources=[manifest,p]; let tokens=data.tokens||{}, body, alt, method;
 if(terminalOnly){const term=data.terminal; if(!term||!term.background||!term.foreground||!term.green||!term.blue)throw Error('Incomplete terminal palette');
  tokens={'--background':term.background,'--foreground':term.foreground,'--sidebar':term.background,'--card':term.background,'--border':term.brightBlack};
  body='<section><aside>Terminal<br>project</aside><main><h1>Terminal preview</h1><pre class="terminal"><span style="color:'+escape(term.green)+'">project</span> <span style="color:'+escape(term.blue)+'">$</span> printf \'%s\\n\' \'alpha 3\' \'beta 5\' \'gamma 8\'\nalpha 3\nbeta 5\ngamma 8\n<span style="color:'+escape(term.green)+'">project</span> <span style="color:'+escape(term.blue)+'">$</span> <span style="background:'+escape(term.cursor)+';color:'+escape(term.background)+'"> </span></pre></main></section>';
  alt='Deterministic preview of the '+v.title+' terminal colors, showing a neutral command and its output.';method='Deterministic terminal preview using contributed terminalThemes background, foreground, green, blue and cursor; fixed neutral printf sample';
 }else{
  const theme={name:v.id,type:data.base==='light'?'light':'dark',colors:{'editor.background':tokens['--background'],'editor.foreground':tokens['--foreground']},tokenColors:data.tokenColors||[]}; const code=await codeToHtml(sample,{lang:'typescript',theme});
  let palette=''; if(r.id==='A032'){const tv=m.contributes.terminalThemes.find(x=>x.id==='oled-terminal');if(!tv)throw Error('OLED terminal palette missing');const tp=path.join(base,tv.path), td=JSON.parse(fs.readFileSync(tp)).terminal;sources.push(tp);if(!td||keys.some(k=>!td[k]))throw Error('OLED palette incomplete');palette='<div class="palette-label">Terminal palette</div><div class="swatches">'+keys.map(k=>'<div title="'+escape(k)+'" style="background:'+escape(td[k])+'"></div>').join('')+'</div>';}
  body='<section><aside>Explorer<br>project<br>&nbsp;&nbsp;src<br>&nbsp;&nbsp;&nbsp;&nbsp;sample.ts</aside><main><h1>Theme preview</h1>'+code+palette+'</main></section>';
  alt='Preview of the '+v.title+' theme with a file tree and highlighted TypeScript sample'+(palette?' and terminal color palette':'')+'.'; method='Deterministic preview using contributed theme tokens and Shiki TypeScript grammar'+(palette?', plus the contributed OLED terminal palette':'');
 }
 const html=frame(body,tokens,v.title+' · Preview','.swatches{display:grid;grid-template-columns:repeat(16,42px);gap:8px;margin-top:12px}.swatches div{height:42px;border:1px solid var(--border)}.palette-label{margin-left:20px}pre{padding:20px;background:transparent!important}.terminal{font-size:24px;line-height:1.9}'); const out=path.join(root,r.file);await screenshot(html,out,r.width,r.height);
 Object.assign(r,{sha256:crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex'),alt,method,source_paths:sources,variant:v.id,status:'CANDIDATE',reason:'Awaiting coordinator verification'});
 }catch(e){Object.assign(r,{status:'NEEDS_OWNER',reason:'Generation failed: '+e.message,source_paths:[],sha256:null});}}
fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify(rows,null,2)+'\n');
