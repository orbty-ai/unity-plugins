// Reviewed vocabulary changes that alter already-listed releases (rename-revisions.json). Each must be
// backed by a fixed-width adaptation of the vendored vocabulary that maps to exactly its `after`.
export function loadRenameRevisions(spec, mapper) {
  const adaptations = new Map((mapper.spec.formatAdaptations ?? []).map((a) => [a.from, a]));
  for (const r of spec.revisions) {
    const a = adaptations.get(r.adaptation);
    if (!a || a.fixedWidth !== true || a.to !== r.after) throw Error("Rename revision without its vocabulary entry: " + r.id);
    if (mapper.mapText(r.adaptation) !== r.after) throw Error("Vocabulary does not map " + r.adaptation + " to " + r.after);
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
