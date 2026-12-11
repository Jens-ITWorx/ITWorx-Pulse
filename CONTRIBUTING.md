# Contributing

Thanks for your interest in Pulse. Contributions must preserve its read-only observability promise: Pulse observes Unraid, storage, containers and services, it never changes them.

## Before you start

Open an issue or a short proposal for material behaviour changes. Keep pull requests focused, explain the user-visible outcome, and include tests for the boundary you change.

## Development setup

See [Development setup](docs/operations/DEVELOPMENT_SETUP.md). In short:

```powershell
Copy-Item .env.example .env
pwsh -NoProfile -File scripts/bootstrap.ps1
docker compose -f deploy/compose.yaml -f deploy/compose.dev.yaml up --build
```

## Checks

Run the full local gate before opening a pull request:

```powershell
pwsh -NoProfile -File scripts/verify.ps1
```

For a quicker pass, `scripts/public-verify.ps1` runs Go tests and vet, frontend tests/typecheck/lint/build and the repository checks without the browser and Docker stages. The individual checks are listed in [tools/README.md](tools/README.md) and [Quality gates](docs/engineering/QUALITY_GATES.md).

- Go code is formatted with `gofmt`; frontend code passes tests, typecheck, lint and build.
- Do not weaken a failing gate or replace a real integration boundary with a mock to get a green result.
- Use [Conventional Commits](https://www.conventionalcommits.org/), e.g. `fix(web): keep stale charts marked Unknown`.
- All user-visible text goes through `apps/web/src/copy.ts`; Dutch is the default language.

## Data and secrets

- Use synthetic telemetry from `fixtures/` and isolated test databases.
- Never commit `.env` files, credentials, production dashboards, host inventories, backups, alert payloads or environment-specific deployment records.
- Keep generated output (test reports, screenshots, soak data) under the ignored `artifacts/` folder.
- Document new data collection, retention, authorization and network behaviour.

Changes to the read-only promise, OIDC/RBAC policy, backup format, agent privileges or deployment topology need an explicit security review and usually an ADR in `docs/architecture/adr/`. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
