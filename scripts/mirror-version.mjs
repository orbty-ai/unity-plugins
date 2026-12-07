import { names as naming } from "./identity.mjs";
export function mirrorVersion(source, used, label = naming.versionLabel) {
  const match=/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(source);
  if(!match)throw Error('Unsupported source version: '+source);
  const prefix=`${match[1]}.${match[2]}.${BigInt(match[3])+1n}-${label}.`;
  let n=1;
  while(used.has(prefix+n))n++;
  return prefix+n;
}
