# ITWorx Pulse

<p align="center"><img src="apps/web/public/pulse-icon.svg" width="72" alt="ITWorx Pulse icon"></p>
<p align="center"><strong>See what needs attention on your Unraid server.</strong></p>

<p align="center">
  <a href="#see-pulse-in-action">Interface</a> ·
  <a href="#capabilities">Capabilities</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#production-deployment">Deployment</a> ·
  <a href="#documentation">Documentation</a>
</p>

Pulse is a self-hosted, **read-only** observability platform for a single Unraid server. It brings host, container, storage, network and service telemetry together in one workspace, so an operator can follow an attention item to the affected resource and investigate it with dashboards, charts and incident timelines.

Pulse never changes the systems it watches. Missing measurements stay visible as **Unknown**, and stale data keeps its source and freshness, so a gap is never mistaken for a healthy reading.

Current release: **v1.6.0** — see the [changelog](CHANGELOG.md).

## See Pulse in action

![Pulse service monitoring showing a responding metrics API and an unreachable identity service](docs/screenshots/services-demo.webp)

### Check whether a service responds

Use **Services** to compare availability, response time and probe evidence. In this example the metrics service responds while the identity service is unreachable.

### Find the storage that needs attention

Open **Opslagkaart** to see how full each pool is and follow a warning to the affected array, pool or disk.

The service example uses fictional telemetry.

<details>
<summary>See the v1.5.0 desktop and mobile overview</summary>

![Pulse desktop overview showing a synthetic alert, capacity metrics, and the signal path from sources to incidents](docs/screenshots/overview-demo.png)

<img src="docs/screenshots/overview-demo-mobile.png" width="390" alt="Pulse mobile overview with infrastructure metrics and bottom navigation">

</details>

## Capabilities

| Area | What operators can do |
| --- | --- |
| Overview and search | Move from an attention item to the exact host, container, service or storage resource. |
| Infrastructure detail | Inspect hosts, processes, containers, applications, arrays, disks, pools, shares and networks. |
| Dashboards | Compose versioned desktop, tablet, mobile and wallboard layouts with explicit edit mode. |
| Metrics | Explore bounded historical and live Prometheus queries with an interactive cursor and zoom, without writing PromQL. |
| Alerts and incidents | Pending and recovery states, hysteresis, grouping, silences, maintenance windows, timelines, notes and ownership. |
| Access and recovery | Authentik/OIDC roles, audit trail, checksummed backups and verified clean-room restore. |

The interface is Dutch by default (English localization is supported), responsive from phone to wallboard, keyboard accessible, and always communicates status with text or an icon as well as colour.

## Architecture

```mermaid
flowchart LR
    Browser[Browser and wallboard] --> Web[pulse-web<br/>nginx + React]
    Web --> API[pulse-api<br/>REST + WebSocket]
    API --> DB[(PostgreSQL<br/>domain state)]
    API --> Metrics[Prometheus<br/>metrics history]
    Worker[pulse-worker<br/>discovery, probes, alerts] --> DB
    Agent[pulse-agent<br/>read-only Unraid collector] --> DB
```

| Component | Technology | Role |
| --- | --- | --- |
| `apps/web` | React, TypeScript, Vite | Operator interface, dashboards, wallboard |
| `cmd/api` | Go | Versioned REST API and WebSocket live protocol, OIDC sessions, RBAC, audit |
| `cmd/worker` | Go | Discovery, inventory reconciliation, service probes, alert evaluation, notifications |
| `cmd/agent` | Go | Read-only collector for the Unraid GraphQL API and host metrics |
| `cmd/migrate` | Go | Explicit database migrations |

The web/API tier has no Docker socket or host-root access. Only the agent receives the explicitly configured read-only sources it needs. Design decisions are recorded as ADRs in [`docs/architecture/adr`](docs/architecture/adr) and indexed in [DECISIONS.md](DECISIONS.md).

## Repository layout

```text
apps/web/       React + TypeScript frontend (unit tests and Playwright e2e in tests/)
cmd/            Go entry points: api, worker, agent, migrate
internal/       Go domain logic, adapters, storage and runtime packages
config/         Example configuration (metrics catalog, dashboards, alert rules, probes)
specs/          JSON Schemas and the API route contract
fixtures/       Deterministic telemetry and failure scenarios
deploy/         Dockerfiles, Compose profiles, nginx and Prometheus fragments
design/         Design system notes and tokens
docs/           Architecture, product, engineering and operations documentation
scripts/        Bootstrap, build, test, verify and smoke scripts (PowerShell 7)
tools/          Repository checks and release tooling (Python, Node.js)
```

## Quick start

Requirements: Go 1.26, Node.js 24, pnpm 10.33, Python 3, PowerShell 7 and Docker with Compose v2.

```powershell
Copy-Item .env.example .env
pwsh -NoProfile -File scripts/bootstrap.ps1
docker compose -f deploy/compose.yaml -f deploy/compose.dev.yaml up --build
```

Open <http://localhost:18080>. The development stack uses explicit mock authentication and isolated local data; never put production credentials or telemetry in it. Stop it and discard its data with:

```powershell
docker compose -f deploy/compose.yaml -f deploy/compose.dev.yaml down --volumes
```

More detail, including running the frontend and API outside Docker, is in [Development setup](docs/operations/DEVELOPMENT_SETUP.md).

## Testing

| Command | Scope |
| --- | --- |
| `pwsh -NoProfile -File scripts/public-verify.ps1` | Go tests and vet, frontend tests/typecheck/lint/build, contract, wiring, secret and image-digest checks |
| `pwsh -NoProfile -File scripts/verify.ps1` | Everything above plus Playwright/axe browser tests, Compose validation and the real-stack integration smoke |
| `go test ./...` | Go unit tests (set `PULSE_TEST_DATABASE_URL` to include PostgreSQL integration tests) |
| `pnpm test` / `pnpm test:e2e` | Vitest unit tests / Playwright end-to-end tests |

CI runs the same gates in [`.gitea/workflows`](.gitea/workflows).

## Production deployment

Start with the [deployment guide](docs/PUBLIC_DEPLOYMENT.md). A production instance needs HTTPS through a reverse proxy, Authentik (or another OIDC provider), a private PostgreSQL database, externally managed secrets, a Prometheus source, least-privilege Unraid API access, and a backup directory. The production Compose overlay fails closed when mandatory settings are missing, and only `pulse-web` is published.

Unraid-specific guidance is in [Unraid deployment](docs/operations/DEPLOYMENT_UNRAID.md); day-to-day operations are in the [runbook](docs/operations/RUNBOOK.md). Validate backup, restore and rollback before relying on alerts.

## Documentation

- **Architecture:** [system architecture](docs/architecture/SYSTEM_ARCHITECTURE.md), [API contract](docs/architecture/API_CONTRACT.md), [data model](docs/architecture/DATA_MODEL.md), [telemetry and query engine](docs/architecture/TELEMETRY_AND_QUERY_ENGINE.md), [alerting and incidents](docs/architecture/ALERTING_AND_INCIDENTS.md), [threat model](docs/architecture/SECURITY_THREAT_MODEL.md)
- **Product:** [requirements](docs/product/PRODUCT_REQUIREMENTS.md), [UX specification](docs/product/UX_SPEC.md), [widget catalog](docs/product/WIDGET_CATALOG.md), [design system](design/DESIGN_SYSTEM.md)
- **Engineering:** [standards](docs/engineering/ENGINEERING_STANDARDS.md), [test strategy](docs/engineering/TEST_STRATEGY.md), [quality gates](docs/engineering/QUALITY_GATES.md), [performance budgets](docs/engineering/PERFORMANCE_BUDGETS.md), [dependency policy](docs/engineering/DEPENDENCY_POLICY.md)
- **Operations:** [deployment](docs/PUBLIC_DEPLOYMENT.md), [backup and restore](docs/operations/BACKUP_RESTORE.md), [observability of Pulse](docs/operations/OBSERVABILITY_OF_PULSE.md), [runbook](docs/operations/RUNBOOK.md)

## Contributing and security

Contributions are welcome; read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), never in a public issue.

## License

First-party source is licensed under **AGPL-3.0-or-later**; see [LICENSE](LICENSE). Third-party components retain their own licenses.
