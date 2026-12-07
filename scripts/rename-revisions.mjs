// Reviewed vocabulary changes that alter already-listed releases (rename-revisions.json). Each is backed by
// exactly one entry of the vendored vocabulary:
// - `adaptation`: a fixed-width format adaptation that maps to exactly its `after`;
// - `tokenException`: a token exception that keeps `after` byte for byte, where the same vocabulary
//   without that exception maps `after` to exactly `before` (the bytes the earlier conversion published).
// A token-exception revision needs the vendored vocabulary document and a loader (`options.vocabulary`,
// `options.load`) so the second condition is proven, not assumed.
export function loadRenameRevisions(spec, mapper, options = {}) {
  const adaptations = new Map((mapper.spec.formatAdaptations ?? []).map((a) => [a.from, a]));
  const exceptions = new Map((mapper.spec.tokenExceptions ?? []).map((e) => [e.id, e]));
  for (const r of spec.revisions) {
    if ((r.adaptation === undefined) === (r.tokenException === undefined))
      throw Error("Rename revision needs exactly one of adaptation or tokenException: " + r.id);
    if (r.adaptation !== undefined) {
      const a = adaptations.get(r.adaptation);
      if (!a || a.fixedWidth !== true || a.to !== r.after) throw Error("Rename revision without its vocabulary entry: " + r.id);
      if (mapper.mapText(r.adaptation) !== r.after) throw Error("Vocabulary does not map " + r.adaptation + " to " + r.after);
      if (!r.before || r.before === r.after || !r.reason || !r.issue) throw Error("Incomplete rename revision: " + r.id);
      continue;
    }
    if (!exceptions.has(r.tokenException)) throw Error("Rename revision without its vocabulary entry: " + r.id);
    if (mapper.mapText(r.after) !== r.after || mapper.residuals(r.after).found.length)
      throw Error("Vocabulary does not keep " + r.after + ": " + r.id);
    const { vocabulary, load } = options;
    if (!vocabulary || typeof load !== "function") throw Error("Token-exception revision needs the vocabulary document: " + r.id);
    if (!(vocabulary.tokenExceptions ?? []).some((e) => e.id === r.tokenException))
      throw Error("Vocabulary document does not match the mapper: " + r.id);
    const without = load({ ...vocabulary, tokenExceptions: vocabulary.tokenExceptions.filter((e) => e.id !== r.tokenException) });
    if (without.mapText(r.after) !== r.before) throw Error("Revision is not what its token exception undoes: " + r.id);
    if (!r.before || r.before === r.after || !r.reason || !r.issue) throw Error("Incomplete rename revision: " + r.id);
  }
  return spec.revisions;
}
// The revisions that turn `before` into `after` byte for byte, or null when they do not explain it.
export function explainByRenames(before, after, revisions) {
  let text = Buffer.from(before).toString("latin1");
  const used = [];
  for (const r of revisions) {
    if (!text.includes(r.before)) continue;
    text = text.replaceAll(r.before, r.after);
    used.push(r.id);
  }
  return used.length && text === Buffer.from(after).toString("latin1") ? used : null;
}
