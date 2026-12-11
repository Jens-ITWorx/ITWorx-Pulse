# Changelog

All notable user-facing changes are recorded here. Environment-specific rollout details are deliberately excluded.

## Unreleased

- Redesigned sign-in, navigation and the operator home for desktop, tablet and mobile.
- Made time series interactive with a comparison cursor, thresholds and range zoom.
- Made storage, workloads, services and incidents more visual and mobile-friendly.
- Added an owner-operated release and rollback executor for web-only promotions (`tools/pulse_owner_release.py`).
- Public export commits now describe the actual source changes.
- Cleaned the repository for publication: removed agent instructions, planning state and deployment evidence, rewrote the README and contributor documentation, and dropped environment-specific rollout records.

## 1.6.0

- Reworked Pulse around domain-oriented operator navigation with breadcrumbs, contextual back navigation and mobile-first response routes.
- Added entity-aware command search across resources, alerts and incidents, plus browser-local favorites, saved views and recent context.
- Made Overview problems actionable and connected metric widgets, incidents and topology to bounded Explore investigation flows.
- Added dashboard lifecycle management, a spatial composer, a broader bounded widget runtime, visual widget selection and additional dashboard templates.
- Added guided alert templates, stronger incident ownership/acknowledgement flows and topology dependency/impact inspection.
- Turned Applications into workload hubs and Storage into a capacity cockpit with qualified forecasting while preserving explicit Unknown/stale/partial states.
- Added capability-aware Settings, route-level failure containment and additional operator-workspace regression coverage.

## 1.5.0

- Added a mature Dutch operator interface with responsive overview, inventory, storage, service, alert, incident, settings, and wallboard flows.
- Expanded read-only Unraid and host collection for containers, processes, array, disks, pools, shares, capacity, and topology.
- Added bounded semantic metrics, historical queries, live WebSocket subscriptions, freshness handling, and explicit `Unknown` states.
- Added versioned dashboards, alert lifecycle, silences, maintenance, incident grouping, audit, and notification delivery controls.
- Added Authentik/OIDC, fail-closed role mapping, finite revocable sessions, and hardened production containers.
- Added portable checksummed backups, clean-room restore verification, production smoke checks, and deterministic release gates.

## Public-readiness changes

- Added a curated parentless public-source exporter and manifest validator.
- Added public deployment, security, and contribution guidance.
- Removed environment-specific defaults from portable configuration.
- Pinned third-party CI actions and added explicit read-only workflow permissions.
- Fixed personal-dashboard read authorization and bounded retained browser sessions.
