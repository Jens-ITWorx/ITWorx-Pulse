# ITWorx Pulse

<p align="center"><img src="apps/web/public/pulse-icon.svg" width="72" alt="ITWorx Pulse icon"></p>
<p align="center"><strong>See what needs attention on your Unraid server.</strong></p>

[Interface](#see-pulse-in-action) · [Capabilities](#capabilities) · [Try it locally](#try-it-locally) · [Production deployment](#production-deployment)

Pulse brings host, container, storage, network and service telemetry into one read-only workspace. Operators can follow an attention item to the affected resource and use dashboards, charts and incident timelines to investigate it. Missing measurements stay visible as **Unknown**. Stale data remains marked with its source and freshness.

This repository contains the **v1.6.0 source line**. See the [changelog](CHANGELOG.md) for what changed.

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

Follow the overview's **Signaalpad** from source coverage to host load, storage, workloads, services and incidents. Selecting a stage reveals its supporting observation and opens the corresponding resource for a closer look.

## Capabilities

| Area | What operators can do |
| --- | --- |
| Overview and search | Move from an attention item to the exact host, container, service or storage resource. |
| Infrastructure detail | Inspect hosts, processes, containers, applications, arrays, disks, pools, shares and networks. |
| Dashboards | Compose versioned desktop, tablet, mobile and wallboard layouts. |
| Metrics | Explore bounded historical and live Prometheus queries without writing PromQL. |
| Alerts and incidents | Manage pending and recovery states, suppression, maintenance, timelines, notes and ownership. |
| Access and recovery | Use Authentik/OIDC roles, audit trails, verifiable backups and clean-room restore procedures. |

The global operator bar keeps time context, entity search, favorites, saved views and recent resources available while investigating. The interface supports responsive layouts and accessible keyboard navigation.

## Try it locally

Requirements: Go 1.26.6, Node.js 24+, pnpm 10.33+, Python 3, PowerShell 7 and Docker Compose.

```powershell
Copy-Item .env.example .env
pwsh -NoProfile -File scripts/bootstrap.ps1
docker compose -f deploy/compose.yaml -f deploy/compose.dev.yaml up --build
```

Open <http://localhost:18080>. The development stack uses explicit mock authentication and isolated local data. Do not put production credentials or production telemetry in this environment. Stop the stack with `docker compose -f deploy/compose.yaml -f deploy/compose.dev.yaml down --volumes` when its local data can be discarded.

## Architecture

```mermaid
flowchart LR
    Browser[Browser and wallboard] --> Web[Pulse web and API]
    Web --> DB[(PostgreSQL domain state)]
    Web --> Metrics[Prometheus metrics]
    Worker[Pulse worker] --> DB
    Agent[Read-only Unraid agent] --> Worker
```

The web/API tier has no Docker socket or host-root access. Only the agent receives explicitly configured read-only sources needed for observation. PostgreSQL stores configuration, inventory, dashboards, alerts and audit; the worker handles discovery, probes and notifications.

## Read a board with its evidence

Start with the local mock environment to learn the board and incident views. In a real installation, configure the intended telemetry sources, then inspect timestamps and coverage alongside each status. Follow an incident into its supporting observations before deciding which infrastructure action to take.

Unknown or stale observations need investigation; they are not a healthy measurement. A running Pulse container does not prove that its remote telemetry sources are reachable. Pulse provides read-only operational evidence: perform infrastructure changes through the appropriate operator workflow.

## Production deployment

Begin with the [public deployment guide](docs/PUBLIC_DEPLOYMENT.md). A production instance needs HTTPS, Authentik/OIDC, private PostgreSQL, externally managed secrets, a defined Prometheus source, least-privilege Unraid API access where required, a backup directory, and a reviewed network and mount projection. The supplied configuration fails closed when mandatory production settings are absent. Validate backup, restore and rollback before relying on alerts.

Run the public source verification with:

```powershell
pwsh -NoProfile -File scripts/public-verify.ps1
```

This checks Go tests and vet, frontend tests and build, contracts, wiring, secret markers, image digests and the public-source boundary. The optional Docker integration smoke is in `scripts/integration-smoke.ps1`.

## Further reading

- [System architecture](docs/architecture/SYSTEM_ARCHITECTURE.md) and [API contract](docs/architecture/API_CONTRACT.md)
- [Security threat model](docs/architecture/SECURITY_THREAT_MODEL.md)
- [Development setup](docs/operations/DEVELOPMENT_SETUP.md)
- [Backup and restore](docs/operations/BACKUP_RESTORE.md)
- [Public source boundary](docs/PUBLIC_SOURCE_BOUNDARY.md)

First-party source is licensed under **AGPL-3.0-or-later**; see [LICENSE](LICENSE). For vulnerabilities, follow [SECURITY.md](SECURITY.md) rather than posting sensitive details in an issue.
