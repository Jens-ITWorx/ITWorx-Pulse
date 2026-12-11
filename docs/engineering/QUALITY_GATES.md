# Quality gates

## Every change

- Formatting, lint and type checks pass for the changed code (`gofmt`, `go vet`, `pnpm lint`).
- Relevant unit, integration and browser tests pass and cover the changed behaviour.
- API routes, JSON Schemas and example configuration stay in sync (`check_api_contract.py`, `validate_contracts.py`).
- Every production Go package is reachable from a binary (`python tools/check_wiring.py`).
- Documentation and the changelog describe user-visible or operational changes.
- No secrets, live credentials or production data are introduced (`python tools/check_secrets.py`).
- The diff has been reviewed against the security boundaries in `docs/architecture/SECURITY_THREAT_MODEL.md`.

## Every release

- `scripts/verify.ps1` passes from a clean checkout, including Playwright/axe and the real-stack integration smoke.
- Dependency and image scans report no unaccepted HIGH/CRITICAL findings (`scripts/run-trivy-fs-scan.sh`).
- Image digests are pinned and verified (`deploy/verify-image-digests.sh`).
- Migrations are tested for empty, repeated and restarted runs.
- Backup, restore and rollback are proven for the release (`docs/operations/BACKUP_RESTORE.md`).
- Accessibility and performance budgets hold (`docs/engineering/PERFORMANCE_BUDGETS.md`).
- Wallboard soak runs without leaks or unbounded growth for at least 17 hours.
- `PACKAGE_VERSION`, package metadata, README and changelog agree (`python tools/check_release_truth.py`).
- Production deployment, restart and public smoke succeed before the release is announced.
