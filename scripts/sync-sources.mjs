// Trust boundaries are configuration, never values supplied by a catalog.
export const sources = Object.freeze({
  official: Object.freeze({
    catalog: 'https://github.com/stablyai/orca-plugins.git',
    inputRepository: 'https://github.com/stablyai/orca-plugins.git',
    destination: 'https://github.com/orbty-ai/unity-plugins.git',
    mirror: 'https://github.com/orbty-ai/unity-plugins.git',
    preserveIdentity: false,
  }),
  community: Object.freeze({
    catalog: 'https://github.com/stablyai/orca-community-plugins.git',
    inputRepository: 'https://github.com/stablyai/orca-community-mirror.git',
    destination: 'https://github.com/orbty-ai/unity-community-plugins.git',
    mirror: 'https://github.com/orbty-ai/unity-community-mirror.git',
    preserveIdentity: true,
  }),
});

export function configuredSource(name = 'official') {
  if (!Object.hasOwn(sources, name)) throw new Error('Unknown sync source');
  return sources[name];
}

export function validateInputPin(config, plugin, release) {
  if (!/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/.test(plugin.id))
    throw new Error('Unsafe plugin identity');
  if (plugin.source.url !== config.inputRepository)
    throw new Error('Unconfigured source repository');
  if (!/^[a-f0-9]{40}$/.test(release.commit)) throw new Error('Unsafe commit');
  if (!/^[a-f0-9]{64}$/.test(release.contentHash)) throw new Error('Unsafe content hash');
  const treePath = plugin.source.path;
  if (treePath !== undefined && (!/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(treePath)
    || treePath.split('/').some(segment => segment === '.' || segment === '..' || segment.startsWith('-'))))
    throw new Error('Unsafe source path');
  return { commit: release.commit, path: treePath ?? '' };
}
