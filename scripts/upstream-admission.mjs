// Review-gate admission of a release that is new upstream (a version main does not list yet and that is not a
// mirror revision). Admitted only with evidence that it is exactly what upstream published: the upstream catalog
// at the reviewed upstream checkout lists the plugin at the same source path with this version, commit and
// content hash, which is what the sync recorded in provenance. The caller still checks the release's legal
// bytes, licence and artwork against upstream and the reviewed inventories, as for every listed release.
export function admitNewUpstreamRelease({ pluginId, release, provenance, upstreamCatalog, baselinePlugin }) {
  const fail = (why) => { throw Error(`Unadmitted new release ${pluginId}@${release.version}: ${why}`); };
  if (!provenance) fail("no provenance");
  if (provenance.mirrorRevision) fail("a mirror revision is not a new upstream release");
  if (provenance.record?.version !== release.version || provenance.record?.commit !== release.commit || provenance.record?.contentHash !== release.contentHash)
    fail("provenance does not record this release");
  if (baselinePlugin?.releases.some((r) => r.version === release.version)) fail("version already listed");
  const source = upstreamCatalog.plugins.find((p) => p.source?.path === provenance.source?.path);
  if (!source) fail("upstream does not list its source path " + provenance.source?.path);
  const upstream = source.releases.find((r) => r.version === release.version);
  if (!upstream) fail("upstream does not list this version");
  if (upstream.commit !== provenance.upstream?.commit || upstream.contentHash !== provenance.upstream?.contentHash)
    fail("upstream commit or content hash differs from what the sync converted");
  return { id: pluginId, version: release.version, upstreamId: source.id, upstreamCommit: upstream.commit, upstreamContentHash: upstream.contentHash };
}
