import { expect, test } from 'bun:test';

function dryRun(connection?: string) {
  const result = Bun.spawnSync(['just', '--dry-run', 'sandbox-build'], {
    cwd: `${import.meta.dir}/..`,
    env: { PATH: process.env.PATH, SWARM_PODMAN_CONNECTION: connection },
  });
  expect(result.exitCode).toBe(0);
  return result.stderr.toString().trim();
}

test.skipIf(!Bun.which('just'))('sandbox-build uses the worker’s Podman connection rule (#65)', () => {
  expect(dryRun('')).toStartWith('podman build ');
  expect(dryRun('lab-rootless')).toStartWith("podman --connection 'lab-rootless' build ");
  expect(dryRun()).toStartWith(process.platform === 'darwin'
    ? "podman --connection 'podman-machine-default' build "
    : 'podman build ');
});
