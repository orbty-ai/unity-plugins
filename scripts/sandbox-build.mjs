import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
const exec = promisify(execFile);
export const image = 'node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f';
// Only the disposable plugin tree is writable. No runner home, checkout,
// credentials, environment, or Docker socket is passed into upstream code.
export async function runBuild(root, command, args, options) {
  const relative = path.relative(root, options.cwd);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Build outside staging tree');
  const name = 'unity-build-' + randomUUID();
  try { return await exec('docker', [
    'run', '--name', name, '--rm', '--init', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--pids-limit=512',
    ...(process.env.UNITY_SYNC_SOURCE === 'community' && !(command === 'npm' && args[0] === 'ci') ? ['--network=none'] : []),
    '--user', `${process.getuid()}:${process.getgid()}`,
    '--tmpfs', '/tmp:rw,nosuid,nodev', '--env', 'HOME=/tmp',
    '--mount', `type=bind,source=${root},target=/plugin`,
    '--workdir', path.posix.join('/plugin', relative),
    image, command, ...args,
  ], { maxBuffer: options.maxBuffer, ...(process.env.UNITY_SYNC_SOURCE === 'community' ? {timeout:120000} : {}) });
  } finally {
    // An execFile buffer error may kill the Docker client while its container
    // still writes staging files. Do not restore/publish until it is stopped.
    await exec('docker', ['rm', '-f', name]).catch(error => {
      if (!String(error.stderr).includes('No such container'))
        throw Object.assign(new Error('Could not stop build container'), {fatalSandboxCleanup:true});
    });
  }
}
