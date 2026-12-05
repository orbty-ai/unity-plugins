// Replace exact host contracts only. Never globally rename third-party names.
export function communityMapper() {
  const mapText = text => text
    .replace(/\bwindow\.orca\b/g, 'window.weunity')
    .replace(/\bglobalThis\.orca\b/g, 'globalThis.weunity')
    .replace(/\b(window|globalThis)\[(["'])orca\2\]/g, '$1[$2weunity$2]')
    .replace(/\borca\/(host|testing)\b/g, 'weunity/$1')
    .replace(/\borca:\/\//g, 'weunity://')
    .replace(/\bminimumOrca\b/g, 'minimumUnity')
    .replace(/([~\/])\.orca(?=[\/"'\s]|$)/g, '$1.weunity')
    .replace(/\borca-plugin\.json\b/g, 'unity-plugin.json');
  return {
    version: 'community-contracts-1', mapText,
    mapPath: p => p.replace(/(^|\/)orca-plugin\.json$/, '$1unity-plugin.json'),
    mapBytes: (_p, bytes) => {
      if (bytes.includes(0)) return { bytes };
      return { bytes: Buffer.from(mapText(bytes.toString('utf8'))) };
    },
    residuals: text => ({ found: /\b(?:window|globalThis)\.orca\b|\borca\/(?:host|testing)\b|\borca:\/\/|(?:spawn|exec|execFile)(?:Sync)?\s*\(\s*["']orca["']|\bORCA_(?:DIR|CLI_COMMAND|STATE_DIR)\b/.test(text)
      ? [{ word: 'Unconverted runtime API' }] : [] }),
  };
}
