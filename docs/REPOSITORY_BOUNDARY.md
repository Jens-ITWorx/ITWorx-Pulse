# Repository boundary

This repository contains product source and durable public documentation only.

## In the repository

Application code, contracts and schemas, migrations, deployment templates, synthetic fixtures, tests, design tokens and product, architecture, engineering and operations documentation. Everything here uses generic configuration and redistributable assets.

## Never in the repository

- Runtime data: telemetry, host inventories, dashboards, alerts, incidents, backups, OIDC state and local databases.
- Secrets: `.env` files, credentials, API tokens, private keys and certificates.
- Environment-specific deployment records: real hostnames, addresses, paths, identity-provider groups or rollout logs.
- Local tool workspaces and generated output: AI assistant/agent folders (`.agents/`, `.claude/`, `.codex/`), planning notes, test reports, screenshots and soak output under `artifacts/`.

`.gitignore` and `.dockerignore` enforce these rules; `tools/check_secrets.py` and the CI secret scan back them up.

## Licensing

First-party source is licensed under **AGPL-3.0-or-later**; see the root `LICENSE`. Third-party components and assets retain their own terms.
