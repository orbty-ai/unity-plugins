import fs from 'node:fs';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {screenshot,frame} from '/Users/ailtoncardozo/orca/reports/unity-plugin-art/renderer.mjs';
const require=createRequire('/Users/ailtoncardozo/orca/tmp/unity-plugin-sync-study/package.json');
const {createHighlighter}=await import(require.resolve('shiki'));
const root='/Users/ailtoncardozo/orca/reports/unity-plugin-art/CL_04';
const src='/Users/ailtoncardozo/orca/tmp/unity-plugin-art-catalog/plugins';
const rows=[['A016','gleam','cover.png'],['A017','gleam','editor.png'],['A036','prisma','editor.png']];
const codes={gleam:'pub fn summarize(values: List(Int)) {\n  let total = list.fold(values, 0, fn(sum, value) { sum + value })\n  #(list.length(values), total)\n}\n\npub fn main() {\n  summarize([3, 5, 8])\n}',prisma:'model Summary {\n  id    Int    @id @default(autoincrement())\n  count Int\n  total Int\n}\n\nmodel Value {\n  id     Int @id @default(autoincrement())\n  amount Int\n}'};
const results=[];
for(const [id,lang,name] of rows){
 const manifest=JSON.parse(fs.readFileSync(`${src}/${lang}/unity-plugin.json`));
 const syntax=manifest.contributes.syntaxes[0], path=`${src}/${lang}/${syntax.path}`;
 const grammar=JSON.parse(fs.readFileSync(path)); grammar.name=lang; grammar.scopeName=syntax.scopeName;
 const highlighter=await createHighlighter({themes:['dark-plus'],langs:[grammar]});
 const highlighted=highlighter.codeToHtml(codes[lang],{lang,theme:'dark-plus'}); highlighter.dispose();
 const body=`<section><aside>EXPLORER<br><br>PROJECT<br>　${lang === 'gleam' ? 'main.gleam' : 'schema.prisma'}</aside><main><div>${lang === 'gleam' ? 'main.gleam' : 'schema.prisma'}</div>${highlighted}</main></section>`;
 const out=`${root}/orbty-ai.unity-${lang}/${name}`;
 await screenshot(frame(body,{},`${lang === 'gleam' ? 'Gleam' : 'Prisma'} syntax preview`,'pre{font-size:23px!important;line-height:1.8!important;background:transparent!important}'),out,1600,1000);
 const hash=crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
 const original_sha256={A016:"5406f139714066f3161c60a0ae6d8beffb4bc8d9311d969b9f9cbd9ba21a0ba5",A017:"1c2f298f70e0b74886ee09f1a131ddc52fffc08799687d6d20ff1cb08ea4e3f6",A036:"eb88face5c23510871dc8861870bc628540978aaf3d83b0fcd88d39058e6b469"}[id];
 results.push({id,original_sha256,cluster:'CL_04',plugin:`orbty-ai.unity-${lang}`,short:lang,original:`plugins/${lang}/images/${name}`,file:`CL_04/orbty-ai.unity-${lang}/${name}`,width:1600,height:1000,sha256:hash,alt:`${lang === 'gleam'?'Gleam':'Prisma'} syntax preview in the Unity editor with a neutral sample file.`,method:'Deterministic preview using contributed TextMate grammar, Shiki dark-plus theme and shared Unity frame',source_paths:[`${src}/${lang}/unity-plugin.json`,path],status:'CANDIDATE',reason:'Awaiting coordinator verification'});
}
fs.writeFileSync(`${root}/results.json`,JSON.stringify(results,null,2)+'\n');
