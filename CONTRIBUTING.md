# Contributing

Thanks for helping improve SwarmSpindle. The project runs local agent swarms
with a web dashboard and a worker, so changes should preserve clear operator
boundaries, reproducible checks, and evidence for claimed behavior.

## Before opening a pull request

- Start from the current `main` branch and use a short branch name that
  describes the change.
- Keep one concern per pull request. Explain which dashboard, worker, sandbox,
  CLI, or documentation behavior is affected.
- Do not commit provider credentials, local data directories, exported swarm
  evidence, generated bundles, or editor settings.
- Keep task prompts, references, and exported artifacts free of private or
  third-party material that you do not have permission to publish.
- Report security vulnerabilities through [SECURITY.md](SECURITY.md); do not
  open a public issue for an unpatched vulnerability.

## Local setup and validation

Use Bun 1.4.2, the version CI pins in `.github/workflows/ci.yml`. Install the
locked dependencies:

```bash
bun install --frozen-lockfile
```

Run the ordinary checks from the repository root:

```bash
bun run typecheck
bun run build
bun audit --audit-level=high
bun test
```

`scripts/ci-local.sh` runs the same gate CI runs.

See the [Linux notes](docs/OPERATIONS.md#linux) for the ordinary checks,
optional Podman prerequisites, and known gaps.

To bump the pinned Bun version, update `bun-version` in
`.github/workflows/ci.yml`, `@types/bun` and `engines.bun` in `package.json`,
and the version noted above in `CONTRIBUTING.md`, then rerun:

```bash
bun install --frozen-lockfile
bun run typecheck
bun run build
bun test
```

If you change the sandbox adapter or container behavior, also run the real
container checks with a ready rootless Podman engine and built image:

```bash
SIMPLESWARM_SANDBOX_INTEGRATION=1 bun test tests/sandbox.integration.test.ts
```

For dashboard browser changes, use the documented host-browser check when
Microsoft Edge is installed:

```bash
SIMPLESWARM_BROWSER_INTEGRATION=1 bun test tests/browser.test.ts
```

## Open problems

Keep unresolved acceptance, provider, budget, fidelity, and administration
questions in the [open-problems inventory](docs/OPEN_PROBLEMS.md). Link the
receipt or artifact for any changed evidence, and describe results exactly as
measured.

## Pull requests

1. Describe the user-visible or operator-visible behavior being changed.
2. Include the commands you ran and distinguish deterministic checks from
   container or live-provider checks.
3. Add or update tests for executable behavior and keep documentation aligned
   with the actual CLI and environment variables.
4. Do not include provider tokens, local Pi configuration, swarm database
   files, or real exported task content in a pull request.
5. Wait for the pull-request checks to pass before requesting merge. GitHub
   Actions may read **CI blocked by billing** on the organization; when org
   Actions are unavailable, run `./scripts/ci-local.sh` (or `act`) locally and
   include the results in the pull request.
