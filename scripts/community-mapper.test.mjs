import {test} from 'node:test';
import assert from 'node:assert/strict';
import {communityMapper} from './community-mapper.mjs';
test('third-party names and repositories containing orca remain byte-identical',()=>{
  const m=communityMapper();
  for(const s of ['canhta.orcaffein','juansarnaude.orcaj','https://github.com/linkrjr/buildkite-orca-plugin','OrcaLabs','orca-theme.css','LICENSE']) {
    assert.equal(m.mapText(s),s);
    assert.equal(m.mapPath(s),s);
  }
  assert.equal(m.mapText('window.orca; globalThis.orca; orca/host; orca/testing; orca://plugins; ~/.orca/state'), 'window.weunity; globalThis.weunity; weunity/host; weunity/testing; weunity://plugins; ~/.weunity/state');
  assert.equal(m.mapPath('orca-plugin.json'),'unity-plugin.json');
  assert.equal(m.mapBytes('main.js',Buffer.from('function activate(orca) { return {orca: 1, name: "Orca Labs", repo: "someone/orca"}; }')).bytes.toString(), 'function activate(weunity) { return {weunity: 1, name: "Orca Labs", repo: "someone/orca"}; }');
});
