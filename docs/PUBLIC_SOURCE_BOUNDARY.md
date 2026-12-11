# Public source export

This repository is publishable as-is: it holds only product source and public documentation (see [Repository boundary](REPOSITORY_BOUNDARY.md)).

A separate, parentless public mirror can still be produced with `scripts/export-public-source.mjs`. The exporter copies only the paths in `public-source.allowlist`, writes a content manifest, and blocks when `LICENSE` is missing or when the rendered tree contains private topology, machine-local paths, denied directories, symlinks or oversized files. `scripts/validate-public-source.mjs` re-checks an exported tree, and `.gitea/workflows/public-source-sync.yml` publishes it.

Before changing repository visibility, scan every ref and object in the history, not only the current tree:

```bash
gitleaks git --log-opts="--all" --redact .
```

First-party source is licensed under **AGPL-3.0-or-later**; see the root `LICENSE`.
