import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
export function applyReplacement({bytes,plugin,replacements,root}) {
 const entry=replacements[sha(bytes)];
 if(!entry || entry.plugin!==plugin || entry.catalogOnly)return null;
 if(!/^art\/[a-z0-9.-]+\/[a-zA-Z0-9_.-]+\.png$/.test(entry.path))throw Error('Unsafe art replacement path');
 const output=fs.readFileSync(path.join(root,entry.path));
 if(sha(output)!==entry.sha256)throw Error('Art replacement hash mismatch');
 return {bytes:output,...entry};
}
