# Changelog

## 0.2.0-alpha.10 — 2026-12-19

- Honor the optional private JS Mesh interpreter pin when installing a background service. Reject conflicting Node paths, unsafe pins and drifted launch environments before start or restart.
- Keep stop and uninstall available for recovery. Unenrolled projects retain normal runtime selection. No changes to project data, schema or schedules.

## 0.2.0-alpha.9 — 2026-12-13

- Canonicalize existing parent/system-symlink prefixes (such as macOS `/var/...`, `/tmp/...`, and `/etc/...`) in `checkedPath`, `resolveRuntimeLayout`, and service `launchAgentsDir` resolution while continuing to reject symlinked leaf targets, broken symlinks, symlinked runtime/project internals, and path-escape attacks.
- Expose `entryArgs` in `service status`, deduplicate the minimal launchd `PATH` around `node`'s bin directory, and allow optional `defaults` in `runCli` for managed host wrappers.
- Add end-to-end regression coverage for symlinked `--runtime-home` paths and real managed-wrapper `--entrypoint` / `--entry-args` lifecycle execution (`install`, `start`, `tick`, `status`, `health`, `logs`, `restart`, `stop`, `uninstall`).

## 0.2.0-alpha.8 — 2026-11-30

- Accept the js-superagent `^0.18.0-alpha.0` peer range and verify its schema 18 observer using the existing public API.
- Work-event context, notification diagnostics and migrations remain SDK responsibilities. No scheduler, cadence, reconciliation or settlement implementation changes.
- Candidate checks, registry publication and deployment are recorded separately. The locked older development dependency remains unchanged.

## 0.2.0-alpha.7 — 2026-11-30 (published alpha)

- Accept the js-superagent `^0.17.0-alpha.0` peer range and verify its schema 17 public observer after phased managed-job configuration.
- Execution, command and background budgets stay inside the SDK. No scheduler, task cadence, service tick, reconciliation, review or settlement implementation changes.
- Published through GitHub trusted publishing; exact archive, signed provenance, release assets and clean-consumer compatibility with SDK `0.17.0-alpha.0` passed verification. Deployment remains a separate check; the locked older development baseline is unchanged. See the [publication record](docs/releasing.md#020-alpha7).

## 0.2.0-alpha.6 — 2026-11-29

- Accept the js-superagent `^0.16.0-alpha.0` peer range for the explicit-routing runtime. Preserve the existing legacy peer ranges and locked legacy development baseline.
- Verify the public observer against state schema 16 after explicit-routing configuration, including reconciliation with every native file event suppressed and no idle writer initialization.
- No task cadence, service tick, periodic reconciliation, review or settlement behavior changes. Offline package compatibility and registry publication remain separate checks.

## 0.2.0-alpha.5 — 2026-11-29

- Add independent bounded watcher reconciliation (30 seconds by default), fair serial event/periodic/continuation handling and public capability negotiation. Preserve business tick cadence and default frozen-review/recovery behavior.
- Add trusted `routes.reconcile` with partial diagnostics: retain committed progress and independent projection retries even when another target cannot be read.
- Reuse the public existing-state Superagent observer; idle reads never initialize the execution runtime. Preview unchanged host facts without writes, retain protected writers for changes/commands and fail explicitly on unsupported peers or replaced identities.
- Separate process heartbeat, complete observation freshness and projection health. Persist watcher policy and trigger sources; retain the existing five-minute in-flight check diagnostic and managed fatal-observer restart path.

## 0.2.0-alpha.4 — 2026-11-28

- Support `minIntervalMinutes` and `intervalMinutes` for task cadence, with a five-minute minimum and exclusive hour/minute units. Keep existing integer-hour definitions and frozen runs compatible.
- Preserve the `minIntervalHours: 72` default for existing callers. Retain saved due times and use frozen cadence during settlement and recovery.
- Document five-minute service checks and the existing weekly quota limits. Cover minute validation, CLI creation/planning, due-time gates, missed slots and frozen-definition recovery.

## 0.2.0-alpha.3 — 2026-11-28

- Keep complete v2 process identities usable when hostname lookup fails or returns no name; diagnostics no longer control identity capture or prior-boot recovery.
- Make the legacy PID 1 boot-display probe optional for v2 ownership. Stable machine, boot-session and namespace evidence remains mandatory; legacy receipts still fail closed when their old locality evidence is unavailable.
- Add regression coverage for missing hostname diagnostics, legacy boot-display failure and mandatory stable boot evidence. No task state, service settings or existing receipts are rewritten.

## 0.2.0-alpha.2 — 2026-11-28

- Identify service owners by scoped machine digest, OS boot session, PID namespace, process start and user identity; hostname is diagnostic only. Same-machine prior boots and reused PIDs no longer block recovery.
- Accept verified same-boot legacy owners after hostname changes, while refusing foreign, incomplete or ambiguous legacy evidence. No task-state or receipt rewriting is required.
- Check watcher and tick ownership before changing stop intent or disabling services. Recheck ownership immediately before signalling; unknown owners fail closed without an initial partial stop.
- Add hostname-change, reboot, PID-reuse, probe-failure, legacy-compatibility and service-management regression coverage on macOS and Linux.

## 0.2.0-alpha.1 — 2026-11-27

- Project task overviews and ticket business outcomes into the capable host's context store without moving authority out of longrun. Include active, cooling, disabled and unavailable tasks and distinguish a stopped Worker from applied settlement.
- Bind new submissions to an immutable host reference; preserve original ticket generations when projecting old outcomes. Pass precise queue, execution, preparation, review and invalid-result stop provenance with the observed generation.
- Reconcile derived context through existing startup, watcher, tick and manual collection paths, including idle tasks. Context failures have a separate diagnostic and never resubmit or recollect work; offline task definition commands remain offline.
- Export pure `js-longrun/context` builders and trusted host routes. Capability absence remains compatible with older peers, while unavailable or stale context is explicit.
- Add fictional lifecycle, retry, old-peer, generation, provenance and SDK material/context integration coverage. No production history migration or new execution policy.

## 0.2.0-alpha.0 — Published alpha

- Configure a project-relative task root through one validated layout, freeze paths in new runs, and retain legacy contract hashes and recoverable settlement.
- Add independent machine runtime storage, macOS management for one watcher plus one periodic tick, ownership-checked stop/restart and project-anchored singleton locks.
- Provide read-only deployment/health inspection without opening the execution runtime, bounded logs, watch observations and tick completion records.
- Preserve host routes and explicit watcher directories, task enablement, original operation locks and all existing superagent interfaces.
- Keep active SQLite connections reachable until release, preventing garbage collection from dropping a live asynchronous operation or startup lease.
- Add custom-layout lifecycle/recovery, service concurrency/ownership, CLI and clean-package consumer tests, plus an opt-in real launchd missed-event fallback smoke.

## 0.1.0-alpha.3 — Published alpha

- Add explicit host opt-in for a same-project frozen material snapshot, with a distinct `frozen-project-materials@1` contract and native snapshot-copy workspace selection.
- Check capabilities before creating a draft, reserving a round or submitting. Unknown submission outcomes retain their existing recovery ownership.
- Bind frozen inputs, output scope, limits, review rules and artifact baseline. Verify the material identity, complete workspace generation lineage and Worker increment before collection; missing evidence never falls back to the project directory.
- Recognize host preparation waiting before result collection, without cancelling a valid preparation or resetting its execution deadline.
- Keep longrun as the only formal artifact writer and preserve existing review, deadline, cancellation, budget and settlement behavior. Legacy `local-worker@1` tasks and published 0.14 peers remain compatible.
- Verify the new SDK path in an isolated fixture through initial snapshot copy, re-preparation, source changes after freezing and idempotent longrun settlement.

## 0.1.0-alpha.2 — Published 2026-11-10

- Require the published js-superagent alpha.1 repair as the minimum peer version and test against it.
- Add repository metadata, release consistency checks and durable tarball/integrity manifests.
- Refresh installation and publication documentation; no runtime behavior or state format changes.

## 0.1.0-alpha.1 — Unreleased local candidate

- Accept compatible js-superagent updates through the `^0.14.0-alpha.0` peer range while retaining published alpha.0 for SDK and offline package checks.
- Document use of the unpublished js-superagent `0.14.0-alpha.1` repair candidate when DSH has managed jobs enabled. The executor fix lives in js-superagent; this package continues submitting built-in tasks with managed jobs disabled.
- Preserve task formats and runtime state; no migration is required.

## 0.1.0-alpha.0 — Unreleased

- Extract generic task definitions, frozen runs, local report and review-item types, validation and recoverable settlement.
- Project-wide scheduling and immediate collection with host route hooks.
- Explicit-project js-superagent SDK adapter and CLI.
- Preserve existing disk layouts; host-specific topic research stays in the consuming project.
