# Release preparation and publication

Current candidate: `0.2.0-alpha.8`, with exact `js-superagent@0.18.0-alpha.0` integration. Only the peer range, observer integration expectation and documentation change; database schema 18 is owned by the SDK, while its material capability schema remains 15. Candidate checks and publication receipts are recorded when completed.

**Previous published baseline:** `0.2.0-alpha.7` is published under `alpha`; historical `latest` remains `0.1.0-alpha.2`. The [publication record](#020-alpha7) identifies the exact source, successful workflow, verified registry package and retained release assets. Preparation commands below do not publish or change an installed service.

The package is MIT licensed and requires Node 22.13+. Legacy task contracts support `js-superagent@^0.14.0-alpha.1`; the material contract additionally supports `^0.15.0-alpha.0` and requires version-1 material capabilities with schema 15. The optional host-facts protocol requires a version-1 host capability, available in `js-superagent@0.15.0-alpha.16`. Watcher sessions additionally require the public v1 project observer introduced in `js-superagent@0.15.0-alpha.21`; older peers remain usable for offline task commands but fail explicitly at watcher startup. Version 0.2.0-alpha.7 adds the ^0.17.0-alpha.0 peer range without changing task schedules or runtime code. Its observer integration also checks state schema 17 after public phased-job configuration; read-only reconciliation remains independent of routing and must not invoke a model. This is an early release, not a stable compatibility promise.

From a clean checkout:

```sh
npm ci --ignore-scripts
npm run release:prepare
```

This validates metadata and lock consistency, runs unit/integration/CLI tests, checks a tarball in a fresh consumer, and creates `release/js-longrun-0.2.0-alpha.8.tgz` and `release/manifest.json`. The manifest records SHA-512 integrity, source commit and dirty status. Commit and push changes, then regenerate the final candidate and require `sourceDirty: false`. CI checks minimum Node 22.13 and Node 24. No preparation command publishes anything.

The locked development dependency remains the published 0.14.0-alpha.1 compatibility baseline. Also run the new-contract matrix against the exact 0.18.0-alpha.0 SDK entrypoint installed in a temporary consumer:

```sh
JS_LONGRUN_MATERIAL_SDK=/absolute/consumer/node_modules/js-superagent/src/index.mjs \
  node --test test/material-sdk-integration.test.mjs
```

The fixture creates its own temporary `JS_SUPERAGENT_HOME`. It exercises frozen input despite later source edits, initial copy, same-contract workspace generation change, denied superagent artifact application, and longrun-only settlement with duplicate collection. The normal suite verifies rejection before round/budget mutation on unsupported hosts, unknown-submit ownership, missing evidence, out-of-scope outputs, review evidence and recoverable settlement. The candidate test skips when no SDK entrypoint is specified; a release must run it explicitly and record the exact tested package.

For the host-context matrix, set `JS_LONGRUN_CONTEXT_SDK=/absolute/consumer/node_modules/js-superagent/src/index.mjs` and run the same integration test. This additionally requires host facts capabilities version 1 and verifies the immutable submission reference, active-task reconciliation and applied outcome bound to the correct domain and assignment while retaining the material restrictions. The default suite continues testing the published older peer and its explicit unavailable diagnostic. All fixtures use temporary state and fictional tasks; no real account, card or production ledger is needed for these checks.

## 0.2.0-alpha.8 local candidate checks

On 2026-11-30, the new SDK source matrix passed **213/213** tests with zero skips on Node 24.22.1 and minimum Node 22.13.0. Both `JS_LONGRUN_CONTEXT_SDK` and `JS_LONGRUN_OBSERVER_SDK` selected the 0.18.0-alpha.0 candidate. The locked development baseline passed **211** tests with its two documented opt-in integrations skipped. These are source-candidate checks; final archive, official registry, publication and deployment verification are separate stages.

## 0.2.0-alpha.7 historical candidate checks

The candidate added js-superagent `^0.17.0-alpha.0` to the peer range. The SDK owns execution budgets and schema 17; longrun changes no scheduler, task interval, reconciliation frequency or settlement logic. The locked older development baseline remains unchanged. The observer matrix configures new managed-job settings through the SDK public API and verifies observation at schema 17 without initializing idle writers.

These checks used the reviewed 0.17.0-alpha.0 entrypoint for both `JS_LONGRUN_CONTEXT_SDK` and `JS_LONGRUN_OBSERVER_SDK`, followed by `npm run check` and package checks. This subsection retains the local candidate evidence; the [publication record](#020-alpha7) below documents the later successful release. A consuming project's upgrade remains a separate stage.

The 2026-11-30 source-candidate checks on Node 24.22.1 and minimum Node 22.13.0 each passed 213/213 tests with both SDK integration variables set to the 0.17.0-alpha.0 worktree and no skips. The unchanged development baseline passed 211 tests on each Node version with the two opt-in candidate integrations skipped. The Node 24 clean-consumer package smoke also passed. These are local source checks, retained separately from the final archive and publication evidence.

## 0.2.0-alpha.6 offline compatibility

On 2026-11-29, Node.js 24.22.1 passed **213/213 tests, with no skips**, against the clean `js-superagent@0.16.0-alpha.0` archive. Both `JS_LONGRUN_CONTEXT_SDK` and `JS_LONGRUN_OBSERVER_SDK` pointed to the entrypoint installed from that archive in one temporary consumer. The SDK archive SHA-256 was `3deb1b0fe607bec645e00fba905d8c9fd732bb6c371c7d152c0936a2aa81a950`. Its source manifest recorded `sourceDirty: false` and `published: false`.

The observer fixture enabled explicit routing through the public API, verified schema 16, suppressed all native file events, and observed another process's committed cancellation through periodic reconciliation. It opened no idle writer and invoked no model. Material and host-facts fixtures exercised the same installed SDK. The locked legacy development dependency remains unchanged; its ordinary suite has 211 passing tests and two optional SDK-integration skips.

For a release archive, run the complete preparation from clean source with both integrations explicitly selected:

```sh
JS_LONGRUN_CONTEXT_SDK=/absolute/consumer/node_modules/js-superagent/src/index.mjs \
JS_LONGRUN_OBSERVER_SDK=/absolute/consumer/node_modules/js-superagent/src/index.mjs \
  npm run release:prepare
```

This evidence covers offline compatibility and package preparation. It does not establish registry publication, a deployed upgrade or real channel delivery, and does not change a consuming project's task cadence.

## Trusted publishing

All subsequent npm releases use GitHub trusted publishing, following the js-superagent release model. Do not run local npm publish or ask for per-release browser authorization. Do not fall back to long-lived npm tokens.

Dispatch `gh workflow run publish.yml --ref main -f version=0.2.0-alpha.8` only for an authorized release. The macOS preparation job runs release checks; the separate Linux job publishes the verified archive with OIDC and provenance. It validates the clean workflow SHA, package/lock versions and archive integrity. Existing identical versions are verified without republishing; uncertain registry responses never trigger blind retries.

The one-time npm binding is package `js-longrun`, repository `imjszhang/js-longrun`, workflow `publish.yml`, environment `npm`, with direct publish enabled. The GitHub environment allows only main, with no per-release reviewer or wait timer. Configuring this binding can require one-time account verification. Normal pushes do not publish.

After success, download the same run's `npm-release-candidate` artifact, verify registry integrity and provenance, create the annotated version tag at its source commit and a GitHub prerelease with archive and manifest, then verify a clean registry consumer. Preserve historical latest; publish prereleases to alpha.

See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) and [npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust/).

## Publication record

Version 0.1.0-alpha.2 was published on 2026-11-10 from clean commit `739711635fc714fa52f0c7d871cd5105b2ac68a0`. The annotated tag and GitHub prerelease contain the verified tarball and source manifest. Registry integrity matches the manifest; a fresh registry consumer passed CLI/SDK and offline settlement checks. npm assigned both `alpha` and `latest` on this first publication. It remains an alpha release; prefer the exact version.

Runtime management must also be tested against the consuming project’s exact superagent version. The 0.2.0-alpha.1 compatibility matrix uses the 0.14.0-alpha.1 legacy baseline and 0.15.0-alpha.16 material/host-facts integration. Old peers lacking public health or context APIs report unavailable. Run service tests with isolated project/runtime homes; do not use production credentials or states. Stop old unmanaged watchers and timers before replacing their entrypoints. Real Feishu card submission and launchd timing require separate authorized deployment evidence; unit tests do not prove them.

### 0.2.0-alpha.0

Published through [GitHub trusted publishing](https://github.com/imjszhang/js-longrun/actions/runs/43711192927) from clean commit `24e49b08fed3c9f552c20cfd93654b9df9ed93d9`. The annotated tag and [prerelease](https://github.com/imjszhang/js-longrun/releases/tag/v0.2.0-alpha.0) retain the exact workflow archive and manifest. Registry integrity, signatures and provenance passed; provenance identifies this commit and publish.yml. At publication, alpha pointed to this version and historical latest remained 0.1.0-alpha.2. A fresh registry consumer with js-superagent 0.15.0-alpha.11 passed CLI, read-only inspection and offline settlement; an isolated real launchd fallback smoke also passed.


### 0.2.0-alpha.6

Published on 2026-11-29 through [OIDC run 46270382968](https://github.com/imjszhang/js-longrun/actions/runs/46270382968), attempt 1, from clean main commit `bd90cd51d5cf3de5f3b81b4a4d261140137e6b8d`. The annotated tag and [prerelease](https://github.com/imjszhang/js-longrun/releases/tag/v0.2.0-alpha.6) retain that run's exact archive and preparation manifest. The manifest's `published: false` records the preparation stage; the successful workflow and subsequent registry checks establish publication.

[PR CI 46270102589](https://github.com/imjszhang/js-longrun/actions/runs/46270102589) passed **213/213 tests with no skips** in each Ubuntu/macOS × Node 22.13/24 job, including exact registry SDK `0.16.0-alpha.0` integration and clean-package checks. The OIDC preparation repeated **213/213, no skips**. Registry and workflow archive bytes match the previously tested longrun candidate: SHA-256 `5f478be5e1bd7bbc4cf46bc13e961c9b2238815a1d396baaacc5415b447b6f8e`; SHA-512 integrity `sha512-vkCsfFPANOtGssScxAtO9XinBLTtVWcjhKObGMdid562J9/WJjuuHfkVbGc8XtEA4UsRP5J3bmBNx0PmcwqItA==`.

An isolated registry consumer verified npm signatures and signed provenance against the exact workflow/source, installed the exact SDK `0.16.0-alpha.0` as longrun's single peer, and passed public API/CLI checks without production state. At verification, `alpha` pointed to `0.2.0-alpha.6` and historical `latest` remained `0.1.0-alpha.2`. The earlier offline SDK hash above is retained as historical evidence; the final published SDK archive SHA-256 is `95fbd5bf9373e460ae05b494dbd6022bdd4170e213c470f3bf3286c8cb680641`, from SDK [run 46268054821](https://github.com/imjszhang/js-superagent/actions/runs/46268054821), source `3b7a42a8260cd5a95b4609ac73ac8834d6f785a4`.

This publication adds peer/layout compatibility and observer coverage. It does not alter task intervals, initialize a deployed service, replay requests or prove real channel delivery. The release tag stays on the publication source; this documentation update is a later commit.

### 0.2.0-alpha.7

Published on 2026-11-29 UTC (2026-11-30 in Asia/Shanghai) through [OIDC run 46290039559](https://github.com/imjszhang/js-longrun/actions/runs/46290039559), attempt 1, from clean main commit `f2c4b898cb0e6928d7e5c6402a135df82196749c`, merged by [PR #9](https://github.com/imjszhang/js-longrun/pull/9). [Main CI 46290000789](https://github.com/imjszhang/js-longrun/actions/runs/46290000789) passed **213/213 tests with no failures or skips** in each Ubuntu/macOS × Node 22.13.0/24 job, including integration against exact registry SDK `0.17.0-alpha.0`. The publication preparation repeated **213/213, no skips**.

The official workflow artifact, previously tested local archive, npm registry archive and [GitHub prerelease](https://github.com/imjszhang/js-longrun/releases/tag/v0.2.0-alpha.7) archive are byte-identical: SHA-256 `6fd355c27a9371abcc26f2626c52ef525055f897f711e9e8cd9cb6135c6200cf`; SHA-512 integrity `sha512-y7/TwlTzSc8owvjzuB08JuuoiRaPu52545UU/3EPWGGFPgrq2Ryh/D/14JtJoAx7U23BmS/PkRfyZMpzLYc3Iw==`. The release's original `manifest.json` has SHA-256 `991d38b30a4b83768c0e80a05c522415c602e3a328ddf5937624f9ca7a8d7190`, records that exact source and `sourceDirty: false`, and retains the preparation-stage `published: false`. The annotated tag `v0.2.0-alpha.7` resolves to the publication source; both release assets were downloaded and checked against the original workflow artifact.

An isolated official-registry consumer passed `npm audit signatures --json --include-attestations`. Cryptographically verified provenance binds the package digest to the exact source commit and publish run above. It installed SDK `0.17.0-alpha.0` as longrun's single peer, passed public API/observer/CLI smoke checks, rejected a missing state directory and created no runtime state. At verification, `alpha` pointed to `0.2.0-alpha.7`; historical `latest` remained `0.1.0-alpha.2`.

This release adds the SDK peer range and schema 17 observer coverage. Task cadence, service tick and reconciliation frequency remain unchanged. Package verification does not establish a consuming project's deployment or real channel delivery. This documentation commit follows publication and does not move the release tag or replace its assets.
