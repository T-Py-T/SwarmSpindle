# Contributing

> **Tip-cite bank:** base main `4e54343a` + ship 235 (SECURITY/CONTRIBUTING lean). Resolve to `<8-char-merge-tip> PR#<number>` after merge. Provenance pointer only; never `READY`.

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

## Tip-cites and open problems

For every ship handoff, including a docs-only refresh, record the first eight
hexadecimal characters of the base `main` tip together with the pull-request
number: `<8-char-main-tip> PR#<number>`. A documentation update alone does not
establish acceptance or readiness.
After merge, the Steward resolves that pointer against the new `main` tip. A
tip-cite tracks provenance; it is not approval and never implies `READY`.

Keep unresolved acceptance, provider, budget, fidelity, and administration
questions in the [open-problems inventory](docs/OPEN_PROBLEMS.md). Link the
authoritative receipt or artifact for any changed evidence; do not turn a docs
update or a passing check into a score or readiness claim.

## Pull requests

1. Describe the user-visible or operator-visible behavior being changed.
2. Include the commands you ran and distinguish deterministic checks from
   container or live-provider checks.
3. Add or update tests for executable behavior and keep documentation aligned
   with the actual CLI and environment variables.
4. Do not include provider tokens, local Pi configuration, swarm database
   files, or real exported task content in a pull request.
5. Wait for the pull-request checks to pass before requesting merge.
