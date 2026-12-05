import fs from 'node:fs/promises';
import {execFile,execFileSync} from 'node:child_process';
const file='/tmp/unity-ocr-probe.png';
await fs.writeFile(file,Buffer.from(await (await fetch('https://raw.githubusercontent.com/stablyai/orca-plugins/main/plugins/midnight-theme/images/cover.png')).arrayBuffer()));
await Promise.all([false,true].map(close=>new Promise(resolve=>{
  console.log('OCR_START', {close});
  const child=execFile('tesseract',[file,'stdout','--psm','11'],{timeout:30000},(error,stdout,stderr)=>{
    clearInterval(timer);console.log('OCR_RESULT',{close,error:error?.message,stdout,stderr});resolve();
  });
  if(close)child.stdin.end();
  const timer=setInterval(()=>console.log('OCR_PROCESS',close,execFileSync('ps',['-o','pid,stat,etime,pcpu,args','-p',String(child.pid)],{encoding:'utf8'})),10000);
})));
