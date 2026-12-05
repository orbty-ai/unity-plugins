import {createRequire} from 'node:module';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const require=createRequire('/Users/ailtoncardozo/orca/tmp/unity-plugin-sync-study/package.json');
export const {chromium}=require('playwright');
export const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export const sample="export function summarize(values: number[]) {\n  const total = values.reduce((sum, value) => sum + value, 0)\n  return { count: values.length, total }\n}\n\nconst result = summarize([3, 5, 8])\nconsole.log(result.total)";
export function frame(body,tokens={},title='Unity',extra=''){
 const t={'--background':'#202124','--foreground':'#eeeeee','--sidebar':'#292b2f','--card':'#292b2f','--border':'#44464b',...tokens};
 return '<!doctype html><html><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}body{'+Object.entries(t).map(([k,v])=>k+':'+v).join(';')+';background:var(--background);color:var(--foreground);font:16px Arial}header{padding:18px 24px;background:var(--card);border-bottom:1px solid var(--border);display:flex;justify-content:space-between}section{display:flex;height:calc(100vh - 58px)}aside{width:22%;padding:24px;background:var(--sidebar);line-height:2.1}main{padding:28px;flex:1;min-width:0}pre{font:18px/1.7 Menlo,monospace;white-space:pre-wrap}'+extra+'</style><header><b>Unity</b><span>'+escape(title)+'</span></header>'+body+'</html>';
}
export async function screenshot(html,out,width,height){
 if(/orca|ailton|cardozo|\/Users\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(html))throw Error('Forbidden visible/source content');
 fs.mkdirSync(require('node:path').dirname(out),{recursive:true});
 const browser=await chromium.launch({headless:true});
 try {const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});await page.setContent(html);await page.screenshot({path:out,type:'png'});}finally{await browser.close();}
 execFileSync('python3',['-c','from PIL import Image,ImageCms; import sys; p=sys.argv[1]; i=Image.open(p).convert("RGB"); i.save(p,optimize=True,icc_profile=ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())',out]);
}
