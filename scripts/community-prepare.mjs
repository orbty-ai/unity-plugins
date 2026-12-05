import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const index = process.env.SHARD_INDEX;
const shards = fs.existsSync('community-shards.json') ? JSON.parse(fs.readFileSync('community-shards.json')) : {};
const previous = shards[index];
if (previous) {
  if (!/^[a-f0-9]{40}$/.test(previous)) throw Error('Invalid previous shard');
  fs.writeFileSync('provenance.json', execFileSync('git',['show',previous+':provenance.json']));
} else fs.writeFileSync('provenance.json','{"releases":{}}\n');
