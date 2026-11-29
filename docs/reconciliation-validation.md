# Bounded reconciliation validation

Validated on 2026-11-29: `js-longrun@0.2.0-alpha.5` with the reviewed `js-superagent@0.15.0-alpha.21` public-observer candidate. The full candidate matrix passed **213/213 tests, zero skips**, and `npm run test:package` passed. All execution, state homes, machine registries and report data used by these checks are temporary fixtures. No production watcher, model, channel, collection batch or message delivery was started.

## Reproduce

Use the reviewed SDK entrypoint for both candidate seams:

```sh
JS_LONGRUN_OBSERVER_SDK=/path/to/sdk/src/index.mjs \
JS_LONGRUN_CONTEXT_SDK=/path/to/sdk/src/index.mjs \
npm run check
npm run test:package
```

The normal suite retains its older peer compatibility checks. Candidate integration cases require the explicit environment variables; a skipped candidate case is not evidence that observer compatibility was verified.

## Coverage

- An isolated public SDK observer and real second-process ticket cancellation, with every SDK and directory invalidation deliberately discarded. A safety pass observes the cancellation without invoking the Worker.
- One reader session across multiple idle passes, unchanged SQLite `data_version`, and no additional writer initialization after the initial inventory publication.
- Multiple custom report targets, unchanged leading tickets, failed targets, inactive aggregate state, bounded page continuation and partial committed progress.
- Serialized bursts, periodic deadlines during an in-flight pass, fair trailing passes, close/drain and late events after close.
- Default frozen-review preservation, failed/interrupted recovery and original material-contract settlement.
- Fatal observer identity errors through capability reads, identity resolution, facts publication and inventory reads; no later route or timer runs before the owner rebuilds the observer.
- Independent event-source, heartbeat, observation and projection health. A source error survives a successful safety read and is cleared only by a fresh watcher lifecycle. The default observation freshness threshold is 90 seconds; a running check is separately overdue at 300 seconds. Business tick configuration remains 1800 seconds when requested.
- Clean npm tarball boundaries, read-only help/status/health, public exports and an offline trial in an unrelated consumer.

The native-filesystem integration verifies eventual convergence through native events or the bounded safety path. It does not claim that a particular operating system delivered every native event. Likewise, completed report-ticket state does not prove that an external channel delivered a message; channel acceptance needs its own platform receipt.
